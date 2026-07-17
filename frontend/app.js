/* ═══════════════════════════════════════════════════════
   PACKS — Certificate & Seal demo engine (all data simulated)
   packs: COMMON / PREFERRED / FOUNDERS
   rarities: PENNY → DIVIDEND → BLUE CHIP → WHALE → CHARTER (+ THE BELL)
   ═══════════════════════════════════════════════════════ */
'use strict';
const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = n => Math.round(n).toLocaleString('en-US');
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
/* value-tiered sell-back rate — MUST match the contract's sellRateBps():
   < $25 → 90% · $25–$99 → 92% · $100+ → 95%. USD value in, fraction out. */
const sellRate = v => (v >= 100 ? 0.95 : v >= 25 ? 0.92 : 0.90);

/* ── market data (mock 2026 prices) ── */
/* prize universe = REAL tokenized stocks live on Robinhood Chain with verified USDG v4 pools.
   Prices are live on-chain pool rates (2026-07-16). Only deep/medium-liquidity names are awarded
   so every pulled card can be withdrawn as real stock. Full set incl. thin names in backend/pools.json. */
const STOCKS = {
  NVDA: { name: 'Nvidia Corp.',       price: 207.39 },
  TSLA: { name: 'Tesla Inc.',         price: 389.36 },
  AAPL: { name: 'Apple Inc.',         price: 329.57 },
  MSFT: { name: 'Microsoft Corp.',    price: 399.49 },
  GOOGL:{ name: 'Alphabet Inc.',      price: 360.22 },
  AMZN: { name: 'Amazon.com Inc.',    price: 253.18 },
  SPY:  { name: 'S&P 500 ETF',        price: 751.93 },
  META: { name: 'Meta Platforms',     price: 670.61 },
  AMD:  { name: 'AMD',                price: 504.64 },
  PLTR: { name: 'Palantir',           price: 132.94 },
  MU:   { name: 'Micron Technology',  price: 852.98 },
  SNDK: { name: 'SanDisk',            price: 1509.9 },
  ORCL: { name: 'Oracle Corp.',       price: 127.35 },
  SPCX: { name: 'SpaceX',             price: 132.68 },
  COIN: { name: 'Coinbase',           price: 359.02 },
  CRCL: { name: 'Circle',             price: 63.79 },
  CRWV: { name: 'CoreWeave',          price: 75.16 },
  BABA: { name: 'Alibaba',            price: 98.9 },
  BE:   { name: 'Bloom Energy',       price: 228.09 },
  USAR: { name: 'USA Rare Earth',     price: 17.1 },
  INTC: { name: 'Intel Corp.',        price: 99.75 },
};
const POOLS = {
  penny:    ['AMD', 'MU', 'SNDK', 'ORCL', 'AMZN', 'META'],
  dividend: ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'SPY', 'MU'],
  bluechip: ['NVDA', 'TSLA', 'AMD', 'PLTR', 'META', 'MSFT'],
  whale:    ['NVDA', 'TSLA', 'PLTR', 'GOOGL', 'META', 'SPCX'],
  charter:  ['NVDA', 'TSLA', 'SPCX', 'GOOGL', 'AAPL'],
};
const RARITY_COLOR = {
  penny: '#a8a29a', dividend: '#4fae7d', bluechip: '#4f8cff',
  whale: '#8f6cf0', charter: '#d9a83f', bell: '#ffd257',
};
/* rarity 'whale' DISPLAYS as MOONSHOT — the $100 pack took the WHALE name (internal keys unchanged) */
const RARITY_LABEL = {
  penny: 'PENNY', dividend: 'DIVIDEND', bluechip: 'BLUE CHIP',
  whale: 'MOONSHOT', charter: 'CHARTER', bell: '★ THE BELL ★',
};

/* ── tiers: display metadata + published odds/values (for the "What's inside" modal only).
   The client does NOT roll — the draw is server-side (keeper → contract). ── */
const TIERS = {
  trenches: {
    key: 'trenches', label: 'TRENCHES PACK', price: 1, floor: '$0.40', top: '$50 of NVDA',
    skin: 'pack-trenches', tag: 'ENTRY', img: 'media/pack-trenches.png',
    odds:  [['penny', 72], ['dividend', 21], ['bluechip', 5.5], ['whale', 1.4], ['charter', 0.1]],    values: { penny: [0.40, 0.64], dividend: [0.9, 1.3], bluechip: [1.8, 3.4], whale: [4.5, 7.5], charter: [50, 50] },
    examples: {
      penny: '$0.40–0.64 of stock dust (Ford, GameStop, SoFi)',
      dividend: '$0.90–1.30 of Apple, Microsoft, SPY',
      bluechip: '$1.80–3.40 of Nvidia, Tesla',
      whale: '$4.50–7.50 — promoted out of the trench',
      charter: '$50 of Nvidia — 50x',
    },
  },
  common: {
    key: 'common', label: 'COMMON PACK', price: 10, floor: '$4', top: '$500 of NVDA',
    skin: 'pack-common', tag: 'ENTRY', img: 'media/pack-common.png',
    odds:  [['penny', 68], ['dividend', 24], ['bluechip', 6.5], ['whale', 1.4], ['charter', 0.1]],    values: { penny: [3.6, 6], dividend: [7, 13], bluechip: [16, 34], whale: [50, 81], charter: [500, 500] },
    examples: {
      penny: '$4–7 of Ford, GameStop, SoFi, Rivian',
      dividend: '$8–14 of Apple, Microsoft, SPY',
      bluechip: '$18–38 of Nvidia, Tesla, Palantir',
      whale: '$55–90 MAG7 fraction bundle',
      charter: '$500 of Nvidia — 50x',
    },
  },
  preferred: {
    key: 'preferred', label: 'MEME PACK', price: 25, floor: '$10', top: '$730 of MAG7',
    skin: 'pack-preferred', tag: 'HOUSE FAVORITE', img: 'media/pack-meme.png?v=2',
    odds:  [['penny', 66], ['dividend', 25], ['bluechip', 7], ['whale', 1.9], ['charter', 0.1]],    values: { penny: [10, 15], dividend: [18, 31], bluechip: [49, 93], whale: [110, 200], charter: [0, 0] },
    examples: {
      penny: '$10–15 of blue-chip dividend names',
      dividend: '$18–32 of Apple, Microsoft, Amazon',
      bluechip: '$50–95 of Nvidia, Tesla, Broadcom',
      whale: '$110–200 — whole-share territory',
      charter: '1 FULL share of a Magnificent 7 stock',
    },
  },
  degen: {
    key: 'degen', label: 'DEGEN PACK', price: 50, floor: '$20', top: '$1,200 of NVDA',
    skin: 'pack-degen', tag: 'DEGEN', img: 'media/pack-degen.png',
    odds:  [['penny', 64], ['dividend', 26], ['bluechip', 7.8], ['whale', 2.1], ['charter', 0.1]],    values: { penny: [20, 28], dividend: [36, 56], bluechip: [90, 160], whale: [200, 340], charter: [1200, 1200] },
    examples: {
      penny: '$20–28 of blue-chip names',
      dividend: '$36–56 of megacaps',
      bluechip: '$90–160 of Nvidia, Tesla',
      whale: '$200–340 — whole-share territory',
      charter: '$1,200 of Nvidia — 24x',
    },
  },
  founders: {
    key: 'founders', label: 'WHALE PACK', price: 100, floor: '$40', top: '$2,500 basket',
    skin: 'pack-founders', tag: 'BELL ELIGIBLE', goldTag: true, img: 'media/pack-whale.png',
    odds:  [['penny', 62], ['dividend', 27], ['bluechip', 8.5], ['whale', 2.4], ['charter', 0.1]],    values: { penny: [39, 54], dividend: [73, 120], bluechip: [160, 290], whale: [370, 630], charter: [2500, 2500] },
    examples: {
      penny: '$40–56 across blue chips',
      dividend: '$75–120 of megacaps',
      bluechip: '$160–300 of Nvidia / Tesla',
      whale: '$380–650 — whole NVDA/TSLA shares',
      charter: '$2,500 basket: whole NVDA + whole TSLA',
    },
  },
  gigachad: {
    key: 'gigachad', label: 'GIGA CHAD PACK', price: 1000, floor: '$400', top: '$25,000 basket',
    skin: 'pack-gigachad', tag: 'GIGA CHAD', goldTag: true, img: 'media/pack-gigachad.png', halo: true,
    odds:  [['penny', 58], ['dividend', 28], ['bluechip', 10], ['whale', 3.8], ['charter', 0.2]],    values: { penny: [340, 480], dividend: [640, 1020], bluechip: [1360, 2550], whale: [3230, 5520], charter: [25000, 25000] },
    examples: {
      penny: '$400–560 across blue chips',
      dividend: '$750–1,200 of megacaps',
      bluechip: '$1,600–3,000 of Nvidia, Tesla, Broadcom',
      whale: '$3,800–6,500 — multi-share MAG7 stacks',
      charter: '$25,000 basket: whole NVDA + TSLA + META',
    },
  },
};

/* ── global sim state ── */
let jackpot = 100; // THE BELL — real value polled from the chain (base $100 + 1% of every rip)
let burned = 142806;
let usdg = 2450.00;
let soundOn = true;
let audioCtx = null;
const SFX_VOL = 0.9;   // master SFX level (10% quieter across synth + clip sounds)

