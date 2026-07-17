/* ═══════════════════════════════════════════════════════
   LEDGER + WALLET — the economy layer (dual-mode).
   ONLINE  (backend reachable + wallet signed in): balances,
           inventory and odds all live on the server. Every
           method here just calls the API and mirrors the result.
   DEMO    (no backend): the old localStorage behavior, so the
           visual demo still works with no server.
   Loaded after api.js + app.js + duels.js.
   ═══════════════════════════════════════════════════════ */
'use strict';

const Ledger = {
  balance: 2450,
  inventory: [],     // { id, ticker, company, rarity, value, tier, ts }
  wallet: null,
  walletUsdg: null,
  username: null,     // chosen display name (null = show the wallet address)
  walletPacks: null,
  points: 0,
  lastCardId: null,
  _gone: {},          // cardId → expiry ts: cards we just sold/withdrew, filtered out of server reads
                      // until the chain read reflects it (stops a just-sold card from flickering back)

  get online() { return API.online; }, // live = backend reachable; buying is authenticated by the payment itself

  /* ── persistence (demo mode only) ── */
  load() {
    try {
      const s = JSON.parse(localStorage.getItem('packs.ledger') || 'null');
      if (s) { this.balance = s.balance ?? this.balance; this.inventory = s.inventory || []; }
    } catch (e) { /* fresh */ }
  },
  save() { if (this.online) return; try { localStorage.setItem('packs.ledger', JSON.stringify({ balance: this.balance, inventory: this.inventory })); } catch (e) {} },

  /* mirror server state ({ balance, inventory, card? }) into the client */
  syncState(s) {
    if (!s) return;
    if (typeof s.balance === 'number') this.balance = s.balance;   // claimable is a direct chain read → always fresh
    if (Array.isArray(s.inventory)) {
      const now = Date.now();
      for (const id in this._gone) if (this._gone[id] < now) delete this._gone[id];   // expire old tombstones
      this.inventory = s.inventory.filter(c => !this._gone[c.id]);                     // never resurrect a just-sold card
    }
    if (s.card && s.card.id) this.lastCardId = s.card.id;
    this.render();
  },
  _markGone(ids) { const exp = Date.now() + 45000; for (const id of ids) this._gone[id] = exp; },

  render() {
    updateBalanceUI();  // single writer for the header balance — never flashes to 0
    usdg = this.balance;
    const n = this.inventory.length;
    ['invCount', 'invIconBadge'].forEach(id => { const b = $(id); if (b) { b.textContent = n; b.classList.toggle('hidden', !n); } });
    const cash = $('invCashDot'); if (cash) cash.classList.toggle('hidden', !(this.balance > 0)); // withdrawable USDG → cash dot on the bag
    if (typeof renderInventory === 'function') renderInventory();
  },

  /* money — demo mode only; online balances come from the server */
  debit(n) { if (this.online) return; this.balance = Math.max(0, this.balance - n); this.save(); this.render(); },
  credit(n) { if (this.online) return; this.balance = Math.max(0, this.balance + n); this.save(); this.render(); },

  /* a pulled card enters inventory. ONLINE: server already recorded it on /pack/open — noop. */
  addCard(res) {
    if (this.online || !res) return;
    if (res.rarity === 'bell') { this.credit(res.value); return; }
    const card = {
      id: 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      ticker: res.ticker, company: res.company, rarity: res.rarity,
      value: Math.round(res.value * 100) / 100, tier: (typeof ripTier !== 'undefined' ? ripTier : ''), ts: Date.now(),
    };
    this.inventory.unshift(card);
    this.lastCardId = card.id;
    this.save(); this.render();
  },

  /* instant sell-back of the just-pulled card (91%) → Claimable USDG */
  instantSell() { return this._sell(this.lastCardId, true); },

  /* shared sell → calls the contract; card burns → Claimable USDG (on-chain) */
  async _sell(id, instant) {
    if (!this.wallet) { toast('Connect a wallet first'); return; }
    try {
      toast('Confirm the sell-back in your wallet…');
      await Vault.sellBack(id, !!instant);
      if (window.sellSound) sellSound();
      this._optimisticSell([id]);                 // instant: card gone, balance up
      toast('Stock sold — added to your withdrawable balance');
      this._reconcile();
    } catch (e) { toast(txError(e)); }
  },

  /* WITHDRAW Claimable USDG → the contract pays USDG to your wallet (trustless) */
  async cashOut() {
    if (!this.wallet) { toast('Connect a wallet first'); return; }
    if (this.balance <= 0) { toast('No Claimable USDG to withdraw'); return; }
    try {
      toast('Confirm the withdrawal in your wallet…');
      await Vault.withdrawUSDG();
      this.balance = 0; this.render();            // instant: claimable emptied → wallet
      toast('Claimable USDG sent to your wallet ✓');
      this._reconcile(); readUsdgBalance(this.wallet);
    } catch (e) { toast(txError(e)); }
  },

  /* pull latest inventory + claimable from the contract (via backend read).
     NOT gated on API.online — that flag races the wallet auto-reconnect at boot and
     silently skipping here left winners staring at an empty portfolio. Just try. */
  async refreshInventory() {
    if (!this.wallet) return;
    try { this.syncState(await API.inventoryOf(this.wallet)); } catch (e) {}
  },

  /* ── instant UI: the sell/withdraw tx already CONFIRMED, so reflect it locally right away
     (cards gone, claimable up) instead of waiting on the server read. Reconcile re-syncs once
     the backend's 2.5s inventory cache clears — the reader reads card status directly, so no
     index lag, just the cache window. ── */
  _optimisticSell(ids) {
    const set = new Set(ids); let credit = 0;
    for (const c of this.inventory) if (set.has(c.id)) credit += c.value * (typeof sellRate === 'function' ? sellRate(c.value) : 0.9);
    this.inventory = this.inventory.filter(c => !set.has(c.id));
    this.balance = (this.balance || 0) + credit;
    this._markGone(ids);   // tombstone so a lagging server read can't flicker them back
    this.render();
  },
  _optimisticRemove(ids) {   // withdrew as stock → cards gone, claimable unchanged
    const set = new Set(ids);
    this.inventory = this.inventory.filter(c => !set.has(c.id));
    this._markGone(ids);
    this.render();
  },
  _reconcile() { setTimeout(() => this.refreshInventory(), 2800); setTimeout(() => this.refreshInventory(), 6500); },

  /* WITHDRAW a card AS STOCK → contract swaps USDG→stock on v4 and sends it to your wallet */
  async withdraw(id) {
    if (!this.wallet) { toast('Connect a wallet to withdraw to it'); return; }
    const c = this.inventory.find(x => x.id === id);
    const minOut = c ? stockMinOut(c) : 0n;
    if (!minOut || minOut <= 0n) { toast('Can’t price this stock for a safe withdrawal right now — sell it back instead.'); return; }
    try {
      toast('Confirm the stock withdrawal in your wallet…');
      await Vault.withdrawStock(id, minOut);   // slippage-protected (never 0)
      this._optimisticRemove([id]);            // instant: card gone (now stock in wallet)
      toast('Stock sent to your wallet ✓');
      this._reconcile(); readUsdgBalance(this.wallet);
    } catch (e) { toast(txError(e)); }
  },
  async withdrawAll() {
    if (!this.wallet) { toast('Connect a wallet to withdraw to it'); return; }
    // only cards we can price for a safe (non-zero) slippage guard — never swap at minOut=0
    let cards = this.inventory.filter(c => stockMinOut(c) > 0n);
    if (!cards.length) { toast('Can’t price these for a safe withdrawal — sell them back instead.'); return; }
    if (cards.length > 10) { toast('Withdrawing the first 10 (gas cap) — run again for the rest'); cards = cards.slice(0, 10); }
    const ids = cards.map(c => c.id), minOuts = cards.map(c => stockMinOut(c));
    try {
      toast(`Withdrawing ${ids.length} card${ids.length === 1 ? '' : 's'} as stock — one signature…`);
      await Vault.withdrawStockMany(ids, minOuts);          // ONE transaction, per-card slippage
      this._optimisticRemove(ids);                          // instant: cards gone
      toast(`Withdrew ${ids.length} as real stock ✓`);
      this._reconcile(); readUsdgBalance(this.wallet);
    } catch (e) { toast(txError(e)); }
  },

  /* SELL BACK (90%) → Claimable USDG */
  sellback(id) { return this._sell(id, false); },
  async sellAll() {
    if (!this.wallet) { toast('Connect a wallet first'); return; }
    const ids = this.inventory.map(c => c.id); if (!ids.length) return;
    try {
      toast(`Selling all ${ids.length} card${ids.length === 1 ? '' : 's'} — one signature…`);
      await Vault.sellBackMany(ids, false);                 // ONE transaction for the whole inventory
      if (window.sellSound) sellSound();
      this._optimisticSell(ids);                            // instant: all cards gone, balance up
      toast('Sold — added to your withdrawable balance');
      this._reconcile();
    } catch (e) { toast(txError(e)); }
  },

  invValue() { return this.inventory.reduce((s, c) => s + c.value, 0); },
};

