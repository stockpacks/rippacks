/* Optional Discord webhook notifier — fire-and-forget and throttled so it never
   blocks a rip, never throws into the caller, and stays under Discord's ~30/min
   webhook limit. Enable by setting DISCORD_WEBHOOK_URL in .env; unset = silently off.
   PACK_NOTIFY_MIN_VALUE (USD) filters pack-open pings (0 = every pack). */
const HOOK = process.env.DISCORD_WEBHOOK_URL || '';
const MIN_VALUE = Number(process.env.PACK_NOTIFY_MIN_VALUE || 0);

const RARITY_EMOJI = { penny: '⚪', dividend: '🟢', bluechip: '🔵', whale: '🟣', charter: '🟡', bell: '🔔' };
const RARITY_COLOR = { penny: 0x9aa0a6, dividend: 0x4fae7d, bluechip: 0x4f8cff, whale: 0x8f6cf0, charter: 0xd9a83f, bell: 0xffd257 };

const queue = [];
let skipped = 0, sending = false, lastSent = 0;
const MIN_GAP = 1300;   // ms between posts (~46/min ceiling, comfortably under 429s)
const MAX_QUEUE = 40;   // cap memory; overflow is counted and summarized on the next post
const short = a => a ? a.slice(0, 6) + '…' + a.slice(-4) : 'anon';

function enqueue(payload) {
  if (!HOOK) return;
  if (queue.length >= MAX_QUEUE) { queue.shift(); skipped++; }
  queue.push(payload);
  pump();
}
async function pump() {
  if (sending || !queue.length) return;
  sending = true;
  try {
    while (queue.length) {
      const wait = MIN_GAP - (Date.now() - lastSent);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      const payload = queue.shift();
      if (skipped && !queue.length) { payload.content = (payload.content ? payload.content + ' ' : '') + `_(+${skipped} more not shown)_`; skipped = 0; }
      lastSent = Date.now();
      try {
        const res = await fetch(HOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (res.status === 429) { const j = await res.json().catch(() => ({})); queue.unshift(payload); await new Promise(r => setTimeout(r, (j.retry_after ? j.retry_after * 1000 : 2000) + 250)); }
      } catch (e) { /* network hiccup — drop this one, keep draining */ }
    }
  } finally { sending = false; }
}

export const Notify = {
  enabled() { return !!HOOK; },
  /* one ping per filled pack (called from the keeper) */
  pack({ user, tier, rarity, ticker, value, boost, txHash }) {
    if (!HOOK || (value || 0) < MIN_VALUE) return;
    const isBell = rarity === 'bell';
    const head = isBell ? '🔔 **THE BELL WAS RUNG** 🔔' : `${RARITY_EMOJI[rarity] || '⚪'} ${rarity.toUpperCase()}`;
    const title = isBell ? `${short(user)} rang The Bell — took the whole pot` : `${head} · $${(value || 0).toFixed(2)}${ticker ? ' ' + ticker : ''}`;
    enqueue({ embeds: [{
      title,
      color: RARITY_COLOR[rarity] || 0x9aa0a6,
      description: `**${tier}** pack · ${short(user)}${boost ? ` · boost +${Math.round(boost * 100)}%` : ''}`,
      ...(txHash ? { url: `https://robinhoodchain.blockscout.com/tx/${txHash}` } : {}),
    }] });
  },
  /* health-monitor alert (called from monitor.mjs). level: critical | warning | recovered | info */
  alert({ level, title, detail }) {
    if (!HOOK) return;
    const meta = {
      critical: { c: 0xe23b3b, i: '🚨', ping: true },
      warning: { c: 0xe2a23b, i: '⚠️', ping: false },
      recovered: { c: 0x4fae7d, i: '✅', ping: false },
      info: { c: 0x5865f2, i: 'ℹ️', ping: false },
    }[level] || { c: 0x9aa0a6, i: '•', ping: false };
    enqueue({
      ...(meta.ping ? { content: '@here' } : {}),
      embeds: [{ title: `${meta.i} ${title}`, color: meta.c, description: (detail || '').slice(0, 1500) }],
    });
  },
  /* one ping per suggestion (called from /suggest) */
  suggestion({ message, wallet, ip }) {
    if (!HOOK) return;
    enqueue({ embeds: [{
      title: '💡 New suggestion',
      color: 0xffd257,
      description: (message || '').slice(0, 1000),
      footer: { text: (wallet ? short(wallet) : 'anon') + (ip ? ` · ${ip}` : '') },
    }] });
  },
};