/* ═══════════ SOUND — wax, paper, ticker, brass bell ═══════════ */
function ac() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function tone(freq, t0, dur, type = 'sine', vol = 0.16, slideTo = null) {
  if (!soundOn) return;
  const ctx = ac(), o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime + t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + t0 + dur);
  g.gain.setValueAtTime(0, ctx.currentTime + t0);
  g.gain.linearRampToValueAtTime(vol * SFX_VOL, ctx.currentTime + t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + t0); o.stop(ctx.currentTime + t0 + dur + 0.05);
}
function noiseBurst(t0, dur, vol = 0.3, freq = 900) {
  if (!soundOn) return;
  const ctx = ac(), len = ctx.sampleRate * dur, buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.6;
  const g = ctx.createGain(); g.gain.value = vol * SFX_VOL;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(ctx.currentTime + t0);
}
/* a struck brass bell: detuned partials with a long decay */
function bellStrike(t0 = 0, base = 523.25, vol = 0.22, decay = 1.6) {
  if (!soundOn) return;
  const partials = [[1, 1], [2.02, 0.55], [2.99, 0.32], [4.16, 0.18]];
  for (const [ratio, amp] of partials) tone(base * ratio, t0, decay, 'sine', vol * amp);
  noiseBurst(t0, 0.05, 0.12, 3200); // strike tick
}
/* cash-register "cha-ching" on a sell-back. If you drop a real clip at media/sell.mp3
   (e.g. the YouTube grab), it plays that; otherwise it synthesizes a two-note register ding. */
let _sellAudio = null, _sellAudioBad = false;
function sellSound() {
  if (!soundOn) return;
  if (!_sellAudioBad) {
    try {
      if (!_sellAudio) { _sellAudio = new Audio('media/sell.mp3'); _sellAudio.preload = 'auto'; _sellAudio.volume = SFX_VOL; _sellAudio.addEventListener('error', () => { _sellAudioBad = true; }); }
      _sellAudio.currentTime = 0;
      const p = _sellAudio.play();
      if (p && p.catch) p.catch(() => { _sellAudioBad = true; sellSynth(); });
      return;
    } catch (e) { _sellAudioBad = true; }
  }
  sellSynth();
}
function sellSynth() { // synthesized cash register: bright two-note ding + coin shimmer
  tone(1318.5, 0, 0.12, 'triangle', 0.18);   // E6
  tone(1760, 0.09, 0.30, 'triangle', 0.20);  // A6 — the "ching"
  noiseBurst(0, 0.04, 0.10, 4200);           // drawer tick
  for (let i = 0; i < 5; i++) tone(rand(2200, 3600), 0.12 + i * 0.05, 0.10, 'sine', 0.04); // coins
}
window.sellSound = sellSound;
function chargeSound() { // rising ticker clatter as the folio trembles
  for (let i = 0; i < 9; i++) noiseBurst(i * 0.1, 0.03, 0.06, 2200 + i * 120);
  tone(160, 0, 0.95, 'sine', 0.08, 320);
}
function crackSound() { // wax crack + paper
  noiseBurst(0, 0.16, 0.5, 700);
  noiseBurst(0.03, 0.3, 0.28, 350);
  tone(75, 0, 0.2, 'square', 0.22, 42);
  noiseBurst(0.2, 0.35, 0.12, 260); // paper slide
}
function revealSound(r) {
  const seq = {
    penny:    () => tone(392, 0, 0.3, 'triangle', 0.14),
    dividend: () => { tone(392, 0, 0.15, 'triangle', 0.16); tone(523, 0.1, 0.32, 'triangle', 0.18); },
    bluechip: () => { tone(392, 0, 0.13, 'triangle', 0.16); tone(523, 0.09, 0.13, 'triangle', 0.16); tone(659, 0.18, 0.4, 'triangle', 0.18); bellStrike(0.3, 1046.5, 0.1, 1.0); },
    whale:    () => { [392, 523, 659, 784].forEach((f, i) => tone(f, i * 0.08, 0.13, 'triangle', 0.17)); tone(65, 0.05, 0.7, 'sine', 0.32, 40); bellStrike(0.36, 784, 0.14, 1.2); },
    charter:  () => { bellStrike(0, 523.25, 0.24, 1.8); bellStrike(0.35, 659.25, 0.2, 1.8); tone(65, 0.02, 0.8, 'sine', 0.3, 40); for (let i = 0; i < 8; i++) tone(rand(1800, 3200), 0.55 + i * 0.08, 0.16, 'sine', 0.04); },
    bell:     () => { bellStrike(0, 523.25, 0.28, 2.2); bellStrike(0.4, 659.25, 0.26, 2.2); bellStrike(0.8, 783.99, 0.26, 2.6); tone(52, 0.02, 1.1, 'sine', 0.34, 36); for (let i = 0; i < 12; i++) tone(rand(1800, 3400), 0.9 + i * 0.09, 0.18, 'sine', 0.045); },
  };
  (seq[r] || seq.penny)();
}

/* ═══════════ CONFETTI + TICKER TAPE ═══════════ */
const canvas = $('confettiCanvas'), cx = canvas.getContext('2d');
let particles = [];
function sizeCanvas() { canvas.width = innerWidth; canvas.height = innerHeight; }
addEventListener('resize', sizeCanvas); sizeCanvas();
function burst(x, y, colors, count = 80, power = 13, tape = false) {
  for (let i = 0; i < count; i++) {
    const a = rand(0, Math.PI * 2), v = rand(power * 0.3, power);
    particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - rand(2, 6),
      w: tape ? rand(4, 7) : rand(5, 11), h: tape ? rand(16, 30) : rand(3, 7),
      rot: rand(0, Math.PI * 2), vr: tape ? rand(-0.12, 0.12) : rand(-0.25, 0.25),
      color: pick(colors), life: 1, decay: tape ? rand(0.004, 0.009) : rand(0.006, 0.013),
      sway: tape ? rand(0.02, 0.06) : 0, t: rand(0, 100),
    });
  }
}
function confettiLoop() {
  cx.clearRect(0, 0, canvas.width, canvas.height);
  particles = particles.filter(p => p.life > 0);
  for (const p of particles) {
    p.t += 1;
    p.x += p.vx + (p.sway ? Math.sin(p.t * 0.08) * 1.2 : 0);
    p.y += p.vy; p.vy += p.sway ? 0.16 : 0.32; p.vx *= 0.985; p.rot += p.vr; p.life -= p.decay;
    cx.save(); cx.translate(p.x, p.y); cx.rotate(p.rot); cx.globalAlpha = Math.max(p.life, 0);
    cx.fillStyle = p.color; cx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); cx.restore();
  }
  requestAnimationFrame(confettiLoop);
}
confettiLoop();
const GOLD_CONF = ['#ffd257', '#ffe9b0', '#d4af6a', '#fff2cc', '#c69a3a'];
const TAPE_CONF = ['#f2e9d3', '#e6dabe', '#ffd257', '#d4af6a', '#fffbe8'];
const RARITY_CONF = {
  bluechip: ['#4f8cff', '#8ab4ff', '#cfe0ff', '#f2e9d3'],
  whale: ['#8f6cf0', '#b9a0f7', '#7a4ee8', '#f2e9d3'],
  charter: GOLD_CONF,
  bell: GOLD_CONF.concat(['#ff9d47', '#ffffff']),
};

/* ═══════════ FOLIO MARKUP ═══════════ */
function packHTML(tier, opts = {}) {
  const t = TIERS[tier];
  if (t.video) {
    // premium tier — the pack is a self-rotating looping render with a transparent
    // (alpha) background, so it composites straight onto the card, no video box
    return `
  <div class="pack pack-has-video ${t.skin} ${opts.cls || ''}" ${opts.tilt ? 'data-tilt' : ''} ${opts.rip ? `data-rip="${tier}"` : ''}>
    <div class="pack-video-glow"></div>
    <video class="pack-video" autoplay loop muted playsinline preload="auto" disablepictureinpicture>
      <source src="${t.video}" type="video/webm">
      ${t.videoFallback ? `<source src="${t.videoFallback}" type="video/mp4">` : ''}
    </video>
  </div>`;
  }
  if (t.img) {
    // AI-rendered pack art (transparent PNG); sheen is masked to the pack's own silhouette
    const m = `-webkit-mask-image:url('${t.img}');mask-image:url('${t.img}');-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center`;
    return `
  <div class="pack pack-has-img ${t.skin} ${opts.cls || ''}" ${opts.tilt ? 'data-tilt' : ''} ${opts.rip ? `data-rip="${tier}"` : ''}>
    ${t.halo ? '<div class="pack-glow-bloom"></div><div class="pack-halo"><span class="halo-ring"></span></div>' : ''}
    <img class="pack-render" src="${t.img}" alt="${t.label} pack" draggable="false">
    <div class="pack-sheen" style="${m}"></div>
  </div>`;
  }
  return `
  <div class="pack ${t.skin} ${opts.cls || ''}" ${opts.tilt ? 'data-tilt' : ''} ${opts.rip ? `data-rip="${tier}"` : ''}>
    <div class="pack-inner">
      <div class="guilloche"></div>
      <div class="ribbon-v"></div>
      <div class="ribbon-h"></div>
      <div class="pack-word">PACKS</div>
      <div class="pack-tier-label">${t.label}</div>
      <div class="wax-seal"><span class="seal-emblem">◆</span></div>
      <div class="pack-price-label">$${t.price}</div>
      <div class="pack-series">SERIES 01 · THE LISTING · 10,000</div>
      <div class="pack-sheen"></div>
    </div>
    ${opts.shadow ? '<div class="pack-shadow"></div>' : ''}
  </div>`;
}

/* ═══════════ TILT ═══════════ */
function bindTilt(scope = document) {
  scope.querySelectorAll('.pack[data-tilt]').forEach(p => {
    if (p._tiltBound) return; p._tiltBound = true;
    p.addEventListener('mousemove', e => {
      const r = p.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      p.style.setProperty('--ry', ((px - 0.5) * 20) + 'deg');
      p.style.setProperty('--rx', ((0.5 - py) * 14) + 'deg');
      p.style.setProperty('--mx', (px * 100) + '%');
      p.style.setProperty('--my', (py * 100) + '%');
    });
    p.addEventListener('mouseleave', () => {
      p.style.setProperty('--rx', '0deg'); p.style.setProperty('--ry', '0deg');
      p.style.setProperty('--mx', '50%'); p.style.setProperty('--my', '35%');
    });
  });
}

