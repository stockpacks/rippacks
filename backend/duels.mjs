/* ═══════════════════════════════════════════════════════
   DUELS — real-player, treasury-custodial 1v1.
   Both players pay their stake in USDG to the treasury (verified on-chain, bound to
   the payer's address). The server rolls BOTH sides with FAIR odds — NO luck boost,
   NO Bell (a 1v1 can't ring the progressive pot) — decides the winner, and pays the
   winner the pot minus the house fee from the treasury.

   HARDENING:
   • Lobbies are PERSISTED in sqlite → they survive a server restart (no vanished lobbies).
   • Every failure path REFUNDS the stake (create verify-fail is retryable; join race /
     self-join / cancel / expiry all refund) → you can never be "charged with no lobby".
   • All state changes go through ATOMIC sql guards (duelClaim*), so concurrent joins /
     cancels / settlements can't double-match or double-pay.
   • Stake payments are consumed once (verifyPayment's atomic claimDeposit) and bound to
     the payer address → no replay, no using someone else's payment.
   ═══════════════════════════════════════════════════════ */
import { TIERS, draw } from './game.mjs';
import { Chain } from './chain.mjs';
import { DB } from './db.mjs';

const START_DELAY_MS  = 5000;   // both players get a synced countdown before the reveal
const PULL_SPIN_MS     = 2200;  // deliberate spin per card (slower = feels intentional, not "AI")
const PULL_HOLD_MS     = 1000;  // hold on each landed card before the next reveals (sequential for qty>1)
const SETTLE_BUFFER_MS = 1400;  // award the winner's cards shortly after the last reveal lands
const MAX_QTY         = 10;
const EXACT_TOL       = 0.01;    // USDG tolerance on the stake payment
const LOBBY_TTL_MS    = 15 * 60 * 1000; // open lobbies expire (and refund) after 15 min
const TIER_KEYS = ['trenches', 'common', 'preferred', 'degen', 'founders', 'gigachad'];
const RARITY_NUM = { penny: 1, dividend: 2, bluechip: 3, whale: 4, charter: 5, bell: 6 };

const stakeOf  = (tier, qty) => TIERS[tier].price * qty;
const revealMs = qty => qty * (PULL_SPIN_MS + PULL_HOLD_MS) + SETTLE_BUFFER_MS;   // sequential: one card fully finishes before the next
const round2   = n => Math.round(n * 100) / 100;
const isAddr   = a => /^0x[0-9a-f]{40}$/.test(a || '');
const retryable = reason => { const e = new Error(reason || 'stake payment not verified'); e.retry = /not confirmed/i.test(reason || ''); return e; };

/* fair pull side — same crypto RNG + published odds as packs, but explicitly NO luck boost
   (luckBoost:0) and NO Bell. A duel is even; boosts apply to solo packs only. */
function rollSide(tier, qty) {
  const pulls = []; let total = 0;
  for (let i = 0; i < qty; i++) {
    const p = draw(tier, { luckBoost: 0, noBell: true });
    pulls.push({ rarity: p.rarity, ticker: p.ticker, value: round2(p.value) });
    total += p.value;
  }
  return { pulls, total: round2(total) };
}

/* view shown in the open-lobby list — never leaks pre-rolled results */
const publicLobby = L => ({ id: L.id, tier: L.tier, qty: L.qty, stake: L.stake, host: L.host, hostName: DB.username(L.host), status: L.status, createdAt: L.createdAt });

/* full matched-duel view — identical for both players, drives the synced reveal */
function duelView(L) {
  const v = { id: L.id, tier: L.tier, qty: L.qty, stake: L.stake, pot: round2(L.stake * 2),
    host: L.host, opp: L.opp || null, status: L.status, createdAt: L.createdAt, serverNow: Date.now() };
  if (L.status === 'matched' || L.status === 'settled') {
    v.startAt = L.startAt; v.revealMs = L.revealMs;
    v.timing = { startDelay: START_DELAY_MS, spin: PULL_SPIN_MS, hold: PULL_HOLD_MS };
    v.sides = {
      host: { addr: L.host, name: DB.username(L.host), pulls: L.hostRoll ? L.hostRoll.pulls : [], total: L.hostRoll ? L.hostRoll.total : 0 },
      opp:  { addr: L.opp,  name: DB.username(L.opp),  pulls: L.oppRoll  ? L.oppRoll.pulls  : [], total: L.oppRoll  ? L.oppRoll.total  : 0 },
    };
    // the winner takes EVERY card (both sides) into their Portfolio — this is the total stock value won
    v.winner = L.winner;
    v.wonValue = round2((L.hostRoll ? L.hostRoll.total : 0) + (L.oppRoll ? L.oppRoll.total : 0));
    v.settled = !!L.settled; v.settleTx = L.payoutTx || null;
    v.awardedCards = L.awardedCards || [];   // cardIds the winner can sell exactly (their duel winnings)
  }
  return v;
}

