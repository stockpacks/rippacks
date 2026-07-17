/* ═══════════════════════════════════════════════════════
   SHARE YOUR PULL → X (Twitter Card unfurl).
   The client renders the pull to a PNG and POSTs it here. We host the image and a
   tiny OG/Twitter-Card page so that when the share link is dropped in a tweet, X's
   crawler fetches the meta tags and unfurls a rich "summary_large_image" card —
   the user just clicks Post.

   ⚠ X's crawler (Twitterbot) must be able to REACH this server. Set SHARE_BASE_URL
   to a PUBLIC url (deployed domain or a tunnel like cloudflared/ngrok). On localhost
   the tweet still posts, but the image card won't unfurl (host isn't public).
   ═══════════════════════════════════════════════════════ */
import { STOCKS } from './game.mjs';
const store = new Map();                 // id -> { png:Buffer, title, desc, ts }
const MAX = 200;                         // cap in-RAM shares (≈ MAX × 0.95MB worst case)
const TTL_MS = 6 * 60 * 60 * 1000;       // 6h
const RARITIES = ['penny', 'dividend', 'bluechip', 'whale', 'charter', 'bell'];
let seq = 1;

function evict() {
  const now = Date.now();
  for (const [id, r] of store) if (now - r.ts > TTL_MS) store.delete(id);
  while (store.size > MAX) store.delete(store.keys().next().value);
}
const esc = s => String(s == null ? '' : s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const isLocalHost = h => !h || /^(localhost|127\.|0\.0\.0\.0|192\.168\.|10\.|\[::1\])/i.test(h);

export const Share = {
  /* public base url X will crawl. SHARE_BASE_URL wins; else derive from the request host. */
  base(req) {
    if (process.env.SHARE_BASE_URL) return process.env.SHARE_BASE_URL.replace(/\/+$/, '');
    const host = (req && req.headers && req.headers.host) || 'localhost:8787';
    const proto = (req && req.headers['x-forwarded-proto']) || (isLocalHost(host) ? 'http' : 'https');
    return `${proto}://${host}`;
  },
  /* true when the share link is reachable by X's crawler (so the card can unfurl) */
  isPublic(req) {
    if (process.env.SHARE_BASE_URL) return true;
    const host = (req && req.headers && req.headers.host) || '';
    return !isLocalHost(host);
  },

  create({ pngDataUrl, ticker, rarity, value }) {
    if (typeof pngDataUrl !== 'string' || !pngDataUrl.startsWith('data:image/png;base64,')) throw new Error('png required');
    const b64 = pngDataUrl.slice('data:image/png;base64,'.length);
    if (b64.length > 1_300_000) throw new Error('image too large');     // ≈ 950 KB cap (real cards are ~300–500 KB)
    const png = Buffer.from(b64, 'base64');
    if (png.length < 100) throw new Error('bad image');
    // verify the real PNG signature — don't host arbitrary bytes under our domain
    if (!(png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47 && png[4] === 0x0d && png[5] === 0x0a && png[6] === 0x1a && png[7] === 0x0a)) throw new Error('not a valid PNG');
    // validate + derive ALL text server-side — never trust client strings (anti brand-abuse)
    if (!RARITIES.includes(String(rarity))) throw new Error('bad rarity');
    const isBell = rarity === 'bell';
    const tk = String(ticker || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!isBell && !STOCKS[tk]) throw new Error('unknown ticker');
    const v = Math.max(0, Number(value) || 0);
    const sh = (!isBell && STOCKS[tk] && STOCKS[tk].price) ? v / STOCKS[tk].price : 0;
    const sharesTxt = sh ? (sh >= 1 ? sh.toFixed(2) : sh.toFixed(4)) + ' shares' : '';
    const id = (seq++).toString(36) + Math.random().toString(36).slice(2, 7);
    const title = isBell ? 'Rang THE BELL on $PACKS 🔔' : `Pulled ${tk} — $${v.toFixed(2)} on $PACKS`;
    const desc = isBell
      ? 'Won the entire progressive pot on $PACKS. Rip packs, pull real tokenized stocks @stockpacks.'
      : `${String(rarity).toUpperCase()} pull${sharesTxt ? ' · ' + sharesTxt : ''} · rip packs, pull real tokenized stocks @stockpacks.`;
    store.set(id, { png, title, desc, ts: Date.now() });
    evict();
    return { id };
  },

  /* HTML with OG + Twitter-Card meta for the crawler AND a real certificate landing for humans
     (no auto-redirect — opening the link shows the shared pull, with a CTA into the app). */
  page(id, base) {
    const r = store.get(id); if (!r) return null;
    const img = esc(`${base}/og/${id}.png`);   // escaped — base derives from the Host header when SHARE_BASE_URL is unset
    const app = (process.env.APP_URL || base);
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.title)}</title>
<meta property="og:type" content="website">
<meta property="og:site_name" content="PACKS">
<meta property="og:title" content="${esc(r.title)}">
<meta property="og:description" content="${esc(r.desc)}">
<meta property="og:image" content="${img}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="${esc(base)}/s/${esc(id)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@stockpacks">
<meta name="twitter:title" content="${esc(r.title)}">
<meta name="twitter:description" content="${esc(r.desc)}">
<meta name="twitter:image" content="${img}">
</head><body style="margin:0;min-height:100vh;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;background:radial-gradient(1000px 500px at 50% -10%,#14201a,#0a0908);color:#f4f0e4;font-family:Inter,system-ui,-apple-system,sans-serif;text-align:center;padding:40px 20px">
<div style="font-size:12px;letter-spacing:.22em;color:#f0c657;font-weight:700">$PACKS · ROBINHOOD CHAIN</div>
<div style="font-size:clamp(20px,4vw,28px);font-weight:800;max-width:640px;line-height:1.25">${esc(r.title)}</div>
<img src="${img}" alt="${esc(r.title)}" style="max-width:min(560px,100%);height:auto;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.6)">
<a href="${esc(app)}" style="display:inline-block;background:#f0c657;color:#1a1405;font-weight:800;text-decoration:none;padding:13px 28px;border-radius:12px;font-size:16px">Rip your own pack →</a>
<div style="color:#a09a88;font-size:13px">Rip packs, pull real tokenized stocks.</div>
</body></html>`;
  },

  img(id) { const r = store.get(id); return r ? r.png : null; },
};