/* ═══════════ TIER CARDS + HERO ═══════════ */
function renderHeroPack() {
  $('heroPackSlot').innerHTML = packHTML('degen', { tilt: true, rip: true, cls: 'pack-hero', shadow: true });
  bindTilt($('heroPackSlot'));
}
const LOCK_SVG = `<svg class="pl-lock" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-1V6a5 5 0 0 0-5-5Zm3 8H9V6a3 3 0 1 1 6 0v3Z"/></svg>`;
/* one differentiating line per pack — "why THIS pack" (replaces the repeated charter-odds row) */
const TIER_HOOK = {
  trenches:  '50× max pull',
  common:    '$500 top pull',
  preferred: '1 full MAG7 share',
  degen:     'Bell eligible · 1 in 25,000',
  founders:  'Bell eligible · 1 in 25,000',
  gigachad:  'Bell · $25k Charter grail',
};
function renderTiers() {
  $('tierGrid').innerHTML = Object.values(TIERS).map(t => {
    const locked = t.key === 'gigachad';
    // locked pack: keep the live animation, lay a low-opacity chain/lock over it; not rippable
    const packBlock = locked
      ? `<div class="pack-lock-wrap" onclick="toast('GIGA CHAD is unlocking soon — keep ripping')">
           ${packHTML(t.key, { tilt: true })}
           <div class="pack-lock"><div class="pl-chains"></div>${LOCK_SVG}<span class="pl-txt">Unlocking Soon…</span></div>
         </div>`
      : packHTML(t.key, { tilt: true, rip: true });
    return `
    <div class="tier-card${locked ? ' tier-card--giga tier-card--locked' : ''}">
      <div class="tier-tag">$${t.price}</div>
      ${packBlock}
      <div class="tier-name">${t.label}</div>
      <div class="tier-rows">
        <div class="tier-row"><span>Minimum Win</span><b>${t.floor}</b></div>
        <div class="tier-row"><span>Top pull</span><b>${t.top}</b></div>
        <div class="tier-hook">${TIER_HOOK[t.key] || ''}</div>
      </div>
      <div class="tier-live" id="live-${t.key}">${locked ? '🔒 unlocking soon' : '🟢 waiting for the first rip…'}</div>
      <div class="tier-btns">
        <button class="btn btn-ghost" data-odds="${t.key}">What's inside</button>
        ${locked
          ? '<button class="btn btn-locked" type="button" disabled>🔒 Unlocking Soon</button>'
          : `<button class="btn btn-primary" data-rip="${t.key}">Rip it — $${t.price.toLocaleString()}</button>`}
      </div>
    </div>`;
  }).join('');
  bindTilt($('tierGrid'));
}

/* per-tier "last pull" live lines under the stats */
const lastPulls = {};
function renderTierLive() {
  for (const k of Object.keys(TIERS)) {
    const el = $('live-' + k), p = lastPulls[k];
    if (!el || !p) continue;
    const mins = Math.floor((Date.now() - p.t) / 60000);
    el.innerHTML = `🟢 ${p.user} pulled <b>$${fmt(p.value)} ${p.ticker}</b> · ${mins < 1 ? 'just now' : mins + 'm ago'}`;
  }
}
setInterval(renderTierLive, 20000);

/* ═══════════ ODDS MODAL ═══════════ */
let modalTier = 'preferred';

/* the CHARTER grail basket per tier (whole-share prize case) */
const GRAIL = { trenches: ['NVDA'], common: ['NVDA'], preferred: ['NVDA', 'TSLA', 'META', 'AAPL'], degen: ['NVDA'], founders: ['NVDA', 'TSLA'], gigachad: ['NVDA', 'TSLA', 'META'] };

const oneInX = pct => { const x = Math.round(100 / pct); return 'in ' + (x >= 1000 ? x.toLocaleString() : x); };
/* $PACKS luck-boost transform — mirrors backend game.mjs boostedOdds() exactly, so the EV
   and odds shown here equal what actually rolls. Moves `b` of penny's mass into the other
   rarities by their existing weight; total probability preserved. */
