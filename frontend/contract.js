/* ═══════════════════════════════════════════════════════
   VAULT — direct on-chain interaction with PacksVault.
   WRITES (openPack, sellBack, withdrawUSDG, withdrawStock) are signed by the
   user's wallet via MetaMask. READS (inventory, claimable) go through the backend
   so the RPC key stays server-side. Uses the vendored ethers UMD (global `ethers`).
   Loaded after ethers.min.js, before ledger.js.
   ═══════════════════════════════════════════════════════ */
'use strict';

const VAULT_ADDR = '0xAB8480c3eD8b1A2577d426d1498A4D307e38ce3b';
const TIER_ID = { trenches: 0, common: 1, preferred: 2, degen: 3, founders: 4, gigachad: 5 };
const RARITY_NAME = { 1: 'penny', 2: 'dividend', 3: 'bluechip', 4: 'whale', 5: 'charter', 6: 'bell' };

const VAULT_ABI = [
  'function openPack(uint8 tier) returns (uint256)',
  'function sellBack(uint256 cardId, bool instant)',
  'function sellBackMany(uint256[] cardIds, bool instant)',
  'function withdrawUSDG()',
  'function withdrawStock(uint256 cardId, uint256 minStockOut) returns (uint256)',
  'function withdrawStockMany(uint256[] cardIds, uint256[] minOuts)',
  'function reclaimExpired(uint256 id)',
  'function requests(uint256) view returns (address user, uint8 tier, uint8 status, uint64 blockNo, uint96 paid)',
  'function tierPrice(uint8) view returns (uint256)',
  'function claimable(address) view returns (uint256)',
  'function bellPool() view returns (uint256)',
  'event PackOpened(uint256 indexed id, address indexed user, uint8 tier, uint256 paid)',
];
const USDG_ABI = [
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

/* ── Injected-provider selection (EIP-6963 + legacy) ──
   Phantom hijacks window.ethereum but does NOT support Robinhood Chain, so we must
   NEVER auto-target it. We collect every announced wallet and pick a non-Phantom one
   (MetaMask/Rabby preferred). Note: Phantom sometimes also sets isMetaMask=true to
   spoof dApps, so we exclude isPhantom FIRST. */
const _eip6963 = [];   // {info:{uuid,name,icon,rdns}, provider}
let _selectedProvider = null;
if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', e => {
    if (e && e.detail && e.detail.provider && !_eip6963.some(d => d.provider === e.detail.provider)) _eip6963.push(e.detail);
  });
  try { window.dispatchEvent(new Event('eip6963:requestProvider')); } catch (_) {}
}
/* any injected provider at all (incl. Phantom) — to tell "no wallet" from "only Phantom" */
function evmCandidates() {
  const out = []; const eth = window.ethereum;
  if (eth && Array.isArray(eth.providers)) out.push(...eth.providers);
  if (eth) out.push(eth);
  for (const d of _eip6963) if (d.provider) out.push(d.provider);
  return [...new Set(out.filter(Boolean))];
}
function hasInjectedWallet() { return evmCandidates().length > 0; }
/* legacy (pre-EIP-6963) injected providers, with a name guessed from flags; Phantom excluded */
function _legacyWallets() {
  const eth = window.ethereum, raws = [], out = [], seen = new Set();
  if (eth && Array.isArray(eth.providers)) raws.push(...eth.providers);
  if (eth) raws.push(eth);
  for (const p of raws) {
    if (!p || p.isPhantom || seen.has(p)) continue; seen.add(p);
    const name = p.isMetaMask ? 'MetaMask' : p.isRabby ? 'Rabby' : p.isCoinbaseWallet ? 'Coinbase Wallet'
      : p.isTrust ? 'Trust' : p.isBraveWallet ? 'Brave Wallet' : p.isOkxWallet ? 'OKX Wallet' : 'Browser Wallet';
    out.push({ id: 'legacy:' + name, name, icon: null, provider: p });
  }
  return out;
}
/* every NON-Phantom wallet the browser exposes, MetaMask first — this is what the picker shows */
function walletList() {
  const byProv = new Map();
  for (const d of _eip6963) { const p = d.provider; if (p && !p.isPhantom) byProv.set(p, { id: d.info.rdns || d.info.uuid || d.info.name, name: d.info.name, icon: d.info.icon || null, provider: p }); }
  for (const w of _legacyWallets()) if (!byProv.has(w.provider)) byProv.set(w.provider, w);
  return [...byProv.values()].sort((a, b) => (b.name === 'MetaMask') - (a.name === 'MetaMask'));
}
/* the provider we actually talk to: the user's selection, else the default (MetaMask/first), else null */
function getEVM() { return _selectedProvider || (walletList()[0] && walletList()[0].provider) || null; }
function selectWalletProvider(prov, id) { _selectedProvider = prov || null; try { if (id) localStorage.setItem('packs.wallet', id); } catch (_) {} }
function restoreWalletSelection() { let id = null; try { id = localStorage.getItem('packs.wallet'); } catch (_) {} if (!id) return null; const w = walletList().find(w => w.id === id); if (w) _selectedProvider = w.provider; return w || null; }
window.getEVM = getEVM;
window.walletList = walletList;
window.selectWalletProvider = selectWalletProvider;
window.restoreWalletSelection = restoreWalletSelection;
window.hasInjectedWallet = hasInjectedWallet;

/* Turn a raw wallet / RPC / revert error into a plain-English message.
   Used by the rip flow, sell-backs and withdrawals so users see WHAT went wrong
   (not enough USDG, no ETH for gas, rejected, …) instead of "execution reverted".
   opts.need = the USDG the action costs, so we can name the exact shortfall. */