/* ── on-chain config (Robinhood Chain 4663) ── */
const CONFIG = {
  treasury: '0x8aC63BBf570E191912a6DBC40c964915Cd23C41d', // treasury EOA (duel stakes land here; must match backend TREASURY_ADDRESS)
  usdg: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',     // Global Dollar (USDG), 6 decimals, verified on RH chain
  usdgDecimals: 6,
  // $PACKS token — luck-boost balance shown in the header. CA is TBD; drop the deployed
  // address in `packs` and the header will read the wallet's real balance automatically.
  packs: null,           // e.g. '0x…' once the $PACKS contract is live
  packsDecimals: 18,
};
const RH_CHAIN = {
  chainId: '0x1237', // 4663
  chainName: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'],
  blockExplorerUrls: ['https://robinhoodchain.blockscout.com'],
};
const shortAddr = a => a.slice(0, 6) + '…' + a.slice(-4);

/* min stock out for a card — expected shares × (1 − slippage), in 18-decimal units.
   Protects the on-chain USDG→stock swap from sandwiching. 7% tolerates RH's thinner pools
   without leaving the ~15% MEV headroom the old 0.85 did. Returns 0n only if it can't be
   computed (no price) — callers MUST treat 0n as "cannot withdraw", never swap with it. */
const WITHDRAW_SLIPPAGE = 0.07;
const WITHDRAW_KEEP = 0.98;   // contract swaps 98% of value into stock (2% withdraw fee) — minOut must match
function stockMinOut(card) {
  const s = STOCKS[card.ticker];
  if (!s || !s.price || !window.ethers) return 0n;
  const minShares = (card.value * WITHDRAW_KEEP / s.price) * (1 - WITHDRAW_SLIPPAGE);
  try { const v = ethers.parseUnits(minShares.toFixed(8), 18); return v > 0n ? v : 0n; } catch (e) { return 0n; }
}

