/* Server-authoritative odds engine. The browser never decides a pull — it asks
   the server, the server rolls with crypto RNG and records the result. This is the
   anti-cheat: a hacked client can request an open, it cannot fabricate a CHARTER.
   Odds/values mirror the frontend's REAL (non-boosted) numbers. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* ── manual luck-boost comps (admin-granted, time-boxed) — backend/boosts.json via boost.mjs.
   Same effect as the max $PACKS ladder tier (+10% → ~96% RTP), house pays for the better odds.
   Independent of the BOOST_END promo window; capped at +10%; expires by timestamp. ── */
const BOOSTS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'boosts.json');
export function manualBoost(addr) {
  try {
    const m = JSON.parse(fs.readFileSync(BOOSTS_FILE, 'utf8'));
    const e = m[(addr || '').toLowerCase()];
    if (e && typeof e.boost === 'number' && e.until > Date.now()) return { boost: Math.min(e.boost, 0.10), until: e.until };
  } catch (e) {}
  return { boost: 0, until: 0 };
}

/* prices are live on-chain USDG/stock pool prices (Robinhood Chain, verified 2026-07-16). */
export const STOCKS = {
  NVDA:{name:'Nvidia Corp.',price:207.39}, TSLA:{name:'Tesla Inc.',price:389.36}, AAPL:{name:'Apple Inc.',price:329.57},
  MSFT:{name:'Microsoft Corp.',price:399.49}, GOOGL:{name:'Alphabet Inc.',price:360.22}, AMZN:{name:'Amazon.com Inc.',price:253.18},
  SPY:{name:'S&P 500 ETF',price:751.93}, META:{name:'Meta Platforms',price:670.61}, AMD:{name:'AMD',price:504.64},
  PLTR:{name:'Palantir',price:132.94}, MU:{name:'Micron Technology',price:852.98}, SNDK:{name:'SanDisk',price:1509.9},
  ORCL:{name:'Oracle Corp.',price:127.35}, SPCX:{name:'SpaceX',price:132.68}, COIN:{name:'Coinbase',price:359.02},
  CRCL:{name:'Circle',price:63.79}, CRWV:{name:'CoreWeave',price:75.16}, BABA:{name:'Alibaba',price:98.9},
  BE:{name:'Bloom Energy',price:228.09}, USAR:{name:'USA Rare Earth',price:17.1}, INTC:{name:'Intel Corp.',price:99.75},
};
/* Only DEEP/MEDIUM-liquidity RH-chain tokens are awarded, so every pulled card withdraws cleanly.
   Thin names (COIN/CRCL/CRWV/BABA/BE/USAR/INTC) exist in pools.json but are not in the pull pools. */
const POOLS = {
  penny:   ['AMD','MU','SNDK','ORCL','AMZN','META'],
  dividend:['AAPL','MSFT','GOOGL','AMZN','SPY','MU'],
  bluechip:['NVDA','TSLA','AMD','PLTR','META','MSFT'],
  whale:   ['NVDA','TSLA','PLTR','GOOGL','META','SPCX'],
  charter: ['NVDA','TSLA','SPCX','GOOGL','AAPL'],
};
export const TIERS = {
  trenches:{ price:1,  odds:[['penny',72],['dividend',21],['bluechip',5.5],['whale',1.4],['charter',0.1]], values:{penny:[0.40,0.64],dividend:[0.9,1.3],bluechip:[1.8,3.4],whale:[4.5,7.5],charter:[50,50]} },
  thug:{     price:5,  odds:[['penny',70],['dividend',23],['bluechip',5.5],['whale',1.4],['charter',0.1]], values:{penny:[2,3.1],dividend:[4.4,6.3],bluechip:[8.8,16.5],whale:[21,37],charter:[250,250]} },  // $5 · no Bell (cheap-tier) · on-chain tier id 6
  common:{   price:10, odds:[['penny',68],['dividend',24],['bluechip',6.5],['whale',1.4],['charter',0.1]], values:{penny:[3.6,6],dividend:[7,13],bluechip:[16,34],whale:[50,81],charter:[500,500]} },
  preferred:{price:25, odds:[['penny',66],['dividend',25],['bluechip',7],['whale',1.9],['charter',0.1]],   values:{penny:[10,15],dividend:[18,31],bluechip:[45,82],whale:[95,160],charter:[730,730]} },
  degen:{    price:50, odds:[['penny',64],['dividend',26],['bluechip',7.8],['whale',2.1],['charter',0.1],['bell',0.004]], values:{penny:[20,28],dividend:[36,56],bluechip:[90,160],whale:[200,340],charter:[1200,1200]}, bell:true },
  founders:{ price:100,odds:[['penny',62],['dividend',27],['bluechip',8.5],['whale',2.4],['charter',0.1],['bell',0.004]], values:{penny:[39,54],dividend:[73,120],bluechip:[160,290],whale:[370,630],charter:[2500,2500]}, bell:true },
  gigachad:{ price:1000,odds:[['penny',58],['dividend',28],['bluechip',10],['whale',3.8],['charter',0.2],['bell',0.004]], values:{penny:[340,480],dividend:[640,1020],bluechip:[1360,2550],whale:[3230,5520],charter:[25000,25000]}, bell:true },
};

/* points earned per pack rip (loyalty score; purely off-chain, persisted per wallet) */
export const POINTS = { trenches: 10, thug: 50, common: 120, preferred: 500, degen: 2000, founders: 5000, gigachad: 20000 };

