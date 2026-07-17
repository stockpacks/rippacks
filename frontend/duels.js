/* ═══════════════════════════════════════════════════════
   DUELS / LOBBIES — real-player, treasury-custodial 1v1 (separate page)
   loaded after app.js; reuses TIERS / POOLS / STOCKS / GRAIL / RARITY_COLOR /
   logoHTML / pick / rand / $ / toast / shortAddr / Ledger / API / sendRipPayment /
   connectWallet / onRHChain / switchToRH / readUsdgBalance / tone / bellStrike
   ═══════════════════════════════════════════════════════ */
'use strict';

let lobbies = [];                 // open lobbies from the server (rendered on the Duels page)
let lobbyTier = 'preferred', lobbyQty = 1;
const DUEL_FEE = 0.03;            // house keeps 3% of the pot; winner collects the rest (never shown)
const CELL_H = 84;               // roulette reel cell height (px) — must match .dcell in CSS

const usdMoney = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const stakeOf  = (tier, qty) => TIERS[tier].price * qty;

/* live state */
let myLobbyId  = null;   // a lobby I created and am waiting on
let myLobbyPoll= null;   // interval polling my waiting lobby (runs globally — cross-page)
let listPoll   = null;   // interval refreshing the open-lobby list (only on the Duels page)
let activeDuel = null;   // the duel currently on screen (guards double-launch)
let settlePoll = null;   // interval confirming the payout landed

/* ── duel lock — server-ENFORCED (backend refuses create/join until DUELS_ENABLED=1);
      this UI mirror just keeps users from paying a stake the server would reject ── */
function duelsLocked() { return !(window.API && API.duelsEnabled); }
function applyDuelLock() {
  const btn = $('createLobbyBtn');
  if (btn) { btn.disabled = duelsLocked(); btn.innerHTML = duelsLocked() ? '🔒 Unlocking Soon' : '＋ Create a lobby'; }
}

/* ── create-lobby modal ── */
function openLobbyModal() {
  if (duelsLocked()) { toast('🔒 Duels are unlocking soon'); return; }
  if (!requireWallet()) return;
  lobbyTier = 'preferred'; lobbyQty = 1; renderTierPicker(); updateStakeBox();
  $('lobbyModal').classList.remove('hidden');
}
function renderTierPicker() {
  $('tierPicker').innerHTML = Object.values(TIERS).map(t => `
    <button type="button" class="tp-chip ${t.key === lobbyTier ? 'sel' : ''}" data-tp="${t.key}">
      <div class="tp-pack"><img src="${t.img}" alt="${t.label}" loading="lazy" draggable="false"></div>
      <span class="tp-name">${t.label.replace(' PACK', '')}</span>
      <span class="tp-price">$${t.price}</span>
    </button>`).join('');
  $('tierPicker').querySelectorAll('[data-tp]').forEach(b => b.onclick = () => { lobbyTier = b.dataset.tp; renderTierPicker(); updateStakeBox(); });
}
function updateStakeBox() {
  const stake = stakeOf(lobbyTier, lobbyQty), name = TIERS[lobbyTier].label.replace(' PACK', '');
  $('qtyVal').textContent = lobbyQty;
  $('openLobbyPrice').textContent = usdMoney(stake);
  // NO projected winnings — you can win more or less; only what you actually pay is shown.
  $('stakeBox').innerHTML = `
    <div class="sb-row"><span>Your stake</span><b>${usdMoney(stake)}</b></div>
    <div class="sb-row"><span>Total pot</span><b class="gold-b">${usdMoney(stake * 2)}</b></div>
    <div class="sb-note">${lobbyQty}× ${name} pack${lobbyQty > 1 ? 's' : ''} each · winner takes the pot.</div>`;
}