function boostOdds(oddsPairs, b = 0) {
  const odds = oddsPairs.map(([r, p]) => [r, p]);
  if (!(b > 0) || odds.length < 2) return odds;
  const shift = odds[0][1] * b;
  const otherSum = odds.slice(1).reduce((s, [, p]) => s + p, 0) || 1;
  odds[0][1] -= shift;
  for (let i = 1; i < odds.length; i++) odds[i][1] += shift * (odds[i][1] / otherSum);
  return odds;
}
const evOfOdds = (odds, t) => odds.reduce((s, [r, pct]) => s + (pct / 100) * ((t.values[r][0] + t.values[r][1]) / 2), 0);
const evOf = t => evOfOdds(t.odds, t);
const pctStr = p => p >= 10 ? Math.round(p).toString() : p >= 1 ? (+p.toFixed(1)).toString() : (+p.toFixed(2)).toString();
function fmtMoney(n) { return n >= 1000 ? '$' + (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'k' : (n % 1 ? '$' + n.toFixed(2) : '$' + n); }
const fmtRange = v => v[0] === v[1] ? fmtMoney(v[0]) : `${fmtMoney(v[0])}–${fmtMoney(v[1])}`;

/* individual pull chance per stock within a rarity — descending weights (hotter names lead) */
function stockSplit(rarity, tierPct) {
  const pool = POOLS[rarity] || []; const n = pool.length;
  const w = pool.map((_, i) => n - i); const sum = w.reduce((a, b) => a + b, 0);
  return pool.map((tk, i) => ({ tk, pct: tierPct * w[i] / sum }));
}

/* real stock logos: jsdelivr CDN → FMP fallback → ticker text */
window.stockLogoErr = function (img) {
  if (img.dataset.stage === '0') { img.dataset.stage = '1'; img.src = LOGO_FALLBACK(img.dataset.t); }
  else { const s = document.createElement('span'); s.className = 'chip-logo chip-logo-txt'; s.textContent = img.dataset.t.slice(0, 4); img.replaceWith(s); }
};
const logoHTML = (tk, cls = 'chip-logo') => `<img class="${cls}" src="${LOGO_PRIMARY(tk)}" data-t="${tk}" data-stage="0" alt="${tk}" onerror="stockLogoErr(this)">`;

/* deterministic social proof — stable per tier, no flicker */
function charterProof(tier) {
  const seed = [...tier].reduce((a, c) => a + c.charCodeAt(0), 0);
  const days = (seed % 11) + 2;
  const hex = '0x' + ((seed * 2654435761) >>> 0).toString(16).slice(0, 4) + '…' + ((seed * 40503) >>> 0).toString(16).slice(0, 2);
  return `last CHARTER pulled ${days}d ago by ${hex}`;
}

/* CHARTER lottery strip — 100 dim ticks, one gold at a random spot (re-randomized each open) */
function charterStrip() {
  const gold = Math.floor(Math.random() * 100);
  let ticks = '';
  for (let i = 0; i < 100; i++) ticks += `<i class="ct${i === gold ? ' ct-gold' : ''}"></i>`;
  return `<div class="charter-strip"><div class="cs-ticks">${ticks}</div><div class="cs-cap">1 in 1,000 — one of these is the basket</div></div>`;
}

function openOdds(tierKey) {
  modalTier = tierKey;
  const t = TIERS[tierKey];
  const b = (typeof currentBoost === 'function') ? currentBoost() : 0; // live $PACKS boost
  const oddsTable = boostOdds(t.odds, b);                              // what actually rolls
  const evPct = Math.round(100 * evOfOdds(oddsTable, t) / t.price);
  $('oddsTitle').textContent = t.label;
  $('oddsSub').innerHTML = `$${t.price} USDG · min win ${t.floor} · <b class="ev-b">${evPct}% expected value</b>`
    + (b > 0 ? ` <span class="ev-boost-tag">⚡ +${(b * 100).toFixed(b * 100 % 1 ? 1 : 0)}% boost</span>` : '');

  // rows ESCALATE top→bottom (tor-lvl-0 penny = thin/dim … tor-lvl-4 charter = big gold case)
  const rows = oddsTable.map(([r, pct], i) => {
    const isCharter = r === 'charter';
    const pool = isCharter ? GRAIL[tierKey] : (POOLS[r] || []);
    const chips = isCharter
      ? `<div class="chip-row basket">${GRAIL[tierKey].map(tk => `<div class="stock-chip grail-chip">${logoHTML(tk)}<span class="chip-tk">${tk}</span></div>`).join('')}<div class="basket-note">whole-share basket · ${fmtRange(t.values.charter)}</div></div>`
      : `<div class="chip-row">${stockSplit(r, pct).map(s => `<div class="stock-chip">${logoHTML(s.tk)}<span class="chip-tk">${s.tk}</span><span class="chip-pct">${s.pct < 0.1 ? s.pct.toFixed(2) : s.pct.toFixed(1)}%</span></div>`).join('')}</div>`;
    const floor = r === 'penny' ? `<div class="tor-floor">worst case — you still pull <b>${fmtMoney(t.values.penny[0])}+</b> of real stock</div>` : '';
    return `
    <div class="tier-odds tor-lvl-${i}${isCharter ? ' tor-charter open' : ''}" style="--rc:${RARITY_COLOR[r]}">
      <button class="tor-head" type="button">
        <span class="tor-name mono">${RARITY_LABEL[r]}</span>
        <span class="tor-odds"><b>${pctStr(pct)}%</b><em>1 ${oneInX(pct)}</em></span>
        <span class="tor-pay">${fmtRange(isCharter ? t.values.charter : t.values[r])}</span>
        <span class="tor-caret">${pool.length} stock${pool.length === 1 ? '' : 's'} <i class="tor-arrow"></i></span>
      </button>
      ${isCharter ? `<div class="tor-proof"><span class="live-dot gold"></span>${charterProof(tierKey)}</div>${charterStrip()}` : ''}
      ${floor}
      <div class="tor-body">${chips}</div>
    </div>`;
  }).join('');

  $('oddsRows').innerHTML =
    `<div class="odds-hero">${packHTML(tierKey, { cls: 'odds-pack' })}</div>` +
    `<div class="odds-tier-list">${rows}</div>`;
  $('oddsRows').querySelectorAll('.tor-head').forEach(h => h.onclick = () => h.parentElement.classList.toggle('open'));
  $('oddsModal').classList.remove('hidden');
}
$('oddsClose').onclick = $('oddsBackdrop').onclick = () => $('oddsModal').classList.add('hidden');
$('oddsRipBtn').onclick = () => { $('oddsModal').classList.add('hidden'); openRip(modalTier); };

/* The draw happens SERVER-SIDE (keeper → contract fulfillPull). The client contains NO odds,
   force-rarity, or boost-roll logic — it only calls Vault.openPack and displays what the chain
   returns. (The old client-side drawRarity/drawResult demo rollers were removed.) */

/* map an authoritative server pull ({rarity,ticker,company,value,tier,mult}) to the reveal shape */
function resultFromServer(sr) {
  if (sr.rarity === 'bell') return { rarity: 'bell', ticker: '🔔', company: 'THE BELL — PROGRESSIVE POT', value: sr.value, sharesText: 'THE ENTIRE ON-CHAIN POT', mult: sr.mult };
  const s = STOCKS[sr.ticker], shares = s ? sr.value / s.price : 0;
  const sharesText = shares >= 0.9995 && shares <= 1.0005 ? 'ONE FULL SHARE'
    : shares > 1 ? `${shares.toFixed(2)} SHARES` : `${shares.toFixed(4)} SHARES`;
  return { rarity: sr.rarity, ticker: sr.ticker, company: sr.company || (s && s.name) || sr.ticker, value: sr.value, sharesText, mult: sr.mult };
}

/* ═══════════ BREAK-THE-SEAL EXPERIENCE ═══════════ */
let ripTier = 'preferred', ripState = 'idle', ripResult = null;
const overlay = $('ripOverlay'), zone = $('ripPackZone');

/* Veo opening-ritual clip: plays 0:00 → RITUAL_STOP then pauses on that frame,
   and OUR certificate reveal takes over (flash → slam → rarity drama).
   If the file is missing/broken we fall back to the CSS seal-pop automatically. */
const ripVideo = $('ripVideo');
const ripLoop = $('ripLoop');   // seamless boomerang layer for the TAP TO REVEAL hold
/* per-tier ritual clips + per-clip freeze points (certificate lands ~300ms after stop) */
const RITUALS = {  // ?v=3 busts the browser cache after re-adding audio + removing watermarks
  trenches:  { src: 'media/open-trenches.mp4?v=3', stop: 3.8 },  // camo pack detonates into a glowing card
  common:    { src: 'media/open-common.mp4?v=3', stop: 8.2, tapReveal: true, loop: 'media/loop-common.mp4?v=3' },
  preferred: { src: 'media/open-ritual.mp4?v=3', stop: 7.5, tapReveal: true, bakedHint: true }, // clip holds on its own "TAP TO REVEAL" card
  degen:     { src: 'media/open-degen.mp4?v=3',  stop: 7.3, tapReveal: true, loop: 'media/loop-degen.mp4?v=3' },
  founders:  { src: 'media/open-whale.mp4?v=3',  stop: 7.3, tapReveal: true, loop: 'media/loop-whale.mp4?v=3' },
  gigachad:  { src: 'media/open-gigachad.mp4?v=3', stop: 8.6, tapReveal: true }, // no loop layer — hold the frozen frame until reveal is tapped
};
const failedClips = new Set();
let ritualMon = null;
const clipFor = tier => {
  const r = RITUALS[tier];
  return r && !failedClips.has(r.src) ? r : null;
};
ripVideo.src = RITUALS.common.src; // warm the default clip
ripVideo.addEventListener('error', () => {
  failedClips.add(ripVideo.getAttribute('src'));
  if (ripState === 'playing' || ripState === 'ready') cssCharge2Safe();
});
function cssCharge2Safe() {
  if (ripState === 'playing') cssCharge();          // result already drawn — continue in CSS
  else if (ripState === 'ready') openRip(ripTier);  // rebuild the ready state on the CSS path
}
ripVideo.addEventListener('ended', () => {
  if (ripState !== 'playing') return;
  const c = clipFor(ripTier);
  if (c && c.tapReveal) freezeForTap(); else endRitual();
});

function openRip(tierKey) {
  ripTier = tierKey; ripState = 'ready'; ripResult = null;
  overlay.classList.remove('hidden', 'gold-mode');
  $('ripRays').classList.add('hidden');
  $('ripCardZone').classList.add('hidden');
  $('ripActions').classList.add('hidden');
  if ($('ripShareRow')) $('ripShareRow').classList.add('hidden');
  $('ripHint').classList.remove('hidden');
  $('ripGlow').className = 'rip-glow';
  const clip = clipFor(tierKey);
  if (clip) {
    overlay.classList.add('video-mode');
    zone.className = 'rip-pack-zone hidden';
    zone.innerHTML = '';
    ripVideo.classList.remove('hidden', 'faded');
    if (ripVideo.getAttribute('src') !== clip.src) ripVideo.src = clip.src;
    if (clip.loop && ripLoop.getAttribute('src') !== clip.loop) ripLoop.src = clip.loop;
    ripLoop.classList.add('hidden');
    try { ripLoop.pause(); } catch (e) {}
    try { ripVideo.pause(); ripVideo.currentTime = 0; } catch (e) {}
    $('ripHint').textContent = 'CLICK TO RIP';
  } else {
    overlay.classList.remove('video-mode');
    ripVideo.classList.add('hidden');
    zone.className = 'rip-pack-zone ready';
    zone.classList.remove('hidden');
    zone.innerHTML = packHTML(tierKey, { tilt: true });
    bindTilt(zone);
    zone.querySelector('.pack').addEventListener('click', startRip);
    $('ripHint').textContent = 'CLICK THE PACK TO RIP IT';
  }
  ac(); // warm audio on open gesture
}
async function startRip() {
  if (ripState !== 'ready') return;
  // ALWAYS LIVE — no free/demo rips. Every rip is a real USDG payment.
  if (!window.API) { toast('Still loading…'); return; }
  if (!API.online) { await API.health(); }                                           // re-check server on the spot
  if (!API.online) { toast('Server unreachable — the backend must be running to rip'); return; }
  if (!Ledger.wallet) { await connectWallet(); if (!Ledger.wallet) return; }         // connect
  if (typeof onRHChain !== 'undefined' && !onRHChain) { await switchToRH(); if (!onRHChain) return; }
  confirmRip(ripTier);   // → "Rip the {PACK}? $X USDG" — the payment itself authenticates the pull, no sign-in
}

/* kick off the reveal animation once ripResult is set */
function beginRipAnimation() {
  ripState = 'charging';
  $('ripHint').classList.add('hidden');
  if (clipFor(ripTier)) playRitual();
  else cssCharge();
}

/* ── pay-per-rip via the PacksVault contract ── */
let pendingRipTier = null;
let pendingReq = null;      // an openPack request already paid, so a retry resumes instead of re-paying
let pendingPull = null;     // promise of the keeper's draw; resolves while the animation plays
let ripVerifying = false;   // true while paying on-chain (blocks closing the modal)

/* map an on-chain pull result to the reveal shape */
function pullToResult(p) {
  if (p.rarity === 'bell') return { rarity: 'bell', ticker: '🔔', company: 'THE BELL — PROGRESSIVE POT', value: p.value, sharesText: 'THE ENTIRE ON-CHAIN POT', mult: 0 };
  const s = STOCKS[p.ticker], shares = s ? p.value / s.price : 0;
  const sharesText = shares >= 0.9995 && shares <= 1.0005 ? 'ONE FULL SHARE' : shares > 1 ? `${shares.toFixed(2)} SHARES` : `${shares.toFixed(4)} SHARES`;
  return { rarity: p.rarity, ticker: p.ticker, company: p.company || (s && s.name) || p.ticker, value: p.value, sharesText, mult: 0 };
}
function confirmRip(tier) {
  tier = tier || ripTier;
  if (!Ledger.wallet) { toast('Connect your wallet first'); connectWallet(); return; }
  if (typeof onRHChain !== 'undefined' && !onRHChain) { toast('Switch to Robinhood Chain to rip'); switchToRH(); return; }
  pendingRipTier = tier;
  const t = TIERS[tier];
  let m = $('ripConfirm');
  if (!m) {
    m = document.createElement('div');
    m.id = 'ripConfirm'; m.className = 'rip-confirm-overlay hidden';
    m.innerHTML = `<div class="rip-confirm" role="dialog" aria-modal="true">
      <div class="rc-art" id="rcPackArt"></div>
      <div class="rc-title">Rip the <b id="rcPack"></b>?</div>
      <div class="rc-price"><span id="rcAmt"></span><span class="rc-cur">USDG</span></div>
      <div class="rc-sub">Paid on-chain to the vault. The pack only opens <b>after the payment confirms on-chain</b> — cancel or replace the transaction and nothing is drawn.</div>
      <div class="rc-status" id="rcStatus"></div>
      <div class="rc-actions">
        <button class="btn btn-ghost" id="rcCancel" type="button">Cancel</button>
        <button class="btn btn-gold" id="rcConfirm" type="button">Confirm &amp; Pay</button>
      </div>
    </div>`;
    document.body.appendChild(m);
    $('rcCancel').onclick = () => hideRipConfirm();
    m.addEventListener('click', e => { if (e.target === m) hideRipConfirm(); });
    $('rcConfirm').onclick = payAndRip;
  }
  pendingReq = null; ripVerifying = false;         // fresh rip → no carried-over payment
  $('rcPack').textContent = t.label;
  $('rcAmt').textContent = '$' + t.price.toLocaleString(undefined, { minimumFractionDigits: 2 });
  try { $('rcPackArt').innerHTML = packHTML(tier, {}); } catch (e) { $('rcPackArt').innerHTML = ''; }
  const st = $('rcStatus'); st.textContent = ''; st.className = 'rc-status';
  $('rcConfirm').textContent = 'Confirm & Pay';
  $('rcConfirm').disabled = false; $('rcCancel').disabled = false;
  m.classList.remove('hidden');
}
function hideRipConfirm() {
  if (ripVerifying) return;                        // never close while a payment is being confirmed on-chain
  const m = $('ripConfirm'); if (m) m.classList.add('hidden');
}

async function payAndRip() {
  const tier = pendingRipTier, t = TIERS[tier];
  const st = $('rcStatus'), ok = $('rcConfirm'), cancel = $('rcCancel');
  ok.disabled = true; cancel.disabled = true;
  ripVerifying = true;
  try {
    // 1) approve (once) + openPack — user pays the CONTRACT. If already paid, resume with that request.
    if (!pendingReq) {
      // proactive check — tell the user BEFORE the wallet opens if they can't cover the pack
      const bal = (typeof Ledger.walletUsdg === 'number') ? Ledger.walletUsdg : null;
      if (bal != null && bal + 1e-6 < t.price) {
        ripVerifying = false;
        st.className = 'rc-status err';
        st.innerHTML = `Not enough USDG — this pack is <b>$${t.price.toFixed(2)}</b> but your wallet holds <b>$${bal.toFixed(2)}</b>. Tap <b>Buy USDG</b> to top up.`;
        ok.textContent = 'Confirm & Pay'; ok.disabled = false; cancel.disabled = false;
        return;
      }
      st.className = 'rc-status show'; st.innerHTML = '<span class="rc-spin"></span> Confirm the payment in your wallet…';
      pendingReq = await Vault.openPack(tier, t.price, Ledger.wallet);
    }
    // 2) payment confirmed on-chain → START THE ANIMATION NOW. The keeper's draw resolves in
    //    parallel while the ritual plays; the reveal awaits it (usually already done by then).
    ripVerifying = false;
    ripResult = null;
    pendingPull = Vault.waitForPull(pendingReq.id);
    pendingPull.then(() => {
      if (Ledger.wallet) {
        if (typeof readUsdgBalance === 'function') readUsdgBalance(Ledger.wallet);
        if (typeof readPoints === 'function') { readPoints(Ledger.wallet); setTimeout(() => readPoints(Ledger.wallet), 2500); } // points land when the keeper fills the pull
      }
      if (Ledger.refreshInventory) Ledger.refreshInventory();
    }).catch(() => {});
    pendingReq = null;
    hideRipConfirm();
    if (ripState !== 'ready' || ripTier !== tier) openRip(tier);
    beginRipAnimation();
  } catch (e) {
    ripVerifying = false;
    st.className = 'rc-status err';
    st.textContent = txError(e, { need: t.price });
    ok.textContent = pendingReq ? 'Resume draw' : 'Confirm & Pay';   // resume without re-paying
    ok.disabled = false; cancel.disabled = false;
  }
}
function playRitual() {
  ripState = 'playing';
  const clip = clipFor(ripTier);
  const stop = clip ? clip.stop : 5.25;
  // Play the clip WITH ITS OWN AUDIO when sound is on. The entrance sound gate (or any earlier
  // click) grants sticky activation, so unmuted autoplay is allowed even after the async payment.
  // If it's ever blocked, retry MUTED so the video still plays and never freezes.
  ripVideo.muted = !soundOn;
  ripVideo.volume = 1;
  const tryPlay = () => { const p = ripVideo.play(); if (p && p.catch) p.catch(() => { if (!ripVideo.muted) { ripVideo.muted = true; ripVideo.play().catch(() => {}); } }); };
  tryPlay();
  clearInterval(ritualMon);
  let advanced = false;
  const goReveal = () => { if (advanced || ripState !== 'playing') return; advanced = true; clearInterval(ritualMon); if (clip && clip.tapReveal) freezeForTap(); else endRitual(); };
  const goFallback = () => { if (advanced || ripState !== 'playing') return; advanced = true; clearInterval(ritualMon); cssCharge(); };

  let lastT = 0, lastMove = Date.now();
  ritualMon = setInterval(() => {
    if (ripState !== 'playing') { clearInterval(ritualMon); return; }
    const t = ripVideo.currentTime;
    if (t > lastT + 0.01) { lastT = t; lastMove = Date.now(); }
    if (t >= stop) return goReveal();                                   // reached the freeze point → reveal
    if (lastT < 0.05 && Date.now() - lastMove > 2500) return goFallback(); // never started → CSS ritual fallback
    if (lastT >= 0.05 && Date.now() - lastMove > 2500) return goReveal();  // started then stalled → reveal, don't hang
  }, 50);
}
let tapTimer = null;
function freezeForTap() {
  if (ripState !== 'playing') return;
  ripState = 'awaittap';
  try { ripVideo.pause(); } catch (e) {}
  const c = clipFor(ripTier);
  if (c && c.loop) {
    // hand off to the boomerang loop — first frame matches the paused frame, so the cut is invisible
    ripLoop.muted = true;
    const show = () => { ripLoop.classList.remove('hidden'); ripVideo.classList.add('hidden'); };
    try {
      ripLoop.currentTime = 0;
      const pr = ripLoop.play();
      if (pr && pr.then) pr.then(show).catch(() => {}); else show();
    } catch (e) {}
  }
  // show a clear prompt so the hold never looks frozen — unless the clip bakes its own text in
  const hint = $('ripHint');
  if (hint && !(c && c.bakedHint)) { hint.textContent = 'TAP TO REVEAL'; hint.classList.remove('hidden'); }
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => { if (ripState === 'awaittap') endRitual(); }, 4500);
}
function endRitual() {
  if (ripState !== 'playing' && ripState !== 'awaittap') return;
  ripState = 'torn';
  clearTimeout(tapTimer);
  $('ripHint').classList.add('hidden');
  clearInterval(ritualMon);
  try { ripVideo.pause(); } catch (e) {}
  $('ripFlash').classList.add('go');
  // cut the video at the flash peak — its last frame never lingers behind the reveal
  setTimeout(() => {
    ripVideo.classList.add('hidden');
    ripLoop.classList.add('hidden');
    try { ripLoop.pause(); } catch (e) {}
  }, 90);
  document.body.classList.add('shake-sm');
  setTimeout(() => { document.body.classList.remove('shake-sm'); $('ripFlash').classList.remove('go'); }, 480);
  setTimeout(revealCertificate, 300);
}
function cssCharge() {
  ripState = 'charging';
  overlay.classList.remove('video-mode');
  ripVideo.classList.add('hidden');
  zone.className = 'rip-pack-zone charging';
  zone.classList.remove('hidden');
  zone.innerHTML = packHTML(ripTier);
  const glow = $('ripGlow');
  const _cr = ripResult ? ripResult.rarity : 'bluechip'; // rarity unknown until the draw resolves — neutral glow
  glow.style.setProperty('--glow-color', hexToRgba(RARITY_COLOR[_cr], _cr === 'penny' ? 0.2 : 0.4));
  glow.classList.add('on');
  chargeSound();
  setTimeout(crackSeal, 980);
}
function crackSeal() {
  ripState = 'torn';
  const packMarkup = packHTML(ripTier);
  // seal pops toward the camera, then the folio tears apart behind it
  zone.innerHTML = `
    <div class="rip-half half-top">${packMarkup}</div>
    <div class="rip-half half-bottom">${packMarkup}</div>
    <div class="seal-fly ${TIERS[ripTier].skin}"><div class="wax-seal"><span class="seal-emblem">◆</span></div></div>`;
  zone.classList.remove('charging'); zone.classList.add('torn');
  $('ripFlash').classList.add('go');
  crackSound();
  const r = zone.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2, ['#fff7e6', '#e6dabe', RARITY_COLOR[ripResult ? ripResult.rarity : 'bluechip']], 46, 10);
  document.body.classList.add('shake-sm');
  setTimeout(() => { document.body.classList.remove('shake-sm'); $('ripFlash').classList.remove('go'); }, 480);
  setTimeout(revealCertificate, 700);
}
async function revealCertificate() {
  // the draw resolved in parallel with the animation; if it isn't ready yet, hold here for it
  if (!ripResult && pendingPull) {
    try { const pull = await pendingPull; ripResult = pullToResult(pull); if (pull.cardId && pull.cardId !== '0') Ledger.lastCardId = pull.cardId; }
    catch (e) { toast('Draw failed — ' + (e.shortMessage || e.message || 'is the keeper running?')); closeRip(); return; }
  }
  if (!ripResult) { closeRip(); return; }
  ripState = 'revealed';
  const res = ripResult, rc = RARITY_COLOR[res.rarity];
  if (window.Ledger) Ledger.addCard(res); // (no-op in live mode — the card lives in the contract)
  zone.classList.add('hidden');
  $('ripGlow').classList.remove('on');
  // the ritual clip's job is done — fade it out so the reward stands alone
  overlay.classList.remove('video-mode');
  ripVideo.classList.add('faded');
  setTimeout(() => ripVideo.classList.add('hidden'), 450);

  if (['bluechip', 'whale', 'charter', 'bell'].includes(res.rarity)) {
    const rays = $('ripRays');
    rays.style.setProperty('--ray-color', hexToRgba(rc, res.rarity === 'bluechip' ? 0.1 : 0.16));
    rays.classList.remove('hidden');
  }
  if (res.rarity === 'charter' || res.rarity === 'bell') overlay.classList.add('gold-mode');

  // populate the certificate (reflow so the slam animation replays every break)
  const card = $('ripCard');
  card.className = '';
  void card.offsetWidth;
  card.className = `rip-card r-${res.rarity}`;
  $('ripRarityTag').textContent = RARITY_LABEL[res.rarity];
  setCertLogo(res);
  $('ripCompany').textContent = res.company;
  $('ripShares').textContent = res.sharesText;
  $('ripValue').textContent = '$' + fmt(res.value);
  $('ripSerial').textContent = 'NO. A ' + String(Math.floor(rand(1, 9999999))).padStart(7, '0');
  $('ripSub').textContent = res.rarity === 'bell'
    ? 'the entire on-chain pot — delivered to your wallet'
    : 'delivered to your wallet as real tokenized stock';
  $('ripCardZone').classList.remove('hidden');

  // drama per rarity
  revealSound(res.rarity);
  const cxr = innerWidth / 2, cyr = innerHeight / 2;
  if (res.rarity === 'bluechip') {
    document.body.classList.add('shake-sm');
    burst(cxr, cyr, RARITY_CONF.bluechip, 70, 12);
  } else if (res.rarity === 'whale') {
    document.body.classList.add('shake-lg');
    burst(cxr, cyr, RARITY_CONF.whale, 130, 15);
    setTimeout(() => burst(cxr * 0.4, cyr * 0.7, RARITY_CONF.whale, 60, 12), 250);
    setTimeout(() => burst(cxr * 1.6, cyr * 0.7, RARITY_CONF.whale, 60, 12), 400);
  } else if (res.rarity === 'charter' || res.rarity === 'bell') {
    document.body.classList.add('shake-lg');
    burst(cxr, cyr, RARITY_CONF[res.rarity], 150, 17);
    // ticker-tape rain from the top, like the floor of the exchange
    setTimeout(() => burst(cxr * 0.5, -20, TAPE_CONF, 90, 7, true), 200);
    setTimeout(() => burst(cxr * 1.5, -20, TAPE_CONF, 90, 7, true), 380);
    setTimeout(() => burst(cxr, -20, TAPE_CONF, 120, 8, true), 560);
    if (res.rarity === 'bell') {
      setTimeout(() => burst(cxr * 0.3, cyr * 0.5, GOLD_CONF, 90, 14), 300);
      setTimeout(() => burst(cxr * 1.7, cyr * 0.5, GOLD_CONF, 90, 14), 500);
      jackpot = 100; renderJackpot();   // pool resets to base when the Bell is rung
    }
  }
  setTimeout(() => document.body.classList.remove('shake-sm', 'shake-lg'), 700);

  addFeedItem({ user: 'you', tier: ripTier, res }, true);
  setTimeout(() => {
    $('ripActions').classList.remove('hidden');
    if ($('ripShareRow')) $('ripShareRow').classList.remove('hidden');
    $('ripAgainBtn').textContent = `Rip another — $${TIERS[ripTier].price}`;
    // sell-back straight from the reveal — value-tiered rate (90/92/95%)
    const sb = $('ripSellBtn');
    if (sb) {
      const sellable = window.Ledger && res.rarity !== 'bell' && STOCKS[res.ticker];
      sb.classList.toggle('hidden', !sellable);
      if (sellable) {
        sb.textContent = `Sell back · ${usdMoney(res.value * sellRate(res.value))}`;
        sb.onclick = () => { Ledger.instantSell(); closeRip(); };
      }
    }
  }, 750);
}
/* real stock logos on the certificate — CDN primary, second CDN fallback, ticker text last resort */
const LOGO_PRIMARY = t => `https://cdn.jsdelivr.net/gh/nvstly/icons@main/ticker_icons/${t}.png`;
const LOGO_FALLBACK = t => `https://financialmodelingprep.com/image-stock/${t}.png`;
function setCertLogo(res) {
  const img = $('ripLogo'), txt = $('ripTickerText');
  if (res.rarity === 'bell' || !STOCKS[res.ticker]) {
    img.style.display = 'none'; txt.style.display = '';
    txt.textContent = res.rarity === 'bell' ? '🔔' : res.ticker;
    return;
  }
  txt.style.display = 'none'; img.style.display = '';
  img.dataset.stage = '0'; img.dataset.t = res.ticker;
  img.onerror = () => {
    if (img.dataset.stage === '0') { img.dataset.stage = '1'; img.src = LOGO_FALLBACK(img.dataset.t); }
    else { img.style.display = 'none'; txt.style.display = ''; txt.textContent = img.dataset.t; }
  };
  img.src = LOGO_PRIMARY(res.ticker);
}