let onRHChain = false;
async function checkChain() {
  try { const eth = getEVM(); onRHChain = !!eth && (await eth.request({ method: 'eth_chainId' })) === RH_CHAIN.chainId; }
  catch (e) { onRHChain = false; }
  updateChainBanner();
  return onRHChain;
}
async function switchToRH() {
  const eth = getEVM(); if (!eth) return;
  try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: RH_CHAIN.chainId }] }); }
  catch (e) { if (e && e.code === 4902) { try { await eth.request({ method: 'wallet_addEthereumChain', params: [RH_CHAIN] }); } catch (e2) {} } }
  await checkChain();
  if (Ledger.wallet) readUsdgBalance(Ledger.wallet);
}
function updateChainBanner() {
  let b = $('chainBanner');
  if (Ledger.wallet && !onRHChain) {
    if (!b) { b = document.createElement('div'); b.id = 'chainBanner'; b.className = 'chain-banner'; document.body.appendChild(b); }
    b.innerHTML = `<span>⚠ Wrong network — please switch to <b>Robinhood Chain</b> to rip.</span><button type="button" onclick="switchToRH()">Switch network</button>`;
    b.classList.remove('hidden');
  } else if (b) { b.classList.add('hidden'); }
}

/* explicit sign-in */
async function signIn() {
  if (!Ledger.wallet) return connectWallet();
  if (!onRHChain) return switchToRH();
  try { toast('Check your wallet — sign the login request…'); Ledger.syncState(await API.login(Ledger.wallet)); toast('Signed in'); }
  catch (e) { toast('Sign-in failed: ' + (e.message || 'rejected')); }
}
/* sign in on demand — required only to CASH OUT (sell / withdraw), never to rip */
async function ensureAuth() {
  if (API.loggedIn()) return true;
  if (!Ledger.wallet) { toast('Connect a wallet first'); return false; }
  try { toast('Sign the request to cash out…'); Ledger.syncState(await API.login(Ledger.wallet)); return API.loggedIn(); }
  catch (e) { toast('Sign-in needed to cash out: ' + (e.message || 'rejected')); return false; }
}

/* ── username: pick a public name (or Skip → use the wallet address). Setting it needs a
   signature (proves wallet ownership); locked for 24h after each change. ── */
function unameSkipKey() { return 'packs.unameSkipped:' + (Ledger.wallet || '').toLowerCase(); }
function maybePromptUsername() {
  if (!Ledger.wallet || Ledger.username) return;                 // already has one
  let skipped = false; try { skipped = localStorage.getItem(unameSkipKey()) === '1'; } catch (e) {}
  if (!skipped) openUsernameModal();                              // first connect, no name → offer it once
}
function openUsernameModal() {
  if (!Ledger.wallet) { toast('Connect a wallet first'); return; }
  let m = document.getElementById('unameModal');
  if (!m) {
    m = document.createElement('div'); m.id = 'unameModal'; m.className = 'uname-overlay hidden';
    m.innerHTML = `<div class="uname-modal" role="dialog" aria-modal="true">
      <div class="uname-head">Choose a username</div>
      <div class="uname-sub">3–15 characters · letters, numbers, underscore. Your public name in duels and on the site.</div>
      <input id="unameInput" class="uname-input" maxlength="15" autocomplete="off" spellcheck="false" placeholder="yourname">
      <div class="uname-msg" id="unameMsg"></div>
      <div class="uname-actions">
        <button class="btn btn-ghost" id="unameSkip" type="button">Skip — use my address</button>
        <button class="btn btn-gold" id="unameSave" type="button">Choose Username</button>
      </div>
      <div class="uname-note">Set it once now; after that it's locked for 24 hours.</div>
    </div>`;
    document.body.appendChild(m);
    m.addEventListener('click', e => { if (e.target === m) closeUsernameModal(); });
    $('unameSkip').onclick = () => { try { localStorage.setItem(unameSkipKey(), '1'); } catch (e) {} closeUsernameModal(); };
    $('unameSave').onclick = saveUsername;
    $('unameInput').addEventListener('keydown', e => { if (e.key === 'Enter') saveUsername(); });
  }
  const inp = $('unameInput'); inp.value = Ledger.username || ''; $('unameMsg').textContent = '';
  m.classList.remove('hidden'); setTimeout(() => inp.focus(), 30);
}
function closeUsernameModal() { const m = document.getElementById('unameModal'); if (m) m.classList.add('hidden'); }
async function saveUsername() {
  const inp = $('unameInput'), msg = $('unameMsg'), save = $('unameSave');
  const name = (inp.value || '').trim();
  msg.className = 'uname-msg';
  if (name.length < 3) { msg.className = 'uname-msg err'; msg.textContent = 'At least 3 characters.'; return; }
  save.disabled = true; msg.textContent = 'Sign to confirm…';
  try {
    if (!(await ensureAuth())) { msg.className = 'uname-msg err'; msg.textContent = 'Sign-in needed to set a username.'; save.disabled = false; return; }
    const r = await API.setUsername(name);
    if (r && r.username) {
      Ledger.username = r.username;
      const b = $('connectBtn'); if (b && Ledger.wallet) b.textContent = r.username;
      try { localStorage.removeItem(unameSkipKey()); } catch (e) {}
      toast('Username set: ' + r.username); closeUsernameModal();
      if (typeof renderInventory === 'function') renderInventory(); Ledger.render();
    } else { msg.className = 'uname-msg err'; msg.textContent = (r && r.error) || 'Could not set username.'; }
  } catch (e) { msg.className = 'uname-msg err'; msg.textContent = 'Failed — try again.'; }
  save.disabled = false;
}
window.openUsernameModal = openUsernameModal;