/* ── lobby list (open lobbies from the server) ── */
async function renderLobbies() {
  const list = $('lobbyList'); if (!list) return;
  applyDuelLock();
  if (duelsLocked()) {
    if ($('duelsOpenCount')) $('duelsOpenCount').textContent = 0;
    list.innerHTML = `<div class="lobby-empty">
      <div class="le-icon">🔒</div>
      <div class="le-title">Duels are unlocking soon</div>
      <div class="le-sub">Head-to-head rips go live shortly — rip packs solo in the meantime.</div>
    </div>`;
    return;
  }
  try { const r = await API.duelList(); if (r && Array.isArray(r.lobbies)) lobbies = r.lobbies; } catch (e) {}
  const mine = (Ledger.wallet || '').toLowerCase();
  if ($('duelsOpenCount')) $('duelsOpenCount').textContent = lobbies.length;
  if (!lobbies.length) {
    list.innerHTML = `<div class="lobby-empty">
      <div class="le-icon">⚔️</div>
      <div class="le-title">No open lobbies right now</div>
      <div class="le-sub">Be the first — create a lobby and a real challenger will match your stake.</div>
      <button class="btn btn-gold" type="button" onclick="openLobbyModal()">＋ Create a lobby</button>
    </div>`;
    return;
  }
  list.innerHTML = lobbies.map(L => {
    const t = TIERS[L.tier], isMine = L.host === mine;
    const right = isMine
      ? `<span class="lc-wait"><span class="live-dot gold"></span>waiting for challenger</span><button class="btn btn-ghost btn-sm" type="button" onclick="cancelLobby(${L.id})">Cancel</button>`
      : `<button class="btn btn-primary btn-sm" type="button" onclick="joinLobby(${L.id})">Join · ${usdMoney(L.stake)}</button>`;
    return `<div class="lobby-card ${isMine ? 'mine' : ''}">
      <div class="lc-left">
        <div class="lc-tier">${t.label} <span class="lc-qty">×${L.qty}</span></div>
        <div class="lc-host">${isMine ? 'You' : (L.hostName || shortAddr(L.host))} · staked ${usdMoney(L.stake)}</div>
      </div>
      <div class="lc-mid">
        <div class="lc-cell"><b>${usdMoney(L.stake * 2)}</b><span>pot</span></div>
      </div>
      <div class="lc-right">${right}</div>
    </div>`;
  }).join('');
}

/* shared guards — reused from the pack-rip flow */
function requireWallet() {
  if (!window.API) { toast('Still loading…'); return false; }
  if (!Ledger.wallet) { toast('Connect your wallet to duel'); connectWallet(); return false; }
  if (typeof onRHChain !== 'undefined' && !onRHChain) { toast('Switch to Robinhood Chain to duel'); switchToRH(); return false; }
  return true;
}
async function ensureLive() {
  if (!API.online) await API.health();
  if (!API.online) { toast('Server unreachable — the backend must be running to duel'); return false; }
  return true;
}

/* ── create a lobby (pay the stake, then open it for a real opponent) ── */
/* retry a duel submit while the server is still confirming the stake payment (r.retry) —
   so a slow on-chain confirmation never leaves you charged with no lobby. */
async function submitWithRetry(fn, onWait, tries = 6, gapMs = 3000) {
  for (let i = 0; i < tries; i++) {
    const r = await fn();
    if (!r || !r.retry) return r;                 // success, or a real (non-retryable) error
    if (onWait) onWait();
    await new Promise(res => setTimeout(res, gapMs));
  }
  return fn();                                     // final attempt
}
async function createLobby() {
  if (duelsLocked()) { toast('🔒 Duels are unlocking soon'); return; }   // block BEFORE the wallet payment
  if (!requireWallet() || !(await ensureLive())) return;
  const stake = stakeOf(lobbyTier, lobbyQty), tier = lobbyTier, qty = lobbyQty;
  const btn = $('openLobbyBtn'); const old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = 'Confirm payment in wallet…'; }
  try {
    const txHash = await sendRipPayment(stake, Vault.addr);     // USDG stake → the VAULT (backs the winner's cards)
    if (btn) btn.innerHTML = 'Confirming on-chain…';
    const r = await submitWithRetry(() => API.duelCreate(tier, qty, txHash), () => { if (btn) btn.innerHTML = 'Confirming payment…'; });
    if (r.error) throw new Error(r.error);
    myLobbyId = r.lobby.id;
    $('lobbyModal').classList.add('hidden');
    toast('⚔️ Lobby open — waiting for a challenger');
    if (typeof window.showDuels === 'function') window.showDuels();
    renderLobbies();
    startMyLobbyPoll();
  } catch (e) {
    toast(e && e.message ? e.message.slice(0, 120) : 'Could not open lobby');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = old; }
  }
}
async function cancelLobby(id) {
  if (typeof ensureAuth === 'function' && !(await ensureAuth())) return;   // cancel is signature-gated (only the host)
  API.duelCancel(id).then(r => {
    if (r && r.error) { toast(r.error); return; }
    if (myLobbyId === id) { myLobbyId = null; stopMyLobbyPoll(); }
    toast('Lobby cancelled — stake refunded');
    if (Ledger.wallet) readUsdgBalance(Ledger.wallet);
    renderLobbies();
  }).catch(() => toast('Could not cancel'));
}