/* crypto-strong uniform in [0,1). The draw takes an OPTIONAL rng function so a caller can inject a
   deterministic, seed-derived stream (provable fairness). Default = crypto (duels/rewards/legacy). */
function rng() { return crypto.randomInt(0, 2 ** 32) / 2 ** 32; }
function rand(lo, hi, R = rng) { return lo + R() * (hi - lo); }
function pick(arr, R = rng) { return arr[Math.min(arr.length - 1, Math.floor(R() * arr.length))]; }

/* Launch-week promo window. The boost applies only until BOOST_END (an ISO datetime in
   .env, e.g. "2026-07-24T00:00:00Z"). Unset → always on (dev/testing). After it, everyone
   is back to the base ~88% RTP. Drives both the roll and the advertised EV, so they never diverge. */
export function boostEndMs() { const t = process.env.BOOST_END ? Date.parse(process.env.BOOST_END) : NaN; return Number.isNaN(t) ? null : t; }
export function boostActive() { const t = boostEndMs(); return t == null || Date.now() < t; }

/* $PACKS holder luck-boost ladder (launch week only). packsHeld → boost fraction.
   100k → +5% · 1M → +7.5% · 5M → +10% (max). Returns 0 once the promo window closes. */
export function boostFor(packsHeld = 0) {
  if (!boostActive()) return 0;
  if (packsHeld >= 5_000_000) return 0.10;
  if (packsHeld >= 1_000_000) return 0.075;
  if (packsHeld >= 100_000)   return 0.05;
  return 0;
}

/* The one boost transform used by BOTH the roll and evOf — so the EV we advertise is
   always the EV of the odds we actually roll. Moves `luckBoost` of penny's probability
   mass into the other rarities, split IN PROPORTION to their existing weights (so the
   rare-but-huge CHARTER/BELL slots don't balloon EV). Total probability is preserved. */
function boostedOdds(oddsPairs, luckBoost = 0) {
  const odds = oddsPairs.map(([r, p]) => [r, p]);
  if (!(luckBoost > 0) || odds.length < 2) return odds;
  const shift = odds[0][1] * luckBoost;                       // penny sits at index 0
  const otherSum = odds.slice(1).reduce((s, [, p]) => s + p, 0) || 1;
  odds[0][1] -= shift;
  for (let i = 1; i < odds.length; i++) odds[i][1] += shift * (odds[i][1] / otherSum);
  return odds;
}

function drawRarity(tierKey, luckBoost = 0, R = rng) {
  const odds = boostedOdds(TIERS[tierKey].odds, luckBoost);
  const total = odds.reduce((s, [, p]) => s + p, 0);
  let roll = R() * total;
  for (const [r, p] of odds) { if ((roll -= p) <= 0) return r; }
  return odds[0][0];
}

/* progressive Bell jackpot lives server-side; caller passes current pot.
   noBell=true (duels) remaps a bell roll to CHARTER — a 1v1 pull can't award the progressive pot. */
export function draw(tierKey, { luckBoost = 0, jackpot = 0, noBell = false, rng: R = rng } = {}) {
  const t = TIERS[tierKey];
  if (!t) throw new Error('bad tier');
  // rng is consumed in a FIXED order — rarity, then ticker, then value — so a seeded stream
  // (provable fairness) is exactly reproducible by an independent verifier.
  let rarity = drawRarity(tierKey, luckBoost, R);
  if (noBell && rarity === 'bell') rarity = 'charter';

  if (rarity === 'bell') {
    return { rarity, ticker: '🔔', company: 'THE BELL — PROGRESSIVE POT', value: jackpot, tier: tierKey };
  }
  if (rarity === 'charter') {
    const [lo, hi] = t.values.charter, value = lo; // charter is a fixed grail value
    const ticker = pick(POOLS.charter, R), s = STOCKS[ticker];
    return { rarity, ticker, company: s.name, value, tier: tierKey, mult: value / t.price };
  }
  const ticker = pick(POOLS[rarity], R), s = STOCKS[ticker];
  const [lo, hi] = t.values[rarity];
  const value = Math.round(rand(lo, hi, R) * 100) / 100;
  return { rarity, ticker, company: s.name, value, tier: tierKey, mult: value / t.price };
}

/* expected value of a tier as a fraction of price — used to sanity-check the house edge.
   luckBoost applies the SAME transform the roll uses, so evOf is the true RTP a boosted
   holder sees (e.g. base ~88% → +5% ≈ 93% → +10% ≈ 97%). */
export function evOf(tierKey, jackpot = 0, luckBoost = 0) {
  const t = TIERS[tierKey];
  const odds = boostedOdds(t.odds, luckBoost);
  const total = odds.reduce((s, [, p]) => s + p, 0);
  let ev = 0;
  for (const [r, p] of odds) {
    const w = p / total;
    if (r === 'bell') ev += w * jackpot;
    else { const [lo, hi] = t.values[r]; ev += w * ((lo + hi) / 2); }
  }
  return ev / t.price;
}

export function sharesFor(ticker, usd) { return STOCKS[ticker] ? usd / STOCKS[ticker].price : 0; }

/* the EXACT tables the server draws against — served to the provable-fairness verifier so it
   recomputes with the same numbers (the frontend's display TIERS are marketing-rounded and differ).
   Only the fields a recompute needs: per-tier price/odds/values + the ticker pools. */
export function drawConfig() {
  const tiers = {};
  for (const [k, t] of Object.entries(TIERS)) tiers[k] = { price: t.price, odds: t.odds, values: t.values };
  return { tiers, pools: POOLS };
}