function txError(e, opts) {
  opts = opts || {};
  const code = e && e.code;
  if (code === 4001 || code === 'ACTION_REJECTED') return 'Transaction rejected in your wallet.';
  const t = [e && e.shortMessage, e && e.message, e && e.reason,
    e && e.info && e.info.error && e.info.error.message,
    e && e.error && e.error.message, e && e.data && e.data.message]
    .filter(s => typeof s === 'string').join(' | ').toLowerCase();

  if (/transfer amount exceeds balance|exceeds balance|insufficient balance|transfer_from_failed/.test(t))
    return opts.need ? `Not enough USDG — this costs $${Number(opts.need).toFixed(2)}. Top up and try again.` : 'Insufficient USDG balance.';
  if (/insufficient allowance|erc20: insufficient allowance/.test(t))
    return 'USDG spending approval needed — approve, then try again.';
  if (code === 'INSUFFICIENT_FUNDS' || /insufficient funds for gas|insufficient funds for intrinsic|insufficient funds for transfer/.test(t))
    return 'Not enough ETH for the network (gas) fee. Add a little ETH and retry.';
  if (/replacement transaction underpriced|already known|nonce too low|nonce has already/.test(t))
    return 'A previous transaction is still pending — let it confirm (or speed it up in your wallet), then retry.';
  if (/value over cap/.test(t)) return 'That prize is above the current per-pack cap — try again shortly.';
  if (/paused/.test(t)) return 'Ripping is paused right now — try again soon.';
  if (/slippage|min.?out|too little received|no slippage guard/.test(t))
    return 'Price moved too much for a safe withdrawal — sell it back instead, or retry.';
  if (/wrong chain|chain mismatch|unrecognized chain|does not match the target chain/.test(t))
    return 'Switch your wallet to Robinhood Chain and retry.';
  if (e && typeof e.reason === 'string' && e.reason && e.reason.length < 80) return e.reason;
  const sm = e && (e.shortMessage || e.message);
  return sm && sm.length < 120 ? sm : 'Something went wrong — please try again.';
}
window.txError = txError;

const Vault = {
  addr: VAULT_ADDR,

  _bp() { const e = getEVM(); if (!e) throw new Error('No Robinhood-compatible wallet — use MetaMask or Rabby, not Phantom.'); return new ethers.BrowserProvider(e); },
  async _signer() { return (await this._bp()).getSigner(); },
  async _contract() { return new ethers.Contract(VAULT_ADDR, VAULT_ABI, await this._signer()); },
  async _usdg() { return new ethers.Contract(CONFIG.usdg, USDG_ABI, await this._signer()); },

  /* make sure the vault can pull `usd` USDG from the user; approve once (max) if needed */
  async ensureApproval(usd, ownerAddr) {
    const usdg = await this._usdg();
    const need = BigInt(Math.round(usd * 1e6));
    const have = await usdg.allowance(ownerAddr, VAULT_ADDR);
    if (have >= need) return;
    const tx = await usdg.approve(VAULT_ADDR, ethers.MaxUint256); // one-time approval
    await tx.wait();
  },

  /* pay + request a pull. Returns the on-chain requestId. */
  async openPack(tierKey, priceUsd, ownerAddr) {
    await this.ensureApproval(priceUsd, ownerAddr);
    const c = await this._contract();
    const tx = await c.openPack(TIER_ID[tierKey]);
    const rc = await tx.wait();
    // PackOpened(id, user, tier, paid) — pull the id from our own log
    const iface = new ethers.Interface(VAULT_ABI);
    for (const log of rc.logs) {
      try { const p = iface.parseLog(log); if (p && p.name === 'PackOpened') return { id: p.args.id.toString(), txHash: rc.hash }; } catch (e) {}
    }
    throw new Error('openPack: no PackOpened event');
  },

  /* wait for the keeper to fill the pull; backend reads the on-chain result */
  async waitForPull(requestId, timeoutMs = 60000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const r = await API._req('/pull/' + requestId).catch(() => null);
      if (r && r.filled) return r; // { filled, rarity, ticker, value, cardId }
      await new Promise(res => setTimeout(res, 1000));
    }
    throw new Error('pull not filled in time (keeper running?)');
  },

  async sellBack(cardId, instant) { const c = await this._contract(); const tx = await c.sellBack(cardId, !!instant); return tx.wait(); },
  async sellBackMany(cardIds, instant) { const c = await this._contract(); const tx = await c.sellBackMany(cardIds, !!instant); return tx.wait(); }, // ONE tx for all
  async withdrawUSDG() { const c = await this._contract(); const tx = await c.withdrawUSDG(); return tx.wait(); },
  async withdrawStock(cardId, minOut) {
    if (!minOut || BigInt(minOut) <= 0n) throw new Error('no slippage guard — cannot withdraw this stock right now');   // never swap at minOut=0 (MEV)
    const c = await this._contract(); const tx = await c.withdrawStock(cardId, minOut); return tx.wait();
  },
  async withdrawStockMany(cardIds, minOuts) {
    if (!minOuts || minOuts.some(m => !m || BigInt(m) <= 0n)) throw new Error('no slippage guard on one or more cards');   // reject any 0 minOut
    const c = await this._contract(); const tx = await c.withdrawStockMany(cardIds, minOuts); return tx.wait();
  }, // ONE tx for all
  /* escape hatch: if the keeper never filled a pending openPack request, reclaim your USDG
     after reclaimDelay blocks (v3 contract). id = the openPack request id. */
  async reclaimExpired(id) { const c = await this._contract(); const tx = await c.reclaimExpired(id); return tx.wait(); },

  rarityName(n) { return RARITY_NAME[Number(n)] || 'penny'; },
};

window.Vault = Vault;