/* ── join a lobby (confirm what you pay + which packs, then stake and duel) ── */
function joinLobby(id) {
  if (duelsLocked()) { toast('🔒 Duels are unlocking soon'); return; }   // block BEFORE the wallet payment
  if (!requireWallet()) return;
  const L = lobbies.find(x => x.id === id); if (!L) { toast('That lobby is gone'); renderLobbies(); return; }
  const t = TIERS[L.tier], name = t.label.replace(' PACK', '');
  duelConfirm({
    title: `Join this duel?`,
    body: `<div class="djc-pack"><img src="${t.img}" alt=""></div>
      <div class="djc-lines">
        <div class="djc-row"><span>Pack</span><b>${t.label} ×${L.qty}</b></div>
        <div class="djc-row"><span>You pay</span><b class="gold-b">${usdMoney(L.stake)}</b></div>
        <div class="djc-row"><span>Total pot</span><b>${usdMoney(L.stake * 2)}</b></div>
      </div>
      <div class="djc-note">You'll rip ${L.qty}× ${name}. Highest total pull takes the whole pot.</div>`,
    cta: `Pay ${usdMoney(L.stake)} & duel`,
    onYes: () => payAndJoin(L),
  });
}
async function payAndJoin(L) {
  if (!(await ensureLive())) return;
  try {
    // pre-check the lobby is still open before spending, to avoid a needless refund round-trip
    try { const pre = (await API.duelGet(L.id)).duel; if (!pre || pre.status !== 'open') { toast('That lobby was just taken'); renderLobbies(); return; } } catch (e) {}
    toast('Confirm the stake in your wallet…');
    const txHash = await sendRipPayment(L.stake, Vault.addr);   // stake → the VAULT (backs the winner's cards)
    const r = await submitWithRetry(() => API.duelJoin(L.id, txHash), () => toast('Confirming payment…'));
    if (r.error) throw new Error(r.error);
    launchDuel(r.duel);                                        // I'm the opponent — reveal begins synced
  } catch (e) {
    toast(e && e.message ? e.message.slice(0, 120) : 'Could not join the duel');
    if (Ledger.wallet) readUsdgBalance(Ledger.wallet);         // reflect a refund if the stake bounced back
  }
}

/* ── my-lobby poller: fires globally so a match pops even mid-rip or on another page ── */
function startMyLobbyPoll() {
  stopMyLobbyPoll();
  if (!myLobbyId) return;
  myLobbyPoll = setInterval(async () => {
    if (!myLobbyId) return stopMyLobbyPoll();
    let d; try { d = (await API.duelGet(myLobbyId)).duel; } catch (e) { return; }
    if (!d) { myLobbyId = null; return stopMyLobbyPoll(); }
    if (d.status === 'matched' || d.status === 'settled') {
      const id = myLobbyId; myLobbyId = null; stopMyLobbyPoll();
      if (!activeDuel || activeDuel.id !== id) { duelNotify('⚔️ A challenger joined — your duel is starting!'); launchDuel(d); }
    }
  }, 1500);
}
function stopMyLobbyPoll() { if (myLobbyPoll) { clearInterval(myLobbyPoll); myLobbyPoll = null; } }

/* list poll — only while the Duels page is visible */
function startListPoll() { stopListPoll(); listPoll = setInterval(renderLobbies, 2500); }
function stopListPoll() { if (listPoll) { clearInterval(listPoll); listPoll = null; } }