function closeRip() {
  overlay.classList.add('hidden');
  overlay.classList.remove('gold-mode', 'video-mode');
  ripState = 'idle';
  clearInterval(ritualMon);
  try { ripVideo.pause(); } catch (e) {}
  try { ripLoop.pause(); } catch (e) {}
  ripLoop.classList.add('hidden');
}
$('ripAgainBtn').onclick = () => openRip(ripTier);
$('ripCloseBtn').onclick = $('ripX').onclick = closeRip;
if ($('ripShareBtn')) $('ripShareBtn').onclick = () => shareCard(ripResult);

/* ═══════════ SHARE YOUR PULL → X (Twitter Card) ═══════════
   Renders the pull to a landscape PNG, POSTs it to the backend which hosts a small
   OG/Twitter-Card page, then opens the X composer with that link — so the tweet UNFURLS
   into a rich image card and the user just clicks Post. (The link must be public for X's
   crawler to reach it — set SHARE_BASE_URL on the backend; localhost falls back to text.) */
async function shareCard(res) {
  if (!res) { toast('Rip a pack first!'); return; }
  const isBell = res.rarity === 'bell';
  const tk = isBell ? 'THE BELL' : res.ticker;
  const label = isBell ? 'THE BELL 🔔 — the whole pot' : `${tk} (${RARITY_LABEL[res.rarity]}) worth $${fmt(res.value)}`;
  const text = `Just pulled ${label} on $PACKS! 🎴📈\n\n@stockpacks — rip packs, pull REAL tokenized stocks on Robinhood Chain.`;
  const btn = $('ripShareBtn'); const old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = 'Building your card…'; }
  let shareUrl = null;
  try {
    if (window.API) {
      if (!API.online) { try { await API.health(); } catch (e) {} }
      const img = renderShareCardImage(res);                       // landscape 1200×630 dataURL
      const r = await API.share({ pngDataUrl: img, ticker: tk, rarity: res.rarity, value: res.value, company: res.company, shares: res.sharesText });
      if (r && r.url && r.public) shareUrl = r.url;                 // only attach if X can actually reach it
      else if (r && r.url && !r.public && !window._shareLocalWarned) { window._shareLocalWarned = 1; console.info('[share] link is not public — set SHARE_BASE_URL on the backend so the image card unfurls on X. link:', r.url); }
    }
  } catch (e) { /* fall back to a text-only tweet */ }
  window.open('https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) + (shareUrl ? '&url=' + encodeURIComponent(shareUrl) : ''), '_blank', 'noopener');
  if (btn) { btn.disabled = false; btn.innerHTML = old; }
}