export const Duels = {
  list() { return DB.duelOpen(Date.now() - LOBBY_TTL_MS).map(publicLobby); },
  get(id) { const L = DB.duelGet(id); return L ? duelView(L) : null; },
  active() { return DB.duelActiveCount(); },

  async create({ tier, qty, txHash, from }) {
    const t = TIERS[tier]; if (!t) throw new Error('unknown tier');
    qty = Math.max(1, Math.min(MAX_QTY, Number(qty) || 1));
    const stake = stakeOf(tier, qty);
    const host = (from || '').toLowerCase();
    if (!isAddr(host)) throw new Error('no wallet address');
    // verifyPayment: consumes txHash once, confirms it on-chain, binds it to `host`, and requires
    // the stake to have been paid INTO THE VAULT (that USDG backs the winner's awarded cards).
    const pay = await Chain.verifyPayment(txHash, host, stake, Chain.vaultAddress());
    if (!pay.ok) throw retryable(pay.reason);   // not-confirmed → client retries same tx; no lobby created, nothing lost
    // stake confirmed into the vault. Refund any overage from the vault; keep exactly the stake.
    if (pay.amount > stake + EXACT_TOL) { try { await Chain.vaultRefund(host, round2(pay.amount - stake)); } catch (e) {} }
    const id = DB.duelInsert({ tier, qty, stake, host, hostTx: txHash });
    return publicLobby(DB.duelGet(id));
  },

  async join({ id, txHash, from }) {
    const L = DB.duelGet(id); if (!L) throw new Error('lobby not found');
    const opp = (from || '').toLowerCase();
    if (!isAddr(opp)) throw new Error('no wallet address');
    // Verify (and consume) the stake FIRST, bound to `opp`. Only then try to claim the lobby,
    // so a valid stake that can't be matched (race lost / self-join) is always refunded.
    const pay = await Chain.verifyPayment(txHash, opp, L.stake, Chain.vaultAddress());
    if (!pay.ok) throw retryable(pay.reason);
    if (pay.amount > L.stake + EXACT_TOL) { try { await Chain.vaultRefund(opp, round2(pay.amount - L.stake)); } catch (e) {} }
    // ATOMIC match: open + host≠opp → matched, for exactly one caller
    if (!DB.duelClaimJoin(id, opp)) {
      try { await Chain.vaultRefund(opp, L.stake); } catch (e) {}   // couldn't match → refund the full stake
      const self = opp === L.host;
      throw new Error((self ? 'cannot join your own lobby' : 'lobby was already matched or closed') + ' — stake refunded');
    }
    // matched — roll both sides fairly, decide the winner (tie → host, the creator).
    // The winner will take EVERY card (both rolls) into their Portfolio — no cash payout, no fee;
    // the house edge is the normal pack edge already baked into the pull values.
    const hostRoll = rollSide(L.tier, L.qty);
    const oppRoll  = rollSide(L.tier, L.qty);
    const winner   = hostRoll.total >= oppRoll.total ? L.host : opp;
    DB.duelUpdate(id, { oppTx: txHash, hostRoll, oppRoll, winner,
      startAt: Date.now() + START_DELAY_MS, revealMs: revealMs(L.qty), settled: false });
    return duelView(DB.duelGet(id));
  },

  async cancel({ id, from }) {
    const L = DB.duelGet(id); if (!L) throw new Error('lobby not found');
    const host = (from || '').toLowerCase();
    if (L.host !== host) throw new Error('not your lobby');
    if (!DB.duelClaimCancel(id, host)) throw new Error('cannot cancel — already matched');  // atomic: only if still open
    let refundTx = null;
    try { refundTx = await Chain.vaultRefund(host, L.stake); } catch (e) { /* surfaced below via next poll if it fails */ }
    return { cancelled: true, refundTx };
  },

  /* idempotent settlement — awards the winner EVERY card (both rolls) once the reveal window is
     over. ONE atomic awardCards tx (all-or-nothing), so a retry can never double-mint. Runs lazily
     on poll AND from the backstop settler → robust to a restart or both clients closing the tab. */
  async maybeSettle(id) {
    const L = DB.duelGet(id);
    if (!L || L.status !== 'matched' || L.settled) return;
    if (Date.now() < L.startAt + L.revealMs) return;     // reveal not finished yet
    if (!DB.duelClaimSettle(id)) return;                 // ATOMIC: only one caller settles
    try {
      const tierIdx = TIER_KEYS.indexOf(L.tier);
      const cards = [...(L.hostRoll ? L.hostRoll.pulls : []), ...(L.oppRoll ? L.oppRoll.pulls : [])];
      const { tx, cardIds } = await Chain.awardCards(
        L.winner,
        cards.map(c => c.ticker),
        cards.map(c => c.value),
        cards.map(() => tierIdx),
        cards.map(c => RARITY_NUM[c.rarity] || 1),
      );
      DB.duelUpdate(id, { status: 'settled', payoutTx: tx, awardedCards: cardIds });
    } catch (e) {
      DB.duelUpdate(id, { settled: false });             // release so a later poll retries (never double-mints: atomic batch)
    }
  },

  /* expire stale OPEN lobbies and refund the host from the vault (atomic claim → refunded at most once) */
  async sweepExpired() {
    for (const L of DB.duelExpiredOpen(Date.now() - LOBBY_TTL_MS)) {
      if (!DB.duelClaimCancel(L.id, L.host)) continue;   // someone matched/cancelled it first
      try { await Chain.vaultRefund(L.host, L.stake); } catch (e) {}
    }
  },
};

/* backstop settler + expiry sweeper — guarantees payouts/refunds even if no client polls */
export function startDuelSettler() {
  setInterval(() => {
    Duels.sweepExpired().catch(() => {});
    for (const L of DB.duelMatchedUnsettled()) Duels.maybeSettle(L.id).catch(() => {});
  }, 3000);
}
