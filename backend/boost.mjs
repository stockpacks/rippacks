/* Manual luck-boost comps — grant a wallet the max +10% luck (≈96% RTP) for N minutes.
   Real odds: the keeper reads boosts.json on every fill. The wallet's page polls /boost/<addr>
   and pops a 🍀 notification live. No restart needed.
   Usage:  node boost.mjs 0xWALLET 5        +10% luck for 5 minutes
           node boost.mjs 0xWALLET --off    end it now
           node boost.mjs                   list active boosts */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'boosts.json');
const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return {}; } };
const save = m => fs.writeFileSync(FILE, JSON.stringify(m, null, 2));

const [addr, arg] = process.argv.slice(2);

if (!addr) {
  const m = load(); const now = Date.now();
  const live = Object.entries(m).filter(([, e]) => e.until > now);
  if (!live.length) { console.log('no active boosts'); process.exit(0); }
  for (const [a, e] of live) console.log(`${a} → +${(e.boost * 100).toFixed(0)}% luck, ${Math.ceil((e.until - now) / 60000)} min left`);
  process.exit(0);
}
if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) { console.log('usage: node boost.mjs 0xWALLET [minutes|--off]'); process.exit(1); }

const m = load();
const key = addr.toLowerCase();
if (arg === '--off') {
  delete m[key]; save(m);
  console.log(`✅ boost ended for ${addr} — their 🍀 disappears within ~10s`);
} else {
  const mins = Math.max(1, parseInt(arg || '5', 10) || 5);
  m[key] = { boost: 0.10, until: Date.now() + mins * 60000 };
  save(m);
  console.log(`🍀 +10% luck (≈96% RTP) LIVE for ${addr} — ${mins} min. Their screen pops the notification within ~10s.`);
}