/* ═══════════ THE DUEL — synchronized roulette reveal ═══════════ */
function showDuelOverlay() { $('duelOverlay').classList.remove('hidden'); }
function closeDuel() {
  $('duelOverlay').classList.add('hidden');
  if (settlePoll) { clearInterval(settlePoll); settlePoll = null; }
  activeDuel = null;
  if (Ledger.wallet) readUsdgBalance(Ledger.wallet);
}

const RLABEL = r => (typeof RARITY_LABEL !== 'undefined' && RARITY_LABEL[r]) || r;
function renderDuelSide(id, name, qty) {
  const cards = Array.from({ length: qty }, (_, i) =>
    `<div class="dcard" data-slot="${i}"><div class="dcard-inner">
       <div class="dcard-face dcard-back"><span class="dcb-mark">◆</span></div>
       <div class="dcard-face dcard-front"></div>
     </div></div>`).join('');
  $(id).innerHTML = `<div class="duel-name">${name}</div><div class="duel-cards q${qty}">${cards}</div><div class="duel-total" data-total>$0.00</div>`;
  $(id).classList.remove('winner', 'loser');
}
/* start the "searching" phase on a face-down card — a rush of cycling tickers behind the back */
function armCard(sideId, i) {
  const card = $(sideId).querySelector(`.dcard[data-slot="${i}"]`); if (!card) return;
  card.classList.add('searching'); card.classList.remove('flipped', 'landed');
  const back = card.querySelector('.dcard-back'), pool = Object.keys(STOCKS);
  if (card._rush) clearInterval(card._rush);
  card._rush = setInterval(() => { back.innerHTML = logoHTML(pick(pool), 'dcb-logo'); }, 85);
  // no sound on the spin — the card clip plays on the flip (playCardSound in the reveal loop)
}
/* flip the card to reveal the real stock — a proper certificate face, not a bare logo */
function revealCard(sideId, i, pull) {
  const card = $(sideId).querySelector(`.dcard[data-slot="${i}"]`); if (!card) return;
  if (card._rush) { clearInterval(card._rush); card._rush = null; }
  card.classList.remove('searching');
  card.style.setProperty('--rc', RARITY_COLOR[pull.rarity] || '#888');
  const s = STOCKS[pull.ticker], isBell = pull.ticker === '🔔';
  card.querySelector('.dcard-front').innerHTML =
    `<div class="dcf-rarity">${RLABEL(pull.rarity)}</div>
     <div class="dcf-logo">${isBell ? '🔔' : logoHTML(pull.ticker, 'dcf-img')}</div>
     <div class="dcf-tk">${isBell ? 'THE BELL' : pull.ticker}</div>
     <div class="dcf-co">${s ? s.name : ''}</div>
     <div class="dcf-val">${usdMoney(pull.value)}</div>`;
  card.classList.add('flipped', 'landed');
  // reveal sound is the real card clip, fired once per index from the reveal loop (playCardSound)
}

