/* PACKS keeper — the only off-chain trusted role, limited to *recording* draws.
   Polls PacksVault for pending pull requests and fills them on-chain via fulfillPull().
   Runs automatically inside server.mjs (startKeeper), or standalone: node --env-file=.env keeper.mjs
   It can never touch user funds. Backfills anything still pending. */
import { ethers } from 'ethers';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { draw, boostFor, manualBoost, POINTS } from './game.mjs';
import { getProvider } from './rpc.mjs';
import { DB } from './db.mjs';
import { Chain } from './chain.mjs';
import { Notify } from './notify.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TIER_KEYS = ['trenches', 'common', 'preferred', 'degen', 'founders', 'gigachad'];
const RARITY_NUM = { penny: 1, dividend: 2, bluechip: 3, whale: 4, charter: 5, bell: 6 };
const b8 = t => '0x' + Buffer.from(t).toString('hex').padEnd(16, '0');
const ZERO8 = '0x0000000000000000';
const STATE = path.join(HERE, 'keeper-state.json');

let started = false;

export function startKeeper() {
  if (started) return;
  const VAULT = process.env.VAULT_ADDRESS, KEY = process.env.SIGNER_KEY;
  if (!VAULT || !KEY) { console.log('keeper: disabled (need VAULT_ADDRESS + SIGNER_KEY)'); return; }
  started = true;

  const abi = JSON.parse(fs.readFileSync(path.join(HERE, 'vault.abi.json')));
  // SHARED nonce-managed treasury signer (same instance as duel payouts / cashouts) → no nonce collisions
  const signer = Chain.treasurySigner();
  const vault = new ethers.Contract(VAULT, abi, signer);
  let jackpot = 48213.55;
  let ticking = false;                 // guard: never let a slow tick overlap the next interval
  const MAX_PER_TICK = 25;             // cap fills broadcast per tick so a huge backlog drains in waves
  let minUnfilled = (() => { try { return JSON.parse(fs.readFileSync(STATE)).minUnfilled || 1; } catch { return 1; } })();
  const saveCursor = c => { try { fs.writeFileSync(STATE, JSON.stringify({ minUnfilled: c })); } catch {} };

  async function fill(id, tier, user) {
    const key = TIER_KEYS[Number(tier)];
    if (!key) return true;
    // luck boost is decided from the payer's real on-chain $PACKS balance (0 until the CA is set)
    let luckBoost = 0;
    try { if (user) luckBoost = boostFor(await Chain.packsBalanceOf(user)); } catch (e) {}
    // admin comp (boost.mjs) — same cap as the top $PACKS tier; whichever is larger wins
    try { if (user) luckBoost = Math.max(luckBoost, manualBoost(user).boost); } catch (e) {}
    const res = draw(key, { jackpot, luckBoost });
    const isBell = res.rarity === 'bell';
    const ticker = isBell ? ZERO8 : b8(res.ticker);
    const valueUSDG = BigInt(Math.round(res.value * 1e6));
    try {
      const tx = await vault.fulfillPull(id, ticker, valueUSDG, RARITY_NUM[res.rarity] || 0);
      await tx.wait();
      // award loyalty points once per filled rip (idempotent: a filled request is status=2 and never reprocessed)
      try { if (user) DB.addPoints(user, POINTS[key] || 0); } catch (e) {}
      // site-wide hero stats: +1 pack, + pulled value — same once-per-fill guarantee as points
      try { DB.bumpStats(1, res.value); } catch (e) {}
      // optional Discord ping (fire-and-forget; no-op unless DISCORD_WEBHOOK_URL is set)
      try { Notify.pack({ user, tier: key, rarity: res.rarity, ticker: isBell ? 'BELL' : res.ticker, value: res.value, boost: luckBoost, txHash: tx.hash }); } catch (e) {}
      console.log(`keeper ✓ req ${id} → ${res.rarity} ${isBell ? 'BELL' : res.ticker} $${res.value}${luckBoost ? ` (boost +${luckBoost * 100}%)` : ''} (${tx.hash.slice(0, 12)}…)`);
      return true;
    } catch (e) {
      const m = e.shortMessage || e.message || '';
      if (m.includes('not pending')) return true;   // already filled by a prior attempt
      await Chain.resetNonce();                       // dropped/failed tx → resync nonce so the queue doesn't wedge
      console.log(`keeper ✗ req ${id}: ${m.slice(0, 70)}`); return false;
    }
  }

  async function tick() {
    if (ticking) return;                              // an earlier tick is still draining — don't double-process
    ticking = true;
    try {
      const next = Number(await vault.nextRequestId());
      // collect pending requests in this window (capped so a spike drains in waves, not one giant batch)
      const jobs = [];
      for (let id = minUnfilled; id < next && jobs.length < MAX_PER_TICK; id++) {
        const r = await vault.requests(id);
        if (Number(r.status) === 1) jobs.push({ id, tier: r.tier, user: r.user });
      }
      // fire all fills CONCURRENTLY — the NonceManager assigns sequential nonces, so they broadcast
      // back-to-back instead of one-per-block. This is what stops reveals hanging under load.
      if (jobs.length) { console.log(`keeper: filling ${jobs.length} pending`); await Promise.allSettled(jobs.map(j => fill(j.id, j.tier, j.user))); }
      // advance the cursor over the contiguous run of no-longer-pending requests
      let c = minUnfilled;
      while (c < next) { const r = await vault.requests(c); if (Number(r.status) === 1) break; c++; }
      if (c !== minUnfilled) { minUnfilled = c; saveCursor(minUnfilled); }
    } catch (e) { console.error('keeper tick:', e.message); }
    finally { ticking = false; }
  }

  console.log('keeper ON · vault', VAULT, '· signer', Chain.treasuryAddress(), '· cursor', minUnfilled);
  tick().catch(e => console.error('keeper tick:', e.message));
  setInterval(() => tick().catch(e => console.error('keeper tick:', e.message)), 1500);
}

// standalone mode
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}`) startKeeper();
