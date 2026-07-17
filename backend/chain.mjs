/* On-chain settlement layer (Robinhood Chain 4663).
   - Deposit watcher: credits a user when their USDG lands in the treasury.
   - Withdrawal: swaps USDG → [Stock] via Uniswap v4 and sends the stock to the
     user's wallet, signed by the treasury key.

   Uniswap v4 swaps can't be done by a bare EOA (they need the PoolManager
   unlock/callback). The standard EOA-callable path is the Universal Router, which
   we use here. Everything on-chain is gated behind LIVE_SETTLEMENT so nothing
   moves real funds until you've set the env + confirmed the router/pool addresses. */
import { ethers } from 'ethers';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB } from './db.mjs';
import { getProvider } from './rpc.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
function loadPools() {
  try { const j = JSON.parse(fs.readFileSync(path.join(HERE, 'pools.json'), 'utf8')); delete j._note; return j; }
  catch { return {}; }
}

const CFG = {
  rpc:            process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com',
  signerKey:    process.env.SIGNER_KEY || '',
  treasury:       process.env.TREASURY_ADDRESS || '0x8a9B231Dd7e48f906B3c4C8C595A41A203Fc9c07',
  usdg:           (process.env.USDG_ADDRESS || '0x5fc5360d0400a0fd4f2af552add042d716f1d168').toLowerCase(),
  usdgDecimals:   6,
  vault:          process.env.VAULT_ADDRESS || '', // PacksVault — duel stakes pay in here, winner cards awarded from here
  packs:          (process.env.PACKS_ADDRESS || '').toLowerCase(), // $PACKS token — empty until the CA is deployed
  packsDecimals:  Number(process.env.PACKS_DECIMALS || 18),
  universalRouter: process.env.UNIVERSAL_ROUTER || '0x8876789976decbfcbbbe364623c63652db8c0904', // v4 Universal Router (verified on-chain)
  poolManager:    '0x8366a39CC670B4001A1121B8F6A443A643e40951', // v4 PoolManager (verified)
  live:           process.env.LIVE_SETTLEMENT === '1',
  // TICKER -> { token, decimals, poolFee, tickSpacing, hooks } for the USDG/stock v4 pool.
  // Verified pools live in pools.json; env STOCK_TOKENS overrides if set.
  tokens:         safeJson(process.env.STOCK_TOKENS) || loadPools(),
};
function safeJson(s) { try { return s ? JSON.parse(s) : null; } catch { return null; } }

const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)', 'function decimals() view returns (uint8)', 'function approve(address,uint256) returns (bool)'];
const provider = () => getProvider();
/* ONE shared treasury signer wrapped in a NonceManager. Every treasury-signed tx — keeper
   fulfillPull, duel payouts, sell-back cashouts, stock withdrawals — goes through this same
   instance, so concurrent sends get sequential nonces instead of colliding (the thing that
   breaks under load). Without this, 100 users ripping + dueling → "nonce too low" failures. */
let _nm = null;
const treasurySigner = () => {
  if (!CFG.signerKey) return null;
  if (!_nm) _nm = new ethers.NonceManager(new ethers.Wallet(CFG.signerKey, provider()));
  return _nm;
};
/* PacksVault contract, signed by the treasury key (which is the vault owner + keeper).
   Used by duels to award winner cards and refund stakes. Loaded lazily so a missing
   VAULT_ADDRESS only breaks duels, not the whole backend. */
let _vault = null;
const vaultContract = () => {
  if (!CFG.vault) return null;
  if (!_vault) {
    const abi = JSON.parse(fs.readFileSync(path.join(HERE, 'vault.abi.json')));
    _vault = new ethers.Contract(CFG.vault, abi, treasurySigner());
  }
  return _vault;
};
const b8 = t => '0x' + Buffer.from(String(t)).toString('hex').padEnd(16, '0').slice(0, 16);