function launchDuel(view) {
  if (activeDuel && activeDuel.id === view.id) return;
  if (!view || !view.sides) return;
  activeDuel = view;
  const skew = (view.serverNow || Date.now()) - Date.now();          // server clock − my clock
  const iAmHost = Ledger.wallet && Ledger.wallet.toLowerCase() === view.host;
  const me   = iAmHost ? view.sides.host : view.sides.opp;
  const them = iAmHost ? view.sides.opp : view.sides.host;
  const oppName = them.name || shortAddr(them.addr);
  const spin = (view.timing && view.timing.spin) || 2200;
  const hold = (view.timing && view.timing.hold) || 1000;

  $('duelTopline').innerHTML = `⚔️ ${TIERS[view.tier].label} · ×${view.qty} · pot ${usdMoney(view.pot)}`;
  $('duelResult').classList.add('hidden'); $('duelResult').innerHTML = '';
  renderDuelSide('sideYou', 'You', view.qty);
  renderDuelSide('sideOpp', oppName, view.qty);
  showDuelOverlay();

  // countdown overlay until the shared start moment
  let count = $('duelCount'); if (!count) { count = document.createElement('div'); count.className = 'duel-count'; count.id = 'duelCount'; $('duelOverlay').querySelector('.duel-arena').appendChild(count); }
  count.classList.remove('hidden');
  const startLocal = view.startAt - skew;                            // my-clock instant to begin
  const at = (t, fn) => setTimeout(fn, Math.max(0, t - Date.now()));
  const tick = () => {
    const left = Math.ceil((startLocal - Date.now()) / 1000);
    if (left > 0) { count.innerHTML = `<span class="dc-lbl">DUEL STARTS IN</span><span class="dc-num">${left}</span>`; setTimeout(tick, 200); }
    else count.classList.add('hidden');
  };
  tick();

  // SEQUENTIAL: card i (both sides at once) spins, flips, and is held before card i+1 begins —
  // so with multiple packs each reveal gets its own moment instead of a blur of overlapping reels.
  const you = { total: 0 }, opp = { total: 0 }, per = spin + hold;
  for (let i = 0; i < view.qty; i++) {
    const cardStart = startLocal + i * per;
    at(cardStart, () => { armCard('sideYou', i); armCard('sideOpp', i); });
    at(cardStart + spin, () => {
      revealCard('sideYou', i, me.pulls[i]); revealCard('sideOpp', i, them.pulls[i]); playCardSound();
      you.total += me.pulls[i].value; opp.total += them.pulls[i].value;
      const yt = $('sideYou').querySelector('[data-total]'), ot = $('sideOpp').querySelector('[data-total]');
      if (yt) yt.textContent = usdMoney(you.total); if (ot) ot.textContent = usdMoney(opp.total);
    });
  }
  at(startLocal + view.qty * per + 300, () => finishDuel(view, me, them, oppName, iAmHost));
}

function finishDuel(view, me, them, oppName, iAmHost) {
  const iWin = view.winner && Ledger.wallet && view.winner.toLowerCase() === Ledger.wallet.toLowerCase();
  $('sideYou').classList.add(iWin ? 'winner' : 'loser');
  $('sideOpp').classList.add(iWin ? 'loser' : 'winner');
  const res = $('duelResult'); res.classList.remove('hidden');
  const cardCount = (view.sides.host.pulls.length + view.sides.opp.pulls.length);
  res.innerHTML = iWin
    ? `<div class="dr-title win">YOU WIN</div>
       <div class="dr-sub">Your ${usdMoney(me.total)} beat ${oppName}'s ${usdMoney(them.total)}</div>
       <div class="dr-pay">You take all <b>${cardCount} card${cardCount === 1 ? '' : 's'}</b> — worth <b>${usdMoney(view.wonValue)}</b></div>
       <div class="dr-settle" id="drSettle"><span class="live-dot gold"></span>adding your cards to your Portfolio…</div>
       <div class="dr-actions">
         <button class="btn btn-gold" id="drSell" type="button" disabled>Sell back · ${usdMoney([...view.sides.host.pulls, ...view.sides.opp.pulls].reduce((s, c) => s + c.value * sellRate(c.value), 0))}</button>
         <button class="btn btn-ghost" id="drView" type="button" onclick="closeDuel(); goToPortfolio();">View Portfolio →</button>
       </div>`
    : `<div class="dr-title lose">${oppName} WINS</div>
       <div class="dr-sub">${oppName}'s ${usdMoney(them.total)} edged your ${usdMoney(me.total)}</div>
       <div class="dr-pay">Your cards went to the winner. Better luck next duel.</div>
       <button class="btn btn-ghost" type="button" onclick="closeDuel()">Close</button>`;
  playDuelSound(iWin);
  pollSettle(view.id, iWin);
}

/* card-pull sound — the real clip (media/duel-card.mp3), plays on every card flip.
   Uses pooled Audio elements so rapid/overlapping reveals never cut each other off. */