async function setConnected(addr) {
  Ledger.wallet = addr;
  const btn = $('connectBtn'); if (btn) { btn.textContent = shortAddr(addr); btn.classList.add('connected'); btn.title = addr; }
  // resolve the wallet's username (async, non-blocking) → label the button + maybe prompt for one
  API.getUsername(addr).then(u => {
    Ledger.username = (u && u.username) || null;
    if (Ledger.username && $('connectBtn') && Ledger.wallet === addr) $('connectBtn').textContent = Ledger.username;
    if (typeof renderInventory === 'function') renderInventory();
    maybePromptUsername();
  }).catch(() => {});
  const nav = $('navInventory'); if (nav) nav.classList.remove('hidden');
  const ii = $('invIconBtn'); if (ii) ii.classList.remove('hidden');
  await checkChain();
  readUsdgBalance(addr); // reads via RH-chain RPC — correct even if the wallet is on another network
  readPacksBalance(addr); // $PACKS held → luck-boost chip (no-op until the CA is wired)
  readPoints(addr);       // loyalty points → nav chip
  // load your inventory (public read — no signature needed to view or to rip).
  // Unconditional: gating on API.online raced the boot health check and could skip silently.
  try { Ledger.syncState(await API.inventoryOf(addr)); } catch (e) {}
  if (typeof renderInventory === 'function') renderInventory();
  Ledger.render();
}

/* pay-per-rip: transfer the pack price in USDG to the treasury. Returns the tx hash (or throws). */
async function sendRipPayment(usd, toAddr) {
  const eth = getEVM();
  if (!eth) throw new Error('no wallet');
  if (!Ledger.wallet) throw new Error('connect a wallet first');
  const to = (toAddr || CONFIG.treasury);   // packs pay the treasury; DUEL stakes pay the vault (backs the awarded cards)
  const units = BigInt(Math.round(usd * 10 ** CONFIG.usdgDecimals)).toString(16).padStart(64, '0');
  const data = '0xa9059cbb000000000000000000000000' + to.slice(2).toLowerCase() + units; // transfer(to, amount)
  return eth.request({ method: 'eth_sendTransaction', params: [{ from: Ledger.wallet, to: CONFIG.usdg, data }] });
}
/* single writer for the header balance. Shows real wallet USDG when connected; never flashes to 0
   while a read is pending — it keeps the last known value. */
function updateBalanceUI() {
  const el = $('usdgBalance');
  if (el) {
    if (Ledger.wallet) {
      if (Ledger.walletUsdg != null) { el.textContent = fmt(Ledger.walletUsdg); el.dataset.seeded = '1'; }
      else if (!el.dataset.seeded) el.textContent = '…';  // first load, not read yet
    } else {
      el.textContent = fmt(Ledger.balance);
    }
  }
  const pk = $('packsBalance');
  if (pk) {
    if (Ledger.wallet && Ledger.walletPacks != null) { pk.textContent = fmtPacks(Ledger.walletPacks); pk.dataset.seeded = '1'; }
    else if (Ledger.wallet && !pk.dataset.seeded && CONFIG.packs) pk.textContent = '…'; // read pending
    else pk.textContent = '0';
  }
  const pts = $('ptsBalance');
  if (pts) pts.textContent = Ledger.wallet ? fmtInt(Ledger.points || 0) : '0';
  updateBoostBadge();
}