/* draw a shareable 1200×630 (Twitter summary_large_image) card with canvas primitives only */
function renderShareCardImage(res) {
  const W = 1200, H = 630, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); const rc = RARITY_COLOR[res.rarity] || '#d9a83f', isBell = res.rarity === 'bell';
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#161311'); g.addColorStop(1, '#0a0908'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  const rg = x.createRadialGradient(W / 2, H / 2, 30, W / 2, H / 2, 620); rg.addColorStop(0, hexToRgba(rc, 0.20)); rg.addColorStop(1, 'transparent'); x.fillStyle = rg; x.fillRect(0, 0, W, H);
  x.strokeStyle = 'rgba(214,154,58,.5)'; x.lineWidth = 3; x.strokeRect(34, 34, W - 68, H - 68);
  x.strokeStyle = hexToRgba(rc, 0.45); x.lineWidth = 1; x.strokeRect(46, 46, W - 92, H - 92);
  const T = (s, cx, y, font, color, ls) => { x.font = font; x.fillStyle = color; x.textAlign = 'center'; x.letterSpacing = (ls || 0) + 'px'; x.fillText(s, cx, y); x.letterSpacing = '0px'; };
  T('$PACKS', W / 2, 92, '800 50px Inter, sans-serif', '#f0c657', 2);
  T('STOCK CERTIFICATE', W / 2, 126, '700 17px Inter, sans-serif', 'rgba(240,230,200,.55)', 7);
  const pill = RARITY_LABEL[res.rarity]; x.font = '800 22px Inter, sans-serif';
  const pw = x.measureText(pill).width + 46;
  x.fillStyle = hexToRgba(rc, 0.18); x.strokeStyle = rc; x.lineWidth = 2; roundRect(x, W / 2 - pw / 2, 168, pw, 44, 22); x.fill(); x.stroke();
  T(pill, W / 2, 197, '800 22px Inter, sans-serif', rc, 2);
  x.strokeStyle = 'rgba(255,255,255,.10)'; x.lineWidth = 1; x.beginPath(); x.moveTo(600, 280); x.lineTo(600, 520); x.stroke();
  x.beginPath(); x.arc(360, 385, 100, 0, Math.PI * 2); x.fillStyle = 'rgba(0,0,0,.35)'; x.fill(); x.lineWidth = 4; x.strokeStyle = rc; x.stroke();
  T(isBell ? '🔔' : res.ticker, 360, isBell ? 420 : 402, isBell ? '96px Inter, sans-serif' : '800 58px Inter, sans-serif', '#fff', 0);
  T(res.company || res.ticker, 360, 528, '600 25px Inter, sans-serif', 'rgba(255,255,255,.75)', 0);
  T('WORTH', 840, 322, '700 20px Inter, sans-serif', 'rgba(255,255,255,.5)', 6);
  T('$' + fmt(res.value), 840, 425, '800 92px Inter, sans-serif', '#7ee0a8', 0);
  T(res.sharesText || '', 840, 478, '600 23px Inter, sans-serif', 'rgba(255,255,255,.6)', 1);
  T('rip packs · pull REAL tokenized stocks · @stockpacks', W / 2, 588, '600 24px Inter, sans-serif', 'rgba(240,230,200,.72)', 1);
  return c.toDataURL('image/png');
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
overlay.addEventListener('click', e => {
  if (e.target.closest('button')) return;
  if (ripState === 'ready') { startRip(); return; }               // click anywhere breaks the seal
  if (ripState === 'awaittap') { endRitual(); return; }            // the TAP TO REVEAL moment
  if (ripState === 'playing') {                                    // click during playback
    const c = clipFor(ripTier);
    if (c && c.tapReveal) { try { ripVideo.currentTime = c.stop; } catch (e) {} }
    else endRitual();                                              // non-tap clips: skip straight to reveal
    return;
  }
  if (ripState === 'revealed' && e.target === overlay) closeRip();
});

function hexToRgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ═══════════ THE TAPE ═══════════ */
const HANDLES = ['0x8a…c3f2', 'stonkbreaker', '0x41…9be0', 'waxhands', 'dividenddan', '0xd2…77a1',
  'folioflipper', 'ser_seals', '0x3c…04e8', 'preferredenjoyer', 'vaultwatcher', '0x99…1f3d', 'founderswhale',
  'sealgod', '0x6b…e2a4', 'satsandstocks'];
/* random truncated wallet, e.g. 0x3a…d0fa — practically never repeats, reads real */
function randAddr() {
  const h = n => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return '0x' + h(2) + '…' + h(4);
}
function fakePull() {
  const tierKey = pick(['trenches', 'trenches', 'common', 'common', 'preferred', 'preferred', 'degen', 'degen', 'founders']);
  const w = Math.random();
  let rarity = w < 0.62 ? 'penny' : w < 0.87 ? 'dividend' : w < 0.965 ? 'bluechip' : w < 0.995 ? 'whale' : 'charter';
  const t = TIERS[tierKey];
  let ticker, value;
  if (rarity === 'charter') {
    ticker = pick(POOLS.charter);
    value = tierKey === 'founders' ? 2500 : tierKey === 'degen' ? 1200 : tierKey === 'preferred' ? STOCKS[ticker].price : tierKey === 'trenches' ? 50 : 500;
  } else { ticker = pick(POOLS[rarity]); const [lo, hi] = t.values[rarity]; value = rand(lo, hi); }
  const shares = value / STOCKS[ticker].price;
  return { user: randAddr(), tier: tierKey, res: { rarity, ticker, value, shares } };
}
function addFeedItem(evt, isYou = false) {
  const { user, tier, res } = evt;
  const shares = res.shares ?? (res.value / (STOCKS[res.ticker]?.price || 1));
  const sharesTxt = res.rarity === 'bell' ? 'THE BELL' :
    (shares >= 0.9995 ? shares.toFixed(2) : shares.toFixed(4));
  const el = document.createElement('div');
  el.className = `feed-item r-${res.rarity}`;
  el.innerHTML = `
    <div class="feed-top"><span class="feed-user">${isYou ? '⭐ you' : user}</span><span class="feed-time">just now</span></div>
    <div class="feed-main"><span class="feed-pull">${sharesTxt} ${res.rarity === 'bell' ? 'RUNG' : res.ticker}</span><span class="feed-val">$${fmt(res.value)}</span></div>
    <div class="feed-tier">${TIERS[tier].label} · ${RARITY_LABEL[res.rarity]}</div>`;
  const feed = $('liveFeed');
  feed.prepend(el);
  while (feed.children.length > 30) feed.lastChild.remove();
  jackpot += TIERS[tier].price * 0.03;
  burned += rand(2, 9);
  lastPulls[tier] = { user: isYou ? 'you' : user, value: res.value,
    ticker: res.rarity === 'bell' ? 'THE BELL' : res.ticker, t: Date.now() };
  renderTierLive();
}
function feedLoop() {
  addFeedItem(fakePull());
  setTimeout(feedLoop, rand(1800, 4600));
}

/* ═══════════ MARQUEE ═══════════ */
function renderMarquee() {
  // 16 varied random pulls (fresh every load), each from a different random wallet
  const item = () => {
    const p = fakePull().res;
    const shares = p.value / (STOCKS[p.ticker]?.price || 1);
    const label = p.rarity === 'charter' ? `$${fmtInt(p.value)} ${p.ticker}` : `${shares.toFixed(2)} ${p.ticker}`;
    return `<span>${randAddr()} pulled <b>${label}</b> ($${fmtInt(p.value)})</span>`;
  };
  const html = Array.from({ length: 16 }, item).join('');
  $('marqueeTrack').innerHTML = html + html; // duplicate for a seamless scroll loop
}

/* ═══════════ THE FLOOR ═══════════ */
function renderMarket() {
  if (!$('marketGrid')) return; // The Floor removed
  const listings = [
    { tier: 'trenches', num: 2077, ripped: 34, price: 1.45, seller: 'ser_seals' },
    { tier: 'preferred', num: 217, ripped: 34, price: 31.5, seller: 'waxhands' },
    { tier: 'founders', num: 88, ripped: 34, price: 128.0, seller: '0x6b…e2a4' },
    { tier: 'common', num: 4102, ripped: 34, price: 11.8, seller: 'folioflipper' },
    { tier: 'degen', num: 666, ripped: 34, price: 61.5, seller: 'vaultwatcher' },
  ];
  $('marketGrid').innerHTML = listings.map(l => `
    <div class="market-card">
      <div class="market-pack">${packHTML(l.tier)}</div>
      <div class="m-title">${TIERS[l.tier].label} · Series 01</div>
      <div class="m-sub">#${String(l.num).padStart(4, '0')} / 10,000 · seller ${l.seller}</div>
      <div class="scarcity"><i style="width:${l.ripped}%"></i></div>
      <div class="m-scarcity-label">${l.ripped}% of series already broken — sealed supply only shrinks</div>
      <div class="m-foot">
        <span class="m-price"><span class="usdg-mark">◈</span>${fmt(l.price)}</span>
        <button class="btn btn-ghost m-buy" data-buy>Buy sealed</button>
      </div>
    </div>`).join('');
  $('marketGrid').querySelectorAll('[data-buy]').forEach(b =>
    b.onclick = () => toast('Demo build — The Floor ships with Series 01 contracts'));
}

/* ═══════════ COUNTERS ═══════════ */
function countUp(el, target, dur, prefix = '', suffix = '', decimals = 0) {
  const t0 = performance.now();
  (function step(t) {
    const k = Math.min((t - t0) / dur, 1), eased = 1 - Math.pow(1 - k, 3);
    el.textContent = prefix + (target * eased).toLocaleString('en-US', { maximumFractionDigits: decimals, minimumFractionDigits: decimals }) + suffix;
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}
function renderJackpot() {
  $('jackpotBig').textContent = '$' + fmt(jackpot);
  $('jackpotStrip').textContent = '$' + fmt(jackpot);
}
function tickers() {
  // THE BELL is REAL — polled live from on-chain pack payments (anyone can verify: $100 + 1% of every rip)
  const bellUrl = location.origin + '/bell';
  const pollBell = () => fetch(bellUrl).then(r => r.json()).then(b => { if (b && typeof b.bell === 'number') { jackpot = Math.max(b.bell, 100); renderJackpot(); } }).catch(() => {});
  pollBell(); setInterval(pollBell, 8000);
  // point "Verified on-chain" at the live vault contract's Read tab (where anyone can call bellPool())
  const bv = $('bellVerify');
  if (bv) { const addr = (window.Vault && Vault.addr) || ''; if (addr) bv.href = 'https://robinhoodchain.blockscout.com/address/' + addr + '?tab=read_contract'; }
  setInterval(() => { const bc = $('burnCounter'); if (bc) bc.textContent = fmtInt(burned); }, 2000);
}

/* ═══════════ RAIL / MISC ═══════════ */
function bindUI() {
  // "The Tape" live rail removed for now — no content shift, no toggles
  document.body.classList.remove('rail-open');
  const _rt = $('railToggle'), _ro = $('railOpener');
  if (_rt) _rt.onclick = () => {};
  if (_ro) _ro.onclick = () => {};
  $('soundToggle').onclick = () => {
    soundOn = !soundOn;
    $('soundToggle').textContent = soundOn ? '🔊' : '🔇';
    try { localStorage.setItem('packs.soundChoice', soundOn ? 'on' : 'off'); ac(); } catch (e) {}
  };
  // connectBtn wired to real connectWallet() in ledger.js
  // (.verify is now a real Blockscout link to the live vault — no demo handler needed)
  document.addEventListener('click', e => {
    const rip = e.target.closest('[data-rip]');
    if (rip && !e.target.closest('.rip-overlay')) { openRip(rip.dataset.rip); return; }
    const odds = e.target.closest('[data-odds]');
    if (odds) openOdds(odds.dataset.odds);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeRip(); $('oddsModal').classList.add('hidden'); }
  });
}
/* ═══════════ MOBILE NAV (hamburger → dropdown) ═══════════ */
(function mobileNav() {
  const nav = document.querySelector('.nav'), toggle = document.getElementById('navToggle');
  if (!nav || !toggle) return;
  const close = () => { nav.classList.remove('nav-open'); toggle.setAttribute('aria-expanded', 'false'); };
  toggle.addEventListener('click', () => { const open = nav.classList.toggle('nav-open'); toggle.setAttribute('aria-expanded', open ? 'true' : 'false'); });
  nav.querySelectorAll('.nav-links a').forEach(a => a.addEventListener('click', close));   // tapping a link navigates → close
  document.addEventListener('click', e => { if (nav.classList.contains('nav-open') && !nav.contains(e.target)) close(); });   // tap outside → close
})();

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = msg;
  $('toastZone').appendChild(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3100);
}

