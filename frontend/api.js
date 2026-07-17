/* ═══════════════════════════════════════════════════════
   API CLIENT — talks to the server-authoritative backend.
   When the backend is reachable and the wallet is signed in,
   the whole economy runs on the server (balances/inventory/odds).
   If it's not reachable, the app falls back to local demo mode.
   Loaded before ledger.js.
   ═══════════════════════════════════════════════════════ */
'use strict';

const API = {
  // dev → local backend on :8787; prod → same origin (the backend serves the static app too).
  // Override with localStorage['packs.apiBase'] if you split them behind a proxy.
  base: localStorage.getItem('packs.apiBase') || location.origin,
  token: localStorage.getItem('packs.token') || null,
  online: false,

  async _req(path, { method = 'GET', body, auth = false } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (auth && this.token) headers['Authorization'] = 'Bearer ' + this.token;
    const r = await fetch(this.base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) data.error = data.error || ('HTTP ' + r.status);
    return data;
  },

  faucetEnabled: false,
  duelsEnabled: false,   // server-authoritative: duels stay locked ("Unlocking Soon") until the backend flips DUELS_ENABLED
  boostEnd: undefined,   // ms cutoff for the launch-week luck boost (null = no window / always on)
  async health() {
    try { const h = await this._req('/health'); this.online = !!h.ok; this.faucetEnabled = !!h.faucet; this.duelsEnabled = !!h.duels; this.boostEnd = (typeof h.boostEnd === 'number') ? h.boostEnd : null; return h; }
    catch { this.online = false; return null; }
  },
  config() { return this._req('/config'); },

  /* Sign-In-With-Ethereum: nonce → wallet signs → token.
     Single-flight: concurrent calls share one promise so two triggers can't clobber the nonce. */
  _loginPromise: null,
  login(address) {
    if (this._loginPromise) return this._loginPromise;
    this._loginPromise = (async () => {
      const { message, error } = await this._req('/auth/nonce', { method: 'POST', body: { address } });
      if (error) throw new Error(error);
      const signature = await (window.getEVM ? getEVM() : window.ethereum).request({ method: 'personal_sign', params: [message, address] });
      const res = await this._req('/auth/verify', { method: 'POST', body: { address, signature } });
      if (res.error) throw new Error(res.error);
      this.token = res.token; localStorage.setItem('packs.token', res.token);
      return res; // { token, balance, inventory, ... }
    })();
    this._loginPromise.finally(() => { this._loginPromise = null; });
    return this._loginPromise;
  },
  logout() { this.token = null; localStorage.removeItem('packs.token'); },
  loggedIn() { return !!this.token; },

  me() { return this._req('/me', { auth: true }); },
  // (window.API exposed at bottom of file)
  // NOTE: legacy custodial methods (open/sell/withdraw/cashout) removed — the live economy
  // runs on the PacksVault contract via contract.js (Vault.*), not these server routes.
  inventoryOf(addr) { return this._req('/inventory/' + addr); },

  /* ── duels (real-player, payment-authenticated) ── */
  duelList() { return this._req('/duel/list'); },
  duelCreate(tier, qty, txHash) { return this._req('/duel/create', { method: 'POST', body: { tier, qty, txHash, from: (window.Ledger && Ledger.wallet) || null } }); },
  duelJoin(id, txHash) { return this._req('/duel/join', { method: 'POST', body: { id, txHash, from: (window.Ledger && Ledger.wallet) || null } }); },
  duelCancel(id) { return this._req('/duel/cancel', { method: 'POST', body: { id }, auth: true }); },   // caller = signed session, not a spoofable from
  duelGet(id) { return this._req('/duel/' + id); },

  /* share a pull → returns a public URL that unfurls into a Twitter Card */
  share(payload) { return this._req('/share', { method: 'POST', body: payload }); },

  /* loyalty points for a wallet */
  points(addr) { return this._req('/points/' + addr); },

  /* suggestion box (Help page): captcha challenge + submit */
  suggestChallenge() { return this._req('/suggest/challenge'); },
  suggest(payload) { return this._req('/suggest', { method: 'POST', body: payload, auth: true }); },

  /* usernames: public read; set requires a signed session (proves wallet ownership) */
  getUsername(addr) { return this._req('/username/' + addr); },
  setUsername(name) { return this._req('/username', { method: 'POST', body: { username: name }, auth: true }); },
};

window.API = API;