let _cardPool = [], _cardIx = 0;
function playCardSound() {
  if (typeof soundOn !== 'undefined' && !soundOn) return;
  try {
    if (!_cardPool.length) _cardPool = Array.from({ length: 3 }, () => { const a = new Audio('media/duel-card.mp3'); a.preload = 'auto'; a.volume = (typeof SFX_VOL === 'number' ? SFX_VOL : 0.9); return a; });
    const a = _cardPool[_cardIx++ % _cardPool.length];
    a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}

/* win/lose stingers — real clips (media/duel-win.mp3 / duel-lose.mp3), respect the sound toggle */
let _duelWinA = null, _duelLoseA = null;
function playDuelSound(win) {
  if (typeof soundOn !== 'undefined' && !soundOn) return;
  try {
    let a = win ? _duelWinA : _duelLoseA;
    if (!a) { a = new Audio(win ? 'media/duel-win.mp3' : 'media/duel-lose.mp3'); a.preload = 'auto'; a.volume = (typeof SFX_VOL === 'number' ? SFX_VOL : 0.9); if (win) _duelWinA = a; else _duelLoseA = a; }
    a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}

/* go to the Portfolio page via the real nav link (setting location.hash alone won't route) */
function goToPortfolio() { const n = document.getElementById('navInventory'); if (n) n.click(); else location.hash = '#portfolio'; }

/* enable the win-screen "Sell winnings" button once we know the exact cardIds the duel awarded */
function wireSellWinnings(cardIds) {
  const btn = $('drSell'); if (!btn) return;
  if (!cardIds || !cardIds.length) { btn.disabled = true; btn.textContent = 'Winnings in Portfolio'; return; }
  btn.disabled = false;
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Selling…';
    try {
      await Vault.sellBackMany(cardIds, false);      // 90% → Claimable USDG (withdrawable in Portfolio)
      if (window.sellSound) sellSound();
      toast('Winnings sold — USDG is withdrawable in your Portfolio');
      if (Ledger.refreshInventory) Ledger.refreshInventory();
      if (Ledger.wallet) readUsdgBalance(Ledger.wallet);
      btn.textContent = 'Sold ✓';
    } catch (e) { btn.disabled = false; btn.textContent = 'Sell winnings'; toast(txError(e)); }
  };
}

/* confirm the cards were awarded on-chain, then refresh the Portfolio + enable "Sell winnings" */
function pollSettle(id, iWin) {
  if (settlePoll) clearInterval(settlePoll);
  settlePoll = setInterval(async () => {
    let d; try { d = (await API.duelGet(id)).duel; } catch (e) { return; }
    if (d && d.settled) {
      clearInterval(settlePoll); settlePoll = null;
      if (iWin && Ledger.wallet) {
        // the award tx can still be mining / behind the 2.5s inventory cache when 'settled'
        // lands — keep re-fetching until the new cards actually appear (max ~15s)
        const before = Ledger.inventory.length;
        let tries = 0;
        const sync = setInterval(async () => {
          if (Ledger.refreshInventory) await Ledger.refreshInventory();
          if (++tries >= 5 || Ledger.inventory.length > before) clearInterval(sync);
        }, 3000);
        if (Ledger.refreshInventory) Ledger.refreshInventory();
        readUsdgBalance(Ledger.wallet);
      }
      const s = $('drSettle');
      if (s && iWin) s.innerHTML = `<span class="live-dot gold"></span>added to your Portfolio ✓ — sell back or keep`;
      if (iWin) wireSellWinnings(d.awardedCards || []);
    }
  }, 2000);
}

/* ── lightweight confirm dialog (built on demand) ── */
function duelConfirm({ title, body, cta, onYes }) {
  let m = $('duelConfirmModal');
  if (!m) {
    m = document.createElement('div'); m.id = 'duelConfirmModal'; m.className = 'modal';
    m.innerHTML = `<div class="modal-backdrop"></div><div class="modal-card djc-card">
      <div class="djc-title"></div><div class="djc-body"></div>
      <div class="djc-actions"><button class="btn btn-ghost" data-no>Cancel</button><button class="btn btn-gold" data-yes></button></div></div>`;
    document.body.appendChild(m);
  }
  m.querySelector('.djc-title').textContent = title;
  m.querySelector('.djc-body').innerHTML = body;
  const yes = m.querySelector('[data-yes]'), no = m.querySelector('[data-no]'), bd = m.querySelector('.modal-backdrop');
  yes.textContent = cta;
  const close = () => m.classList.add('hidden');
  yes.onclick = () => { close(); onYes(); };
  no.onclick = bd.onclick = close;
  m.classList.remove('hidden');
}

/* ── cross-page notification banner ── */
function duelNotify(msg) {
  let n = $('duelNotif');
  if (!n) { n = document.createElement('div'); n.id = 'duelNotif'; n.className = 'duel-notif'; document.body.appendChild(n); }
  n.innerHTML = `<span class="dn-ic">⚔️</span><span>${msg}</span>`;
  n.classList.add('show');
  try { tone(560, 0, 0.14, 'triangle', 0.09); } catch (e) {}
  clearTimeout(n._t); n._t = setTimeout(() => n.classList.remove('show'), 4200);
}

/* ── docs: pack table from live TIERS — mirrors the front cards (Floor · Top pull · why-this-pack) ── */
function renderDocsTable() {
  const el = $('docsPackTable'); if (!el) return;
  el.innerHTML = `<thead><tr><th>Pack</th><th>Price</th><th>Minimum Win</th><th>Top pull</th><th>Why this pack</th></tr></thead><tbody>` +
    Object.values(TIERS).map(t => {
      const hook = (typeof TIER_HOOK !== 'undefined' && TIER_HOOK[t.key]) || '';
      return `<tr><td class="dpt-name">${t.label}</td><td>$${t.price}</td><td>${t.floor}</td><td>${t.top}</td><td>${hook}</td></tr>`;
    }).join('') + `</tbody>`;
}

/* ── wiring + page routing ── */
(function () {
  const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
  on('createLobbyBtn', openLobbyModal);
  on('lobbyClose', () => $('lobbyModal').classList.add('hidden'));
  on('lobbyBackdrop', () => $('lobbyModal').classList.add('hidden'));
  on('qtyMinus', () => { lobbyQty = Math.max(1, lobbyQty - 1); updateStakeBox(); });
  on('qtyPlus', () => { lobbyQty = Math.min(10, lobbyQty + 1); updateStakeBox(); });
  on('openLobbyBtn', createLobby);
  on('duelX', closeDuel);
  const frontEl = () => document.getElementById('top');
  const PAGES = { '#duels': 'duelsPage', '#docs': 'docsPage', '#portfolio': 'inventoryPage', '#help': 'helpPage' };
  function showView(hash) {
    frontEl().classList.add('hidden');
    Object.values(PAGES).forEach(id => { const el = $(id); if (el) el.classList.add('hidden'); });
    const pid = PAGES[hash];
    stopListPoll();
    if (pid && $(pid)) {
      $(pid).classList.remove('hidden'); window.scrollTo(0, 0);
      if (hash === '#duels') { renderLobbies(); startListPoll(); }
      if (hash === '#docs') renderDocsTable();
      if (hash === '#help' && typeof initSuggest === 'function') initSuggest();
      if (hash === '#portfolio') {
        if (typeof renderInventory === 'function') renderInventory();                 // instant paint from local state
        if (window.Ledger && Ledger.wallet && Ledger.refreshInventory) Ledger.refreshInventory(); // then re-fetch from chain — self-heals any missed cards
      }
    } else { frontEl().classList.remove('hidden'); }
  }
  window.showDuels = () => showView('#duels');
  window.showFront = () => showView('#front');
  document.querySelectorAll('.nav-links a, .brand, .tip-link').forEach(a => {
    a.addEventListener('click', e => {
      const href = a.getAttribute('href') || '';
      if (PAGES[href]) { e.preventDefault(); history.replaceState(null, '', href); showView(href); }
      else if (href.startsWith('#d-')) { // docs sub-section (e.g. Fairness → Provable fairness) → open Docs + scroll
        e.preventDefault(); showView('#docs');
        setTimeout(() => { const el = document.getElementById(href.slice(1)); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 70);
      } else { showView('#front'); } // Packs / brand → back to front, then the anchor scroll runs
    });
  });
  if (PAGES[location.hash]) showView(location.hash);
  // docs sidebar scrollspy
  const dsecs = [...document.querySelectorAll('.docs-sec')], dlinks = [...document.querySelectorAll('.dn-link')];
  if (dsecs.length && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => es.forEach(en => {
      if (en.isIntersecting) { const id = '#' + en.target.id; dlinks.forEach(l => l.classList.toggle('active', l.getAttribute('href') === id)); }
    }), { rootMargin: '-38% 0px -55% 0px' });
    dsecs.forEach(s => io.observe(s));
  }
})();