/* loyalty points — read from the server (persisted per wallet). Called on connect and after each rip. */
async function readPoints(addr) {
  if (!addr || !window.API) return;
  try { const r = await API.points(addr); if (r && typeof r.points === 'number') Ledger.points = r.points; }
  catch (e) { /* keep last known */ }
  updateBalanceUI();
}
/* compact token count for the header: 1,240 → 1.24k, 5,300,000 → 5.3M */
function fmtPacks(n) {
  if (!n) return '0';
  if (n >= 1e6) return +(n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return +(n / 1e3).toFixed(1) + 'k';
  return fmtInt(n);
}

/* the launch-week promo window is authoritative on the server (game.mjs); the client mirrors
   it via API.boostEnd so the badge/EV turn off exactly when the real roll does. */
function boostWindowOpen() { return !(window.API && typeof API.boostEnd === 'number') || Date.now() < API.boostEnd; }

/* $PACKS luck-boost ladder — MUST match backend game.mjs boostFor().
   100k → +5% · 1M → +7.5% · 5M → +10% (max). Server re-checks on every rip; this is display. */
function boostForPacks(packs) {
  if (!packs || !boostWindowOpen()) return 0;
  if (packs >= 5e6) return 0.10;
  if (packs >= 1e6) return 0.075;
  if (packs >= 1e5) return 0.05;
  return 0;
}
/* the connected wallet's current boost (0 when not connected / below the first tier) */
function currentBoost() { return (Ledger.wallet && Ledger.walletPacks != null) ? boostForPacks(Ledger.walletPacks) : 0; }
const boostPctStr = b => (b * 100).toFixed(b * 100 % 1 ? 1 : 0) + '%';

function updateBoostBadge() {
  const bb = $('boostBadge'); if (!bb) return;
  // manual comps (app.js /boost poll sets window._manualBoostNow) light the badge too — same real odds
  const b = Math.max(currentBoost(), (typeof window._manualBoostNow === 'number' ? window._manualBoostNow : 0));
  if (b > 0) { bb.innerHTML = `⚡ Boost Active <b>+${boostPctStr(b)}</b>`; bb.classList.remove('hidden'); }
  else bb.classList.add('hidden');
}

async function readUsdgBalance(addr) {
  let v = null;
  try {
    if (API.online) { const r = await API._req('/usdg/' + addr); if (r && typeof r.usdg === 'number') v = r.usdg; }
    else { const eth = getEVM(); const data = '0x70a08231000000000000000000000000' + addr.slice(2); const r = await eth.request({ method: 'eth_call', params: [{ to: CONFIG.usdg, data }, 'latest'] }); v = parseInt(r, 16) / 10 ** CONFIG.usdgDecimals; }
  } catch (e) { /* transient — keep the last known value, do NOT reset to 0 */ }
  if (v != null && !Number.isNaN(v)) Ledger.walletUsdg = v; // success-only update
  updateBalanceUI();
  if (typeof renderInventory === 'function') renderInventory();
}

/* $PACKS balance for the header luck-boost chip. No-op until CONFIG.packs (the CA) is set —
   until then the chip stays 0. Reads balanceOf(addr) straight off the RH-chain contract. */
async function readPacksBalance(addr) {
  if (!CONFIG.packs) { Ledger.walletPacks = null; updateBalanceUI(); return; }
  let v = null;
  try {
    const data = '0x70a08231000000000000000000000000' + addr.slice(2);
    let r;
    if (API.online) { r = await API._req('/packs/' + addr); if (r && typeof r.packs === 'number') v = r.packs; }
    if (v == null) { const eth = getEVM(); r = await eth.request({ method: 'eth_call', params: [{ to: CONFIG.packs, data }, 'latest'] }); v = parseInt(r, 16) / 10 ** CONFIG.packsDecimals; }
  } catch (e) { /* transient — keep last known value */ }
  if (v != null && !Number.isNaN(v)) Ledger.walletPacks = v; // success-only update
  updateBalanceUI();
}
/* bind wallet events to the CHOSEN provider (once) — never to whatever hijacked window.ethereum */
let _boundProvider = null;
function bindWalletEvents(eth) {
  if (!eth || !eth.on || _boundProvider === eth) return;
  _boundProvider = eth;
  eth.on('chainChanged', async () => { await checkChain(); if (Ledger.wallet) readUsdgBalance(Ledger.wallet); });
  eth.on('accountsChanged', async (accts) => {
    if (!accts || !accts.length) {                       // disconnected in the wallet
      Ledger.wallet = null; Ledger.walletUsdg = null; Ledger.walletPacks = null; Ledger.points = 0; Ledger.inventory = []; Ledger.balance = 0; API.logout();
      const b = $('connectBtn'); if (b) { b.textContent = 'Connect Wallet'; b.classList.remove('connected'); b.title = ''; }
      const nav = $('navInventory'); if (nav) nav.classList.add('hidden');
      const ii = $('invIconBtn'); if (ii) ii.classList.add('hidden');
      updateChainBanner(); updateBalanceUI(); Ledger.render();
      if (typeof renderInventory === 'function') renderInventory();
    } else if (accts[0].toLowerCase() !== (Ledger.wallet || '').toLowerCase()) {
      API.logout(); await setConnected(accts[0]);         // switched account → re-bind (no reload)
    }
  });
}

function isMobile() { return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || ''); }
/* mobile browsers don't inject a wallet — deep-link so the dapp reopens INSIDE a wallet app's
   browser, where window.ethereum is injected and the normal connect flow works. */