export const Chain = {
  cfg: CFG,
  ready() { return CFG.live && !!CFG.signerKey; },

  /* the shared nonce-managed treasury signer (used by the keeper too, so ALL treasury txs
     share one nonce sequence) */
  treasurySigner() { return treasurySigner(); },
  treasuryAddress() { return CFG.treasury; },
  /* resync the local nonce to the chain — call after a treasury tx errors so a dropped
     nonce doesn't wedge the queue */
  async resetNonce() { try { const s = treasurySigner(); if (s && s.reset) s.reset(); } catch (e) {} },

  async latestBlock() { return provider().getBlockNumber(); },
  vaultAddress() { return CFG.vault; },

  /* DUELS — award HELD stock cards to the winner in ONE atomic tx (keeper-signed). Arrays are
     parallel: tickers[], valuesUsd[], tiers[] (0-5, for the per-card cap), rarities[] (1-6).
     Returns the tx hash. */
  async awardCards(to, tickers, valuesUsd, tiers, rarities) {
    const v = vaultContract(); if (!v) throw new Error('no vault configured');
    const t = tickers.map(x => b8(x));
    const vals = valuesUsd.map(x => BigInt(Math.round(x * 10 ** CFG.usdgDecimals)));
    try {
      const tx = await v.awardCards(ethers.getAddress(to), t, vals, tiers, rarities);
      const rc = await tx.wait();
      // pull the minted cardIds out of the PullFilled(id=0) events so the winner can sell exactly these
      const cardIds = [];
      for (const log of rc.logs) { try { const d = v.interface.parseLog(log); if (d && d.name === 'PullFilled' && Number(d.args.id) === 0) cardIds.push(d.args.cardId.toString()); } catch (e) {} }
      return { tx: rc.hash, cardIds };
    } catch (e) { await this.resetNonce(); throw e; }
  },
  /* DUELS — refund a stake out of the vault (owner-withdraw; treasury key IS the vault owner) */
  async vaultRefund(to, usd) {
    const v = vaultContract(); if (!v) throw new Error('no vault configured');
    const amt = BigInt(Math.round(usd * 10 ** CFG.usdgDecimals));
    try { const tx = await v.ownerWithdraw(amt, ethers.getAddress(to)); const rc = await tx.wait(); return rc.hash; }
    catch (e) { await this.resetNonce(); throw e; }
  },

  /* Verify a USDG payment: the tx must be a confirmed USDG transfer of >= price from the buyer
     to `toAddr` (default the treasury; DUELS pass the vault), and not already spent.
     Returns {ok, amount, reason}. */
  async verifyPayment(txHash, fromAddr, priceUsd, toAddr) {
    if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return { ok: false, reason: 'no payment tx' };
    // ATOMIC claim BEFORE any await — one payment can be honored at most once, even under N
    // concurrent requests with the same txHash (fixes the replay-race treasury drain).
    if (!DB.claimDeposit(txHash)) return { ok: false, reason: 'payment already used' };
    try {
      const p = provider();
      const rcpt = await p.waitForTransaction(txHash, 1, 90000).catch(() => null);
      if (!rcpt) { DB.releaseDeposit(txHash); return { ok: false, reason: 'payment not confirmed yet — try again' }; }
      if (rcpt.status !== 1) { DB.releaseDeposit(txHash); return { ok: false, reason: 'payment transaction failed' }; }
      const transfer = ethers.id('Transfer(address,address,uint256)');
      const from32 = ethers.zeroPadValue(ethers.getAddress(fromAddr), 32).toLowerCase();
      const to32 = ethers.zeroPadValue(ethers.getAddress(toAddr || CFG.treasury), 32).toLowerCase();
      const need = BigInt(Math.round(priceUsd * 10 ** CFG.usdgDecimals));
      let paid = 0n;
      for (const log of rcpt.logs) {
        if (log.address.toLowerCase() !== CFG.usdg) continue;
        if (log.topics[0] !== transfer || log.topics.length < 3) continue;
        if (log.topics[1].toLowerCase() !== from32 || log.topics[2].toLowerCase() !== to32) continue;
        paid += BigInt(log.data);
      }
      if (paid < need) { DB.releaseDeposit(txHash); return { ok: false, reason: `underpaid: ${Number(paid) / 10 ** CFG.usdgDecimals} < ${priceUsd} USDG` }; }
      return { ok: true, amount: Number(paid) / 10 ** CFG.usdgDecimals };   // claim kept — payment consumed
    } catch (e) { DB.releaseDeposit(txHash); throw e; }
  },

  async treasuryUsdg() { return this.usdgBalanceOf(CFG.treasury); },

  /* USDG balance of any address, read from the RH-chain RPC (correct regardless of the wallet's current network) */
  async usdgBalanceOf(addr) {
    const c = new ethers.Contract(CFG.usdg, ERC20, provider());
    const bal = await c.balanceOf(ethers.getAddress(addr));
    return Number(bal) / 10 ** CFG.usdgDecimals;
  },

  /* $PACKS balance of any address. Returns 0 until PACKS_ADDRESS is set (CA not deployed yet). */
  async packsBalanceOf(addr) {
    if (!CFG.packs) return 0;
    const c = new ethers.Contract(CFG.packs, ERC20, provider());
    const bal = await c.balanceOf(ethers.getAddress(addr));
    return Number(bal) / 10 ** CFG.packsDecimals;
  },

  /* pay USDG from the treasury to a user (sell-back payout). Signed by the treasury key. */
  async payUsdg(to, usd) {
    const signer = treasurySigner();
    if (!signer) throw new Error('no treasury signer configured');
    const c = new ethers.Contract(CFG.usdg, ERC20, signer);
    const amt = BigInt(Math.round(usd * 10 ** CFG.usdgDecimals));
    try {
      const tx = await c.transfer(ethers.getAddress(to), amt);
      const rc = await tx.wait();
      return rc.hash;
    } catch (e) { await this.resetNonce(); throw e; }   // resync nonce so one failure doesn't wedge the queue
  },

  /* ── deposit watcher: scan USDG Transfer(→treasury) logs, credit the sender ── */
  async scanDeposits(fromBlock, toBlock) {
    const p = provider();
    const transfer = ethers.id('Transfer(address,address,uint256)');
    const topicTo = ethers.zeroPadValue(CFG.treasury, 32);
    const logs = await p.getLogs({ address: CFG.usdg, topics: [transfer, null, topicTo], fromBlock, toBlock });
    let credited = 0;
    for (const log of logs) {
      if (DB.depositSeen(log.transactionHash)) continue;
      const from = ethers.getAddress('0x' + log.topics[1].slice(26));
      const amount = Number(BigInt(log.data)) / 10 ** CFG.usdgDecimals;
      DB.markDeposit(log.transactionHash);
      DB.credit(from, amount, 'deposit', { block: log.blockNumber }, log.transactionHash);
      credited++;
    }
    return credited;
  },

  // NOTE: the legacy EOA-path withdrawStock was REMOVED (it swapped at 0 slippage and then
  // transferred the treasury's ENTIRE balance of the token to the caller — a full-inventory
  // sweep). Stock withdrawals now go exclusively through the PacksVault contract
  // (Vault.withdrawStock), which enforces per-card minOut and sends only the swap output.
};
