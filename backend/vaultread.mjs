/* Read PacksVault on-chain state via the Alchemy RPC (key stays server-side).
   Serves inventory / claimable / pull-result to the frontend. */
import { ethers } from 'ethers';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOCKS } from './game.mjs';
import { getProvider } from './rpc.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VAULT = process.env.VAULT_ADDRESS || '0xAB8480c3eD8b1A2577d426d1498A4D307e38ce3b';
const _lastGoodInv = new Map(); // addr → last successful inventory read (served during RPC hiccups)
let _staleServes = 0;           // how often we had to fall back to it — an RPC-pressure signal for /metrics
const START = Number(process.env.VAULT_DEPLOY_BLOCK || 11995015);
const abi = JSON.parse(fs.readFileSync(path.join(HERE, 'vault.abi.json')));
const provider = () => getProvider();
const iface = new ethers.Interface(abi);
const RARITY = { 1: 'penny', 2: 'dividend', 3: 'bluechip', 4: 'whale', 5: 'charter', 6: 'bell' };
const PULLED = ethers.id('PullFilled(uint256,address,uint256,bytes8,uint96,uint8)');
const CARD_SOLD = ethers.id('CardSold(uint256,address,uint256)');                          // cardId=topic1, user=topic2
const STOCK_WD  = ethers.id('StockWithdrawn(uint256,address,bytes8,uint256,uint256)');     // cardId=topic1, user=topic2
const b8ToTicker = h => Buffer.from(h.replace(/^0x/, ''), 'hex').toString('utf8').replace(/\0+$/, '');

/* fetch logs in <10k-block chunks. RETRIES a failing chunk (transient RPC / rate-limit), and
   THROWS if a chunk ultimately fails — so the caller serves last-known-good instead of a partial
   (silently dropping cards was how a rate-limited read looked like an "empty" portfolio). */
async function pullFilledLogs(topics, fromBlock) {
  const p = provider();
  const latest = await p.getBlockNumber();
  const out = [];
  for (let from = fromBlock; from <= latest; from += 9000) {
    const to = Math.min(from + 8999, latest);
    for (let attempt = 0; ; attempt++) {
      try { out.push(...await p.getLogs({ address: VAULT, topics, fromBlock: from, toBlock: to })); break; }
      catch (e) { if (attempt >= 2) throw e; await new Promise(r => setTimeout(r, 300)); }
    }
  }
  return out;
}
function decodePull(log) {
  const d = iface.parseLog(log);
  const ticker = d.args.ticker === '0x0000000000000000' ? '🔔' : b8ToTicker(d.args.ticker);
  return { id: d.args.id.toString(), user: d.args.user.toLowerCase(), cardId: d.args.cardId.toString(),
    ticker, rarity: RARITY[Number(d.args.rarity)] || 'penny', value: Number(d.args.valueUSDG) / 1e6 };
}

export const VaultRead = {
  /* result of a specific pull request (for the reveal). Not filled yet → {filled:false}.
     Scans only recent blocks — a pull is filled within seconds of the request, so this is one fast call. */
  async pull(id) {
    const p = provider();
    const latest = await p.getBlockNumber();
    const from = Math.max(START, latest - 9000);
    const idTopic = ethers.zeroPadValue(ethers.toBeHex(BigInt(id)), 32);
    const logs = await p.getLogs({ address: VAULT, topics: [PULLED, idTopic], fromBlock: from, toBlock: latest }).catch(() => []);
    if (!logs.length) return { filled: false };
    const r = decodePull(logs[logs.length - 1]);
    const s = STOCKS[r.ticker];
    return { filled: true, ...r, company: s ? s.name : (r.rarity === 'bell' ? 'THE BELL' : r.ticker) };
  },

  /* a wallet's HELD cards — computed purely from EVENTS: minted-to-you (PullFilled) minus the
     ones you sold (CardSold) or withdrew (StockWithdrawn). Cards are non-transferable, so this is
     exact. Cost is ~7 RPC calls FLAT (3 log queries × ~2 chunks + 1 claimable), not one per card —
     so it scales to thousands of cards / many concurrent users without tripping RPC rate limits. */
  async inventory(addr) {
    const key = addr.toLowerCase();
    try {
      const userTopic = ethers.zeroPadValue(addr, 32);
      const [mintLogs, soldLogs, wdLogs] = await Promise.all([
        pullFilledLogs([PULLED, null, userTopic], START),
        pullFilledLogs([CARD_SOLD, null, userTopic], START),
        pullFilledLogs([STOCK_WD, null, userTopic], START),
      ]);
      // cardIds no longer held (sold or withdrawn) — cardId is the first indexed topic
      const gone = new Set();
      for (const l of soldLogs) gone.add(BigInt(l.topics[1]).toString());
      for (const l of wdLogs) gone.add(BigInt(l.topics[1]).toString());
      const held = [], seen = new Set();
      for (const log of mintLogs) {
        const r = decodePull(log);
        if (r.cardId === '0' || seen.has(r.cardId) || gone.has(r.cardId)) continue; // 0 = cash/bell prize
        seen.add(r.cardId);
        const s = STOCKS[r.ticker];
        held.push({ id: r.cardId, ticker: r.ticker, company: s ? s.name : r.ticker, rarity: r.rarity, value: r.value });
      }
      held.reverse(); // newest first
      const c = new ethers.Contract(VAULT, abi, provider());
      const balance = Number(await c.claimable(addr)) / 1e6;
      const out = { address: key, balance, inventory: held, invValue: held.reduce((a, x) => a + x.value, 0) };
      _lastGoodInv.set(key, out); // remember the last successful read
      return out;
    } catch (e) {
      // RPC hiccup mid-read: serve the last KNOWN-GOOD portfolio instead of a false "empty"
      const prev = _lastGoodInv.get(key);
      if (prev) { _staleServes++; return { ...prev, stale: true }; }
      throw e;
    }
  },

  staleServes() { return _staleServes; },

  async claimable(addr) {
    const c = new ethers.Contract(VAULT, abi, provider());
    return Number(await c.claimable(addr)) / 1e6;
  },

  /* THE BELL — read the real, backed pot straight from the contract (bellPool). Fully verifiable. */
  async bell() {
    const c = new ethers.Contract(VAULT, abi, provider());
    const [pool, nextReq] = await Promise.all([c.bellPool(), c.nextRequestId()]);
    return { bell: Number(pool) / 1e6, packs: Number(nextReq) - 1 };
  },

  /* owner-console stats (all public on-chain data) */
  async stats() {
    const p = provider();
    const c = new ethers.Contract(VAULT, abi, p);
    const usdg = new ethers.Contract(process.env.USDG_ADDRESS || '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', ['function balanceOf(address) view returns (uint256)'], p);
    const [bal, float, totalClaim, nextReq, owner] = await Promise.all([
      usdg.balanceOf(VAULT), c.houseFloat(), c.totalClaimable(), c.nextRequestId(), c.owner(),
    ]);
    return {
      vault: VAULT, owner,
      balance: Number(bal) / 1e6,
      houseFloat: Number(float) / 1e6,
      totalClaimable: Number(totalClaim) / 1e6,
      packsOpened: Number(nextReq) - 1,
    };
  },
};