/* ═══════════ SUGGESTION BOX (Help page) ═══════════ */
let _sugInit = false, _sugCaptchaId = null;
function loadCaptcha() {
  const q = $('captchaQ'); if (!q) return;
  q.textContent = '…'; _sugCaptchaId = null;
  API.suggestChallenge().then(c => { if (c && c.q) { q.textContent = c.q; _sugCaptchaId = c.id; } else q.textContent = '?'; }).catch(() => { q.textContent = '?'; });
}
function initSuggest() {
  loadCaptcha();                       // fresh question every time the Help page opens
  if (_sugInit) return; _sugInit = true;
  const msg = $('suggestMsg'), count = $('suggestCount'), send = $('suggestSend');
  const out = $('suggestResult'), ans = $('captchaAns'), refresh = $('captchaRefresh');
  if (msg && count) msg.addEventListener('input', () => { count.textContent = msg.value.length; });
  if (refresh) refresh.onclick = () => { if (ans) ans.value = ''; loadCaptcha(); };
  if (send) send.onclick = async () => {
    const text = (msg.value || '').trim();
    out.className = 'sb-msg';
    if (text.length < 4) { out.className = 'sb-msg err'; out.textContent = 'Say a little more first.'; return; }
    if (text.length > 400) { out.className = 'sb-msg err'; out.textContent = 'Keep it under 400 characters.'; return; }
    if (!_sugCaptchaId || !(ans.value || '').trim()) { out.className = 'sb-msg err'; out.textContent = 'Answer the quick check first.'; return; }
    send.disabled = true; out.className = 'sb-msg'; out.textContent = 'Sending…';
    try {
      const r = await API.suggest({ message: text, captchaId: _sugCaptchaId, captchaAnswer: ans.value.trim() });
      if (r && r.ok) {
        out.className = 'sb-msg ok'; out.textContent = '✓ Sent — thank you! We read every one.';
        msg.value = ''; if (count) count.textContent = '0'; ans.value = ''; loadCaptcha();
      } else {
        out.className = 'sb-msg err'; out.textContent = (r && r.error) || 'Could not send — try again.';
        ans.value = ''; loadCaptcha();     // rotate the captcha after any failure
      }
    } catch (e) { out.className = 'sb-msg err'; out.textContent = 'Network error — try again.'; }
    send.disabled = false;
  };
}
window.initSuggest = initSuggest;

/* ═══════════ BOOT ═══════════ */
renderHeroPack();
renderTiers();
renderMarket();
renderMarquee();
renderJackpot();
bindUI();
tickers();
/* hero stats are SERVER-AUTHORITATIVE — real totals from sqlite, bumped by the keeper
   once per filled rip. Animated on first load, then ticked up as new rips land. */
let _heroStats = { packsRipped: 0, stockPaid: 0 };
function pollHeroStats(first) {
  fetch(location.origin + '/stats').then(r => r.json()).then(s => {
    if (!s || typeof s.packsRipped !== 'number' || typeof s.stockPaid !== 'number') return;
    if (first) {
      countUp($('statRipped'), s.packsRipped, 1800);
      countUp($('statPaid'), s.stockPaid, 1800, '$', '', 2);
    } else {
      if (s.packsRipped > _heroStats.packsRipped) $('statRipped').textContent = s.packsRipped.toLocaleString('en-US');
      if (s.stockPaid > _heroStats.stockPaid) $('statPaid').textContent = '$' + s.stockPaid.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    _heroStats = s;
  }).catch(() => {});
}
pollHeroStats(true); setInterval(() => pollHeroStats(false), 8000);

/* site-wide announcement banner — server-driven (/announce), reaches every open tab in ~8s.
   Dismissing hides THAT message only; a new message re-opens the banner for everyone. */
let _lastAnnounce = '';
function syncAnnounceOffset() {                     // banner + nav are both sticky — stack the nav under the banner
  const bar = document.getElementById('announceBar'), nav = document.querySelector('.nav');
  if (nav) nav.style.top = bar ? bar.offsetHeight + 'px' : '';
}
window.addEventListener('resize', syncAnnounceOffset);
function pollAnnounce() {
  fetch(location.origin + '/announce').then(r => r.json()).then(a => {
    const msg = ((a && a.msg) || '').trim();
    let bar = document.getElementById('announceBar');
    if (!msg) { if (bar) bar.remove(); _lastAnnounce = ''; syncAnnounceOffset(); return; }
    if (msg === _lastAnnounce) return;              // already shown (or user dismissed this one)
    _lastAnnounce = msg;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'announceBar'; bar.className = 'announce-bar';
      const txt = document.createElement('span'); txt.className = 'ab-txt';
      const x = document.createElement('button'); x.className = 'ab-x'; x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Dismiss');
      x.onclick = () => { bar.remove(); syncAnnounceOffset(); };  // dismiss — same msg won't re-show, a new one will
      bar.appendChild(txt); bar.appendChild(x);
      document.body.prepend(bar);
    }
    bar.querySelector('.ab-txt').textContent = '📢 ' + msg;   // textContent — no HTML injection
    syncAnnounceOffset();
  }).catch(() => {});
}
pollAnnounce(); setInterval(pollAnnounce, 8000);

/* 🍀 manual luck-boost popup — server comp granted via backend/boost.mjs. The connected
   wallet polls /boost/<addr>; on activation: toast + a live countdown pill. Real odds are
   applied server-side in the keeper — this is display only. */
let _boostUntil = 0, _boostTick = null;
function renderLuckPill() {
  let pill = document.getElementById('luckPill');
  const left = _boostUntil - Date.now();
  if (left <= 0) {
    if (pill) pill.remove();
    if (_boostTick) { clearInterval(_boostTick); _boostTick = null; }
    if (window._manualBoostNow) { window._manualBoostNow = 0; if (typeof updateBoostBadge === 'function') updateBoostBadge(); }  // ⚡ badge off at expiry
    return;
  }
  if (!pill) { pill = document.createElement('div'); pill.id = 'luckPill'; pill.className = 'luck-pill'; document.body.appendChild(pill); }
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
  pill.textContent = `🍀 +10% Luck (Current 96% RTP) · ${mm}:${String(ss).padStart(2, '0')}`;
  window._manualBoostNow = 0.10;
  if (typeof updateBoostBadge === 'function') updateBoostBadge();   // light the nav ⚡ badge too
}
function pollBoost() {
  const w = window.Ledger && Ledger.wallet; if (!w) return;
  fetch(location.origin + '/boost/' + w).then(r => r.json()).then(b => {
    const until = (b && b.boost > 0 && b.until) || 0;
    const wasOff = _boostUntil <= Date.now();
    _boostUntil = until;
    if (until > Date.now() && wasOff) {
      const mins = Math.max(1, Math.round((until - Date.now()) / 60000));
      toast(`🍀 +10% Luck activated (Current 96% RTP) — boosted pulls for ${mins} min!`);
      if (!_boostTick) _boostTick = setInterval(renderLuckPill, 1000);
    }
    renderLuckPill();
  }).catch(() => {});
}
pollBoost(); setInterval(pollBoost, 8000);
// trickle the first live pulls in one at a time over several seconds — never all at once
(function seed() { let d = rand(400, 900); for (let i = 0; i < 6; i++) { setTimeout(() => addFeedItem(fakePull()), d); d += rand(700, 1800); } })();
feedLoop();

/* deep-link: #odds=<tier> opens the odds modal */
if (location.hash.startsWith("#odds=")) { const _k = location.hash.slice(6); if (TIERS[_k]) window.addEventListener("load", () => setTimeout(() => openOdds(_k), 250)); }

/* CA chip — copy the contract address (fill #caText when the token deploys) */
(function () {
  const c = $('caChip'); if (!c) return;
  c.onclick = () => { const t = ($('caText') && $('caText').textContent || '').trim(); if (!t || /^X+$/.test(t)) { toast('CA drops at $PACKS launch'); return; } try { navigator.clipboard.writeText(t); toast('CA copied'); } catch (e) {} };
})();

/* entrance sound gate — one click unlocks the browser's AudioContext so the ritual sounds
   actually play (browsers block audio until a user gesture). Remembers the choice. */
function syncSoundToggle() { const b = $('soundToggle'); if (b) b.textContent = soundOn ? '🔊' : '🔇'; }
(function soundGate() {
  const saved = localStorage.getItem('packs.soundChoice');
  if (saved) { soundOn = saved === 'on'; syncSoundToggle(); if (soundOn) { const unlock = () => { try { ac(); } catch (e) {} document.removeEventListener('pointerdown', unlock); }; document.addEventListener('pointerdown', unlock, { once: true }); } return; }
  const el = document.createElement('div');
  el.className = 'sound-gate';
  el.innerHTML = `<div class="sg-card">
    <div class="sg-logo">◆</div>
    <div class="sg-title">Welcome to PACKS</div>
    <div class="sg-sub">Rip packs, pull real tokenized stocks. The rip rituals hit best with sound on.</div>
    <div class="sg-actions">
      <button class="btn btn-gold" type="button" data-snd="on">🔊 Enter with sound</button>
      <button class="btn btn-ghost" type="button" data-snd="off">Enter muted</button>
    </div></div>`;
  document.body.appendChild(el);
  el.querySelectorAll('[data-snd]').forEach(b => b.onclick = () => {
    soundOn = b.dataset.snd === 'on';
    try { localStorage.setItem('packs.soundChoice', soundOn ? 'on' : 'off'); } catch (e) {}
    try { ac(); } catch (e) {}          // unlock audio on this gesture
    syncSoundToggle();
    el.classList.add('closing');
    setTimeout(() => el.remove(), 350);
  });
})();

/* dismissible $PACKS tip bar — stays closed once dismissed */
(function () {
  const bar = $('tipBar'); if (!bar) return;
  if (localStorage.getItem('packs.tipDismissed') === '1') { bar.classList.add('hidden'); return; }
  const close = $('tipClose');
  if (close) close.onclick = () => { bar.classList.add('hidden'); try { localStorage.setItem('packs.tipDismissed', '1'); } catch (e) {} };
})();
