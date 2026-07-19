/* ═══════════════════════════════════════════════════════
   PROVABLE FAIRNESS — verifiable commit-reveal for pack draws.

   Model (standard provably-fair, on-chain commit-reveal):
   1. Per ROUND, the keeper generates a random 32-byte serverSeed and commits
      keccak256(seed) ON-CHAIN via commitSeed(round, hash) — BEFORE any of the
      round's rips exist. It cannot be swapped afterward.
   2. Each pack draw is DERIVED, not privately rolled:
        base = keccak256(serverSeed, round, requestId, blockHashOfTheRip)
      → a deterministic uniform stream (seededStream) feeds the SAME odds/values
      as before. The rip's own block hash is the anti-grind input: unknown when the
      seed was committed, so the house can't pick a seed to favor itself.
   3. When the round rotates, the old serverSeed is revealed ON-CHAIN via
      revealSeed(round, seed). Anyone can then recompute every draw in that round
      and confirm it matches the on-chain card. Cheating one pull = provable, forever.

   This is the VERIFIABLE tier (no redeploy — uses the contract's existing
   commitSeed/revealSeed). Outcomes/odds/EV are IDENTICAL to before; only the
   randomness source changed from private crypto to a committed, reproducible seed.
   ═══════════════════════════════════════════════════════ */
import { ethers } from 'ethers';
import crypto from 'node:crypto';
import { DB } from './db.mjs';
import { Chain } from './chain.mjs';

const ROUND_SIZE = Number(process.env.FAIR_ROUND_SIZE || 25);   // fills per round → then rotate + reveal

/* base hash for a single draw. MUST match the frontend verifier byte-for-byte. */
export function fillHash(serverSeed, round, requestId, blockHash) {
  return ethers.solidityPackedKeccak256(
    ['bytes32', 'uint256', 'uint256', 'bytes32'],
    [serverSeed, BigInt(round), BigInt(requestId), blockHash],
  );
}
/* deterministic uniform stream in [0,1) from a base hash — top 52 bits (exact in a JS double,
   so backend and the browser verifier produce byte-identical floats). */
export function seededStream(baseHash) {
  let i = 0;
  return () => {
    const hx = ethers.solidityPackedKeccak256(['bytes32', 'uint256'], [baseHash, BigInt(i++)]);
    return Number(BigInt(hx) >> 204n) / 4503599627370496; // 2**52
  };
}

let _seed = null, _round = 0, _count = 0, _commitTx = null;

function persist() {
  DB.kvSet('fair.round', _round);
  DB.kvSet('fair.seed', _seed || '');
  DB.kvSet('fair.count', _count);
  if (_commitTx) DB.kvSet('fair.commitTx', _commitTx);
}
async function commitCurrent() {
  const commit = ethers.keccak256(_seed);   // == keccak256(abi.encodePacked(bytes32 seed)) the contract checks
  _commitTx = await Chain.commitSeed(_round, commit);
  DB.kvSet('fair.commitTx.' + _round, _commitTx);   // per-round lookup for past rounds
  DB.kvSet('fair.seedForRound.' + _round, _seed);   // so a retried fill can always reproduce this round's draw
  persist();
  console.log(`fairness: round ${_round} seed committed on-chain (${_commitTx.slice(0, 12)}…)`);
}
async function startNewRound() {
  const prevRound = _round, prevSeed = _seed;
  _round += 1;
  _seed = '0x' + crypto.randomBytes(32).toString('hex');
  _count = 0; _commitTx = null;
  persist();
  await commitCurrent();
  // reveal the round that just closed (its seed was hidden while it was live)
  if (prevRound > 0 && prevSeed) {
    try {
      const tx = await Chain.revealSeed(prevRound, prevSeed);
      DB.kvSet('fair.revealedSeed.' + prevRound, prevSeed);
      DB.kvSet('fair.revealTx.' + prevRound, tx);
      console.log(`fairness: round ${prevRound} revealed (${tx.slice(0, 12)}…)`);
    } catch (e) { console.error('fairness reveal round', prevRound, 'failed:', e.shortMessage || e.message); }
  }
}

/* call once at keeper startup — make sure the current round has a committed seed on-chain */
export async function ensureRound() {
  _round = Number(DB.kvGet('fair.round') || 0);
  _seed = DB.kvGet('fair.seed') || null;
  _count = Number(DB.kvGet('fair.count') || 0);
  _commitTx = DB.kvGet('fair.commitTx') || null;
  if (!_round || !_seed) { await startNewRound(); return; }
  if (!_commitTx) { await commitCurrent(); }   // seed existed but commit never landed (restart mid-commit)
  console.log(`fairness ON · round ${_round} · ${_count}/${ROUND_SIZE} fills · commit ${(_commitTx || '').slice(0, 12)}…`);
}

/* keeper calls this before each fill → returns the seeded rng + records the pull's fairness data.
   boost = the luck boost applied to this pull (0 normally) — stored so the verifier reproduces the
   exact odds the keeper rolled against. */
/* the seed for any round — current one lives in memory, past ones are persisted at commit (and revealed) */
function seedForRound(r) {
  if (Number(r) === _round) return _seed;
  return DB.kvGet('fair.seedForRound.' + r) || DB.kvGet('fair.revealedSeed.' + r) || null;
}
export async function forFill(requestId, blockHash, boost = 0) {
  if (!_seed) await ensureRound();
  // IDEMPOTENT: if this request was already recorded (a keeper retry after a failed fulfillPull),
  // reproduce the EXACT draw from the ORIGINAL round/seed/blockHash. Never re-roll against a rotated
  // round — that would mint a card the recorded round can't reproduce, failing honest verification.
  const prior = DB.fairGet(requestId);
  if (prior) {
    const seed = seedForRound(prior.round);
    if (seed) return { round: prior.round, rng: seededStream(fillHash(seed, prior.round, requestId, prior.block_hash)), blockHash: prior.block_hash, commitTx: DB.kvGet('fair.commitTx.' + prior.round) };
    console.warn(`⚠ fairness req ${requestId}: recorded round ${prior.round} has no reconstructable seed`);
  }
  const round = _round;
  const base = fillHash(_seed, round, requestId, blockHash);
  DB.fairSet(requestId, round, blockHash, boost);
  _count += 1; persist();
  if (_count >= ROUND_SIZE) startNewRound().catch(e => console.error('fairness rotate:', e.shortMessage || e.message));
  return { round, rng: seededStream(base), blockHash, commitTx: _commitTx };
}

/* everything the /fair endpoint + verifier need for a given pull */
export function infoFor(requestId) {
  const f = DB.fairGet(requestId);
  if (!f) return null;
  const revealed = DB.kvGet('fair.revealedSeed.' + f.round) || null;
  return {
    requestId: Number(requestId), round: f.round, blockHash: f.block_hash, boost: f.boost || 0,
    commitHash: revealed ? ethers.keccak256(revealed) : (Number(f.round) === _round ? ethers.keccak256(_seed) : null),
    commitTx: Number(f.round) === _round ? _commitTx : (DB.kvGet('fair.commitTx.' + f.round) || null),
    revealed: !!revealed, serverSeed: revealed,
    revealTx: DB.kvGet('fair.revealTx.' + f.round) || null,
    roundSize: ROUND_SIZE,
  };
}