function openMobileWalletModal() {
  const host = location.host, full = location.href.replace(/^https?:\/\//, '');
  const enc = encodeURIComponent(location.href);
  const wallets = [
    { name: 'MetaMask', url: `https://metamask.app.link/dapp/${host}${location.pathname}` },
    { name: 'Coinbase Wallet', url: `https://go.cb-w.com/dapp?cb_url=${enc}` },
    { name: 'Trust Wallet', url: `https://link.trustwallet.com/open_url?coin_id=60&url=${enc}` },
    { name: 'Rainbow', url: `https://rnbwapp.com/dapp/${full}` },
  ];
  let m = document.getElementById('walletPicker');
  if (!m) { openWalletPicker([]); m = document.getElementById('walletPicker'); }   // build the shell
  m.querySelector('.wp-sub').textContent = 'Open PACKS inside your wallet app to connect.';
  m.querySelector('.wp-foot').textContent = 'On a phone your wallet lives in its own app — tap one to continue there.';
  const listEl = document.getElementById('wpList'); listEl.innerHTML = '';
  wallets.forEach(w => {
    const a = document.createElement('a');
    a.className = 'wp-item'; a.href = w.url; a.rel = 'noopener noreferrer';
    a.innerHTML = `<span class="wp-ico wp-ico-ph">${w.name.slice(0, 1)}</span><span class="wp-name">Open in ${w.name}</span><span class="wp-tag">↗</span>`;
    listEl.appendChild(a);
  });
  m.classList.remove('hidden');
}
async function connectWallet() {
  const list = walletList();  // non-Phantom EVM wallets only
  if (!list.length) {
    if (isMobile() && !hasInjectedWallet()) return openMobileWalletModal();   // phone, no in-app wallet → deep-link
    toast(hasInjectedWallet()
      ? 'Phantom doesn’t support Robinhood Chain yet — connect with MetaMask, Rabby, or another EVM wallet.'
      : 'No wallet detected. Install MetaMask (or another Robinhood-Chain wallet), then refresh.');
    return;
  }
  if (list.length === 1) return connectWith(list[0]);   // only one → skip the picker
  openWalletPicker(list);                                // several installed → let them choose
}
async function connectWith(w) {
  selectWalletProvider(w.provider, w.id);                // remember this choice (survives reloads)
  const eth = w.provider;
  try {
    const accts = await eth.request({ method: 'eth_requestAccounts' });
    if (!accts || !accts.length) { toast('No account selected'); return; }
    try { localStorage.removeItem('packs.disconnected'); } catch (e) {}
    try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: RH_CHAIN.chainId }] }); }
    catch (e) { if (e && e.code === 4902) { try { await eth.request({ method: 'wallet_addEthereumChain', params: [RH_CHAIN] }); } catch (e2) {} } }
    bindWalletEvents(eth);
    await setConnected(accts[0]);
  } catch (e) { toast(e && e.code === 4001 ? 'Connection rejected' : 'Connect failed: ' + (e && e.message || 'unknown')); }
}
/* wallet chooser — lists every RH-Chain-capable wallet (icons via EIP-6963), MetaMask first */
function openWalletPicker(list) {
  let m = document.getElementById('walletPicker');
  if (!m) {
    m = document.createElement('div'); m.id = 'walletPicker'; m.className = 'wp-overlay hidden';
    m.innerHTML = `<div class="wp-modal" role="dialog" aria-modal="true">
      <div class="wp-head"><b>Connect a wallet</b><button class="wp-x" id="wpX" type="button" aria-label="Close">×</button></div>
      <div class="wp-sub">Pick any wallet that supports Robinhood Chain.</div>
      <div class="wp-list" id="wpList"></div>
      <div class="wp-foot">Phantom isn’t supported — it can’t add Robinhood Chain.</div>
    </div>`;
    document.body.appendChild(m);
    m.addEventListener('click', e => { if (e.target === m) closeWalletPicker(); });
    document.getElementById('wpX').onclick = closeWalletPicker;
  }
  const listEl = document.getElementById('wpList'); listEl.innerHTML = '';
  list.forEach(w => {
    const b = document.createElement('button'); b.className = 'wp-item'; b.type = 'button';
    const ico = w.icon ? `<img class="wp-ico" src="${w.icon}" alt="">` : `<span class="wp-ico wp-ico-ph">${(w.name || '?').slice(0, 1)}</span>`;
    b.innerHTML = `${ico}<span class="wp-name">${w.name || 'Wallet'}</span>${w.name === 'MetaMask' ? '<span class="wp-tag">Popular</span>' : ''}`;
    b.onclick = () => { closeWalletPicker(); connectWith(w); };
    listEl.appendChild(b);
  });
  m.classList.remove('hidden');
}
function closeWalletPicker() { const m = document.getElementById('walletPicker'); if (m) m.classList.add('hidden'); }

