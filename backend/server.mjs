/* PACKS API — the server-authoritative backend.
   Balances and inventory live here, not in the browser. Every money action is
   gated by a wallet-signed session. Run: node backend/server.mjs  (port 8787)
   Frontend (served on :8080) calls this via fetch with a Bearer token. */
import './env.mjs';   // MUST be first — loads .env before chain.mjs reads process.env
import http from 'node:http';
import fs from 'node:fs';
import npath from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DB } from './db.mjs';
import { TIERS, evOf, boostFor, manualBoost, boostEndMs, boostActive } from './game.mjs';
import { issueNonce, loginMessage, verifyLogin, verifyToken } from './auth.mjs';
import { Chain } from './chain.mjs';
import { VaultRead } from './vaultread.mjs';
import { startKeeper } from './keeper.mjs';
import { Duels, startDuelSettler } from './duels.mjs';
import { Share } from './share.mjs';
import { Notify } from './notify.mjs';
import { validateUsername } from './username.mjs';

const PORT = process.env.PORT || 8787;
const ORIGIN = process.env.CORS_ORIGIN || '*';
const DUELS_ENABLED = process.env.DUELS_ENABLED === '1'; // duels are locked ("Unlocking Soon") unless explicitly flipped on

/* ── static frontend (so ONE process serves the whole app in production) ── */
const HERE = npath.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = npath.resolve(process.env.FRONTEND_DIR || npath.join(HERE, '..', 'frontend'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.map': 'application/json' };
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
  const full = npath.normalize(npath.join(FRONTEND_DIR, rel));
  if (full !== FRONTEND_DIR && !full.startsWith(FRONTEND_DIR + npath.sep)) { res.writeHead(403); return res.end(); } // no path traversal
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) {
      if (!npath.extname(rel)) return fs.readFile(npath.join(FRONTEND_DIR, 'index.html'), (e2, d2) => { if (e2) { res.writeHead(404); return res.end('not found'); } res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(d2); });
      res.writeHead(404); return res.end('not found');
    }
    const ext = npath.extname(full).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    // code (html/js/css) must always revalidate so a deploy/fix shows immediately; media can cache hard
    const code = ext === '.html' || ext === '.js' || ext === '.mjs' || ext === '.css';
    const cache = code ? 'no-cache' : 'public, max-age=86400';
    const range = req.headers.range;
    // HTTP Range — REQUIRED for reliable <video> streaming; also streams (no whole-file-in-RAM per request)
    if (range && /^bytes=\d*-\d*$/.test(range)) {
      const [s, e] = range.replace('bytes=', '').split('-');
      const start = s ? parseInt(s, 10) : 0;
      const end = e ? parseInt(e, 10) : st.size - 1;
      if (start >= st.size || end >= st.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': cache });
      return fs.createReadStream(full, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': cache });
    fs.createReadStream(full).pipe(res);
  });
}

let jackpot = 100; // Bell base shown in /health; the real pool is read on-chain via /bell

/* single-flight TTL cache: collapses concurrent identical reads into ONE RPC call and
   serves the result for `ttl` ms. Critical under load — 100 users polling the same bell
   pot / config becomes 1 RPC hit, not 100. */
/* ── per-IP rate limiting (in-memory sliding window). Cloudflare handles edge DDoS; this
   protects the expensive money/RPC/share routes from spam even so. ── */
const _rl = new Map();
/* abuse/pressure counters — the monitor polls /metrics and fires a Discord alert on spikes */
const METRICS = { limited: 0 };
function clientIp(req) { return req.headers['cf-connecting-ip'] || ((req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || (req.socket && req.socket.remoteAddress) || 'unknown'; }
function rateOk(ip, bucket, max, windowMs) {
  const key = ip + '|' + bucket, now = Date.now();
  let arr = _rl.get(key); if (!arr) { arr = []; _rl.set(key, arr); }
  while (arr.length && arr[0] <= now - windowMs) arr.shift();
  if (arr.length >= max) return false;
  arr.push(now); return true;
}
setInterval(() => { const now = Date.now(); for (const [k, arr] of _rl) { while (arr.length && arr[0] <= now - 60000) arr.shift(); if (!arr.length) _rl.delete(k); } }, 60000);

/* ── suggestion-box captcha: server-issued single-use arithmetic challenge (in-memory, 5-min TTL) ── */
const _captcha = new Map(); // id -> { answer, exp }
setInterval(() => { const now = Date.now(); for (const [k, v] of _captcha) if (v.exp <= now) _captcha.delete(k); }, 60000);
function newCaptcha() {
  const a = 1 + Math.floor(Math.random() * 9), b = 1 + Math.floor(Math.random() * 9);
  const id = crypto.randomUUID();
  _captcha.set(id, { answer: a + b, exp: Date.now() + 5 * 60000 });
  return { id, q: `${a} + ${b}` };
}

const _cache = new Map(), _inflight = new Map();
async function cached(key, ttl, fn) {
  const hit = _cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  if (_inflight.has(key)) return _inflight.get(key);
  const p = (async () => { try { const v = await fn(); _cache.set(key, { v, t: Date.now() }); return v; } finally { _inflight.delete(key); } })();
  _inflight.set(key, p);
  return p;
}


function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    // dynamic API data (lobbies, balances, health…) must NEVER be edge/browser cached, or a stale
    // empty /duel/list gets served to everyone. Static assets keep their own cache headers in serveStatic.
    'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
/* cap the request body (share PNGs are ~1.3MB, so 2MB is the ceiling). An unbounded body lets a
   single multi-GB POST OOM the process — destroy the socket the moment it's exceeded. */
const MAX_BODY = 2_000_000;
const readBody = req => new Promise(resolve => {
  let d = '', len = 0, done = false;
  const finish = v => { if (!done) { done = true; resolve(v); } };
  req.on('data', c => { if (done) return; len += c.length; if (len > MAX_BODY) { req.destroy(); return finish({}); } d += c; });
  req.on('end', () => { try { finish(d ? JSON.parse(d) : {}); } catch { finish({}); } });
  req.on('error', () => finish({}));
});
const auth = req => verifyToken((req.headers.authorization || '').replace(/^Bearer /, ''));
const state = addr => ({ address: addr, balance: DB.balance(addr), inventory: DB.inventory(addr), invValue: DB.inventory(addr).reduce((s, c) => s + c.value, 0) });

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  try {
    // ── rate limits: generous general cap + tight caps on the expensive/abuse-prone routes ──
    const ip = clientIp(req);
    if (!rateOk(ip, 'all', 240, 10000)) return send(res, 429, { error: 'slow down' });
    if (path === '/share' && !rateOk(ip, 'share', 8, 60000)) { METRICS.limited++; return send(res, 429, { error: 'too many shares — slow down' }); }
    if ((path === '/duel/create' || path === '/duel/join') && !rateOk(ip, 'duelpay', 15, 60000)) { METRICS.limited++; return send(res, 429, { error: 'too many duel attempts — slow down' }); }
    // inventory reads are the expensive RPC path — cache misses on NEW addresses cost a chain scan,
    // so cap address-enumeration spam hard (legit users only ever look up their own wallet)
    if (path.startsWith('/inventory/') && !rateOk(ip, 'inv', 12, 10000)) { METRICS.limited++; return send(res, 429, { error: 'slow down' }); }
    // ── public ──
    if (path === '/health') return send(res, 200, { ok: true, live: Chain.ready(), jackpot, faucet: process.env.DEV_FAUCET === '1', boostEnd: boostEndMs(), boostActive: boostActive(), duels: DUELS_ENABLED });
    // site-wide hero stats (real, sqlite-persisted, bumped by the keeper once per filled rip)
    if (path === '/stats') return send(res, 200, DB.stats());
    // ops counters for the monitor (rate-limit hits + stale-inventory fallbacks = RPC pressure)
    if (path === '/metrics') return send(res, 200, { limited: METRICS.limited, staleInv: VaultRead.staleServes ? VaultRead.staleServes() : 0 });
    // per-wallet manual luck-boost status (set via `node boost.mjs 0x… [minutes]`) — the page polls this
    if (path.startsWith('/boost/')) {
      const addr = path.slice('/boost/'.length);
      if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return send(res, 400, { error: 'bad address' });
      return send(res, 200, manualBoost(addr));
    }
    // site-wide announcement banner — set/clear via `node announce.mjs "msg" [minutes]` (writes announce.json; no restart needed)
    if (path === '/announce') {
      const a = await cached('announce', 2000, async () => {
        try { return JSON.parse(fs.readFileSync(npath.join(HERE, 'announce.json'), 'utf8')); } catch (e) { return {}; }
      });
      const expired = a.ts && a.ttlMs && (Date.now() > a.ts + a.ttlMs);   // auto-expire — no manual --clear needed
      return send(res, 200, { msg: expired ? '' : (a.msg || '').toString().slice(0, 200), ts: a.ts || 0 });
    }
    // ── usernames: public read; authed set (unique, 3-15 chars, blacklist, 24h change lock) ──
    if (path.startsWith('/username/')) {
      const a = path.slice('/username/'.length);
      if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return send(res, 400, { error: 'bad address' });
      return send(res, 200, { addr: a.toLowerCase(), username: DB.username(a) });
    }
    if (path === '/username' && req.method === 'POST') {
      if (!rateOk(ip, 'username', 10, 60000)) return send(res, 429, { error: 'slow down' });
      const addr = auth(req);
      if (typeof addr !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(addr)) return send(res, 401, { error: 'sign in to set a username' });
      const v = validateUsername((await readBody(req)).username);
      if (!v.ok) return send(res, 400, { error: v.reason });
      const owner = DB.usernameOwner(v.name);
      if (owner && owner.toLowerCase() !== addr.toLowerCase()) return send(res, 409, { error: 'That username is taken.' });
      // first set is free; changing to a DIFFERENT name is locked for 24h after the last set
      const setAt = DB.usernameSetAt(addr), DAY = 86400000, current = (DB.username(addr) || '').toLowerCase();
      if (setAt && current !== v.name.toLowerCase() && Date.now() - setAt < DAY) {
        const hrs = Math.max(1, Math.ceil((DAY - (Date.now() - setAt)) / 3600000));
        return send(res, 429, { error: `You can change your username again in ~${hrs}h.` });
      }
      try { return send(res, 200, { username: DB.setUsername(addr, v.name) }); }
      catch (e) { return send(res, 409, { error: 'That username is taken.' }); }  // unique-index race
    }
    // ── suggestion box: captcha challenge + submit (400-char cap, 1/hour per IP) ──
    if (path === '/suggest/challenge') return send(res, 200, newCaptcha());
    if (path === '/suggest' && req.method === 'POST') {
      if (!rateOk(ip, 'suggest', 5, 60000)) return send(res, 429, { error: 'Slow down a moment.' }); // burst guard
      const body = await readBody(req);
      const message = (body.message || '').toString().trim();
      const capId = (body.captchaId || '').toString();
      const capAns = (body.captchaAnswer == null ? '' : body.captchaAnswer).toString().trim();
      const c = _captcha.get(capId);
      if (!c || c.exp <= Date.now()) return send(res, 400, { error: 'Captcha expired — refresh and retry.' });
      _captcha.delete(capId); // single-use, pass or fail
      if (parseInt(capAns, 10) !== c.answer) return send(res, 400, { error: 'Wrong answer on the quick check.' });
      if (message.length < 4) return send(res, 400, { error: 'Say a little more first.' });
      if (message.length > 400) return send(res, 400, { error: 'Keep it under 400 characters.' });
      // hidden 1-hour cooldown per IP
      const HOUR = 3600000, last = DB.lastSuggestionAt(ip);
      if (last && Date.now() - last < HOUR) {
        const mins = Math.max(1, Math.ceil((HOUR - (Date.now() - last)) / 60000));
        return send(res, 429, { error: `Thanks! You can send another in about ${mins} min.` });
      }
      let wallet = null; try { const t = auth(req); if (typeof t === 'string' && /^0x[0-9a-fA-F]{40}$/.test(t)) wallet = t; } catch (e) {}
      DB.addSuggestion({ ip, wallet, message });
      try { Notify.suggestion({ message, wallet, ip }); } catch (e) {}
      return send(res, 200, { ok: true });
    }
    if (path.startsWith('/usdg/')) {
      const addr = path.slice('/usdg/'.length);
      try { return send(res, 200, { addr, usdg: await cached('usdg:' + addr.toLowerCase(), 3000, () => Chain.usdgBalanceOf(addr)) }); }
      catch (e) { return send(res, 200, { addr, usdg: null, error: e.message }); }
    }
    if (path.startsWith('/packs/')) {
      const addr = path.slice('/packs/'.length);
      try { return send(res, 200, { addr, packs: await cached('packs:' + addr.toLowerCase(), 5000, () => Chain.packsBalanceOf(addr)) }); }
      catch (e) { return send(res, 200, { addr, packs: null, error: e.message }); }
    }
    if (path.startsWith('/points/')) {
      const addr = path.slice('/points/'.length);
      if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return send(res, 400, { error: 'bad address' });
      try { return send(res, 200, { addr: addr.toLowerCase(), points: DB.points(addr) }); }
      catch (e) { return send(res, 200, { addr: addr.toLowerCase(), points: 0 }); }
    }
    if (path === '/config') {
      let bellVal = 100; try { bellVal = await cached('bell', 4000, () => VaultRead.bell().then(b => b.bell)); } catch (e) {} // real Bell for accurate EV
      // optional ?addr= → resolve this wallet's live $PACKS boost so EV reflects it
      const qa = url.searchParams.get('addr');
      let boost = 0;
      if (qa && /^0x[0-9a-fA-F]{40}$/.test(qa)) { try { boost = Math.max(boostFor(await Chain.packsBalanceOf(qa)), manualBoost(qa).boost); } catch (e) {} }
      return send(res, 200, {
        treasury: Chain.cfg.treasury, usdg: Chain.cfg.usdg, usdgDecimals: Chain.cfg.usdgDecimals,
        chainId: '0x1237', jackpot: bellVal, boost, boostEnd: boostEndMs(), boostActive: boostActive(),
        tiers: Object.fromEntries(Object.entries(TIERS).map(([k, t]) => [k, {
          price: t.price, ev: +evOf(k, bellVal).toFixed(3), evBoost: +evOf(k, bellVal, boost).toFixed(3),
        }])),
      });
    }

    // ── on-chain reads (from the PacksVault contract via Alchemy) ──
    if (path.startsWith('/inventory/')) {
      const a = path.slice('/inventory/'.length);
      if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return send(res, 400, { error: 'bad address' });
      try { return send(res, 200, await cached('inv:' + a.toLowerCase(), 2500, () => VaultRead.inventory(a))); }
      catch (e) { return send(res, 200, { address: a.toLowerCase(), balance: 0, inventory: [], invValue: 0, error: e.message }); }
    }
    if (path.startsWith('/pull/')) {
      try { return send(res, 200, await VaultRead.pull(path.slice('/pull/'.length))); }
      catch (e) { return send(res, 200, { filled: false, error: e.message }); }
    }
    if (path === '/bell') {
      try { return send(res, 200, await cached('bellFull', 4000, () => VaultRead.bell())); }
      catch (e) { return send(res, 200, { bell: 100, base: 100, error: e.message }); }
    }
    if (path === '/vault/stats') {
      try { return send(res, 200, await cached('stats', 5000, () => VaultRead.stats())); }
      catch (e) { return send(res, 200, { error: e.message }); }
    }
    if (path.startsWith('/claimable/')) {
      const a = path.slice('/claimable/'.length);
      try { return send(res, 200, { addr: a, claimable: await VaultRead.claimable(a) }); }
      catch (e) { return send(res, 200, { claimable: 0 }); }
    }

    // NOTE: legacy /pack/open REMOVED. Live rips go through the PacksVault contract
    // (Vault.openPack → keeper fulfillPull). The old server-custodial route minted DB cards
    // from a verified payment and was the replay-race vector — gone.

    // ── share-your-pull → X (Twitter Card unfurl) ──
    if (path === '/share' && req.method === 'POST') {
      try { const { id } = Share.create(await readBody(req)); return send(res, 200, { id, url: `${Share.base(req)}/s/${id}`, public: Share.isPublic(req) }); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (path.startsWith('/s/')) {
      const html = Share.page(path.slice(3), Share.base(req));
      if (!html) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': ORIGIN, 'Cache-Control': 'public, max-age=3600' });
      return res.end(html);
    }
    if (path.startsWith('/og/') && path.endsWith('.png')) {
      const png = Share.img(path.slice(4, -4));
      if (!png) { res.writeHead(404); return res.end(); }
      // nosniff so the browser can't be tricked into interpreting the bytes as anything but a PNG
      res.writeHead(200, { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Content-Length': png.length, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': ORIGIN });
      return res.end(png);
    }

    // ── duels (real-player, treasury-custodial; payment-authenticated like packs) ──
    if (path === '/duel/list') return send(res, 200, { lobbies: Duels.list() });
    if (path === '/duel/create' && req.method === 'POST') {
      if (!DUELS_ENABLED) return send(res, 403, { error: 'Duels are unlocking soon' }); // hard server gate — before any payment verification
      try { return send(res, 200, { lobby: await Duels.create(await readBody(req)) }); }
      catch (e) { return send(res, e.retry ? 202 : 400, { error: e.message, retry: !!e.retry }); }
    }
    if (path === '/duel/join' && req.method === 'POST') {
      if (!DUELS_ENABLED) return send(res, 403, { error: 'Duels are unlocking soon' });
      try { return send(res, 200, { duel: await Duels.join(await readBody(req)) }); }
      catch (e) { return send(res, e.retry ? 202 : 400, { error: e.message, retry: !!e.retry }); }
    }
    if (path === '/duel/cancel' && req.method === 'POST') {
      // caller comes from the SIGNED session, not a spoofable body.from — only the host can cancel
      const caller = auth(req);
      if (typeof caller !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(caller)) return send(res, 401, { error: 'sign in to cancel your lobby' });
      const body = await readBody(req);
      try { return send(res, 200, await Duels.cancel({ id: body.id, from: caller })); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (path.startsWith('/duel/')) {
      const id = path.slice('/duel/'.length);
      try { await Duels.maybeSettle(id); } catch (e) {}
      const v = Duels.get(id);
      return v ? send(res, 200, { duel: v }) : send(res, 404, { error: 'duel not found' });
    }

    // ── auth ──
    if (path === '/auth/nonce' && req.method === 'POST') {
      const { address } = await readBody(req);
      if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) return send(res, 400, { error: 'valid wallet address required' });
      const nonce = issueNonce(address);
      return send(res, 200, { nonce, message: loginMessage(address, nonce) });
    }
    if (path === '/auth/verify' && req.method === 'POST') {
      const { address, signature } = await readBody(req);
      try { const token = verifyLogin(address, signature); return send(res, 200, { token, ...state(address.toLowerCase()) }); }
      catch (e) { return send(res, 401, { error: e.message }); }
    }

    // static frontend for any other GET (single-origin production). Served BEFORE the auth
    // wall so pages/assets load without a wallet; /me is the only authed GET, so let it pass.
    if (req.method === 'GET' && path !== '/me') return serveStatic(req, res, path);

    // ── authed ──
    const addr = auth(req);
    if (!addr) return send(res, 401, { error: 'sign in with your wallet first' });

    if (path === '/me') return send(res, 200, state(addr));

    // dev-only: seed balance for local testing (never enable in production)
    if (path === '/dev/faucet' && req.method === 'POST' && process.env.DEV_FAUCET === '1') {
      const { amount } = await readBody(req);
      DB.credit(addr, Math.min(amount || 1000, 100000), 'deposit', { faucet: true });
      return send(res, 200, state(addr));
    }

    // NOTE: legacy server-custodial money routes REMOVED — /card/sell, /balance/cashout,
    // and /card/withdraw. Sell-back (→ claimable), withdraw-USDG, and withdraw-as-stock all
    // run on the PacksVault contract now (Vault.sellBack / withdrawUSDG / withdrawStock).
    // Those routes credited/paid from a DB balance and were an abuse surface (double-sell,
    // treasury-sweep, replay). The contract is the single source of truth.

    return send(res, 404, { error: 'not found' });
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`PACKS API → http://127.0.0.1:${PORT}  (live settlement: ${Chain.ready()})`);
  startKeeper();      // draw service runs with the server — no separate process to remember
  startDuelSettler(); // pays duel winners even if both clients close their tabs
});

/* Deposit watcher — credit a user when their USDG lands in the treasury.
   Opt-in (WATCH_DEPOSITS=1) so test runs stay on the faucet and never touch real money. */
if (process.env.WATCH_DEPOSITS === '1') {
  let last = null;
  const tick = async () => {
    try {
      const latest = await Chain.latestBlock();
      if (last === null) last = latest - 20;           // start ~recent on first run
      if (latest > last) { const n = await Chain.scanDeposits(last + 1, latest); if (n) console.log(`credited ${n} deposit(s) up to block ${latest}`); last = latest; }
    } catch (e) { console.error('deposit scan:', e.message); }
  };
  setInterval(tick, 15000); tick();
  console.log('deposit watcher ON (USDG → treasury auto-credits balances)');
}