/* clear ALL wallet-bound state and reset the UI. Wallet connection is client-side (MetaMask),
   so there's no server session to drop beyond the auth token (API.logout). We also best-effort
   revoke the site's account permission + set a flag so a reload doesn't silently reconnect. */
function disconnectWallet() {
  closeWalletMenu();
  Ledger.wallet = null; Ledger.walletUsdg = null; Ledger.walletPacks = null; Ledger.points = 0;
  Ledger.inventory = []; Ledger.balance = 0;
  API.logout();
  try { localStorage.setItem('packs.disconnected', '1'); } catch (e) {}
  try { localStorage.removeItem('packs.wallet'); } catch (e) {}   // forget the chosen wallet so boot won't silently reconnect
  try { const eth = getEVM(); if (eth) eth.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }).catch(() => {}); } catch (e) {}
  const b = $('connectBtn'); if (b) { b.textContent = 'Connect Wallet'; b.classList.remove('connected'); b.title = ''; }
  const nav = $('navInventory'); if (nav) nav.classList.add('hidden');
  const ii = $('invIconBtn'); if (ii) ii.classList.add('hidden');
  const seed = $('usdgBalance'); if (seed) delete seed.dataset.seeded;
  const pk = $('packsBalance'); if (pk) delete pk.dataset.seeded;
  updateChainBanner(); updateBalanceUI(); Ledger.render();
  if (typeof renderInventory === 'function') renderInventory();
  toast('Wallet disconnected');
}

/* switch wallet: if several are installed, reopen the chooser; otherwise re-prompt the account picker */
async function switchWallet() {
  closeWalletMenu();
  const list = walletList();
  if (!list.length) { toast('No wallet detected'); return; }
  if (list.length > 1) { openWalletPicker(list); return; }   // multiple wallets → pick which one
  const eth = getEVM(); if (!eth) { toast('No wallet detected'); return; }
  try {
    await eth.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] }); // shows the account picker
    const accts = await eth.request({ method: 'eth_requestAccounts' });
    if (!accts || !accts.length) return;
    try { localStorage.removeItem('packs.disconnected'); } catch (e) {}
    API.logout();
    try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: RH_CHAIN.chainId }] }); } catch (e) {}
    await setConnected(accts[0]);
    toast('Wallet switched');
  } catch (e) { if (!e || e.code !== 4001) toast('Could not switch wallet'); }
}

/* dropdown under the wallet chip: address · copy · switch · disconnect */
function toggleWalletMenu() {
  let m = document.getElementById('walletMenu');
  if (m && m.classList.contains('open')) { closeWalletMenu(); return; }
  if (!m) { m = document.createElement('div'); m.id = 'walletMenu'; m.className = 'wallet-menu'; document.body.appendChild(m); }
  m.innerHTML = `
    <div class="wm-head"><span class="wm-dot"></span>Connected</div>
    <button class="wm-addr" id="wmCopy" title="Copy full address">${shortAddr(Ledger.wallet)}<span class="wm-copy">⧉</span></button>
    <button class="wm-item" id="wmSwitch">⇄ Switch wallet</button>
    <button class="wm-item wm-danger" id="wmDisc">⏻ Disconnect</button>`;
  const btn = $('connectBtn'), r = btn.getBoundingClientRect();
  m.style.top = (r.bottom + 8) + 'px';
  m.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  m.classList.add('open');
  $('wmCopy').onclick = () => { try { navigator.clipboard.writeText(Ledger.wallet); toast('Address copied'); } catch (e) {} closeWalletMenu(); };
  $('wmSwitch').onclick = switchWallet;
  $('wmDisc').onclick = disconnectWallet;
  setTimeout(() => document.addEventListener('pointerdown', outsideWalletMenu), 0);
}
function outsideWalletMenu(e) { const m = document.getElementById('walletMenu'); if (m && !m.contains(e.target) && e.target.id !== 'connectBtn') closeWalletMenu(); }
function closeWalletMenu() { const m = document.getElementById('walletMenu'); if (m) m.classList.remove('open'); document.removeEventListener('pointerdown', outsideWalletMenu); }
/* real USDG transfer to the treasury on a pack purchase (only when CONFIG.livePayments) */
async function payTreasury(usd) {
  const eth = getEVM();
  if (!CONFIG.livePayments || !Ledger.wallet || !eth) return true;
  const amount = BigInt(Math.round(usd * 10 ** CONFIG.usdgDecimals)).toString(16).padStart(64, '0');
  const data = '0xa9059cbb000000000000000000000000' + CONFIG.treasury.slice(2) + amount;
  try { await eth.request({ method: 'eth_sendTransaction', params: [{ from: Ledger.wallet, to: CONFIG.usdg, data }] }); return true; }
  catch (e) { toast('Payment cancelled'); return false; }
}

/* manual portfolio re-sync — the "↻ refresh" button; force-fetches every card the wallet
   SHOULD have straight from the chain reads, regardless of any cached page state */
async function refreshPortfolio() {
  if (!Ledger.wallet) { toast('Connect a wallet first'); return; }
  const b = $('invRefreshBtn'); if (b) { b.disabled = true; b.textContent = '↻ syncing…'; }
  await Ledger.refreshInventory();
  readUsdgBalance(Ledger.wallet); readPoints(Ledger.wallet);
  toast(`Portfolio synced — ${Ledger.inventory.length} card${Ledger.inventory.length === 1 ? '' : 's'}`);
  if (typeof renderInventory === 'function') renderInventory();
}

/* ── inventory page render ── */
function renderInventory() {
  const el = $('invGrid'); if (!el) return;
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  set('invBalance', fmt(Ledger.balance));
  set('invTotalVal', usdMoney(Ledger.invValue()));
  set('invSellVal', usdMoney(Ledger.inventory.reduce((s, c) => s + c.value * sellRate(c.value), 0)));   // tiered per card
  set('invCountBig', Ledger.inventory.length);
  const ws = $('invWallet');
  if (ws) {
    const bal = Ledger.walletUsdg != null ? ` · ${Math.round(Ledger.walletUsdg).toLocaleString()} USDG in wallet` : '';
    const mode = Ledger.online ? '<span class="iw-live">● live</span>' : '';
    ws.innerHTML = Ledger.wallet
      ? `<span class="iw-dot on"></span>${Ledger.username || shortAddr(Ledger.wallet)}${bal} ${mode} <button class="link-btn" onclick="openUsernameModal()">${Ledger.username ? 'change name' : 'set username'}</button> <button class="link-btn" id="invRefreshBtn" onclick="refreshPortfolio()" title="Re-fetch your cards from the chain">↻ refresh</button>`
      : `<span class="iw-dot"></span><button class="link-btn" onclick="connectWallet()">connect a wallet</button> to withdraw`;
  }
  const bar = $('invBulkBar'); if (bar) bar.classList.toggle('hidden', !Ledger.inventory.length);

  if (!Ledger.inventory.length) {
    el.innerHTML = `<div class="inv-empty">
      <div class="le-icon">🎴</div>
      <div class="le-title">Your portfolio is empty</div>
      <div class="le-sub">Rip a pack — every card you pull lands here. Then withdraw it as real stock (98%), or sell it back (90–95% by value) to keep ripping.</div>
      <button class="btn btn-gold" type="button" onclick="showFront && showFront(); location.hash='#packs';">Rip a pack</button>
    </div>`;
    return;
  }
  el.innerHTML = Ledger.inventory.map(c => `
    <div class="inv-card" style="--rc:${RARITY_COLOR[c.rarity] || '#888'}">
      <div class="ic-rarity">${RARITY_LABEL[c.rarity] || c.rarity}</div>
      <div class="ic-logo">${logoHTML(c.ticker, 'ic-img')}</div>
      <div class="ic-tk">${c.ticker}</div>
      <div class="ic-co">${c.company || ''}</div>
      <div class="ic-val">${usdMoney(c.value)}</div>
      <div class="ic-shares">${STOCKS[c.ticker] ? (c.value / STOCKS[c.ticker].price).toFixed(4) + ' sh' : ''}</div>
      <div class="ic-actions">
        <button class="btn btn-ghost btn-sm" type="button" onclick="Ledger.sellback('${c.id}')">Sell back · ${usdMoney(c.value * sellRate(c.value))}</button>
        <button class="btn btn-primary btn-sm" type="button" onclick="Ledger.withdraw('${c.id}')">Withdraw</button>
      </div>
    </div>`).join('');
}

/* boot */
(async function () {
  await API.health(); // detect backend; sets API.online
  for (let i = 0; i < 4 && !API.online; i++) { await new Promise(r => setTimeout(r, 700)); await API.health(); } // retry if server was mid-restart
  if (API.online) { Ledger.balance = 0; }  // live: real balance from the server after sign-in
  else { Ledger.load(); }                   // only if the backend is truly down
  Ledger.render();
  const cb = $('connectBtn'); if (cb) cb.onclick = () => { if (Ledger.wallet) toggleWalletMenu(); else connectWallet(); };
  // keep the wallet USDG fresh without any user action
  setInterval(() => { if (Ledger.wallet) readUsdgBalance(Ledger.wallet); }, 20000);
  // give EIP-6963 wallets a beat to announce, then silently reconnect ONLY the wallet the user chose
  // before (never a default, never Phantom). No prior choice → they click Connect and pick one.
  if (localStorage.getItem('packs.disconnected') !== '1') {
    await new Promise(r => setTimeout(r, 250));
    const w = restoreWalletSelection();
    const eth = getEVM();
    if (w && eth) {
      bindWalletEvents(eth);
      try { const a = await eth.request({ method: 'eth_accounts' }); if (a && a.length) await setConnected(a[0]); } catch (e) {}
    }
  }
  const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
  on('invSellAll', () => Ledger.sellAll());
  on('invWithdrawAll', () => Ledger.withdrawAll());
  on('invCashOut', () => Ledger.cashOut());
})();

window.Ledger = Ledger;
