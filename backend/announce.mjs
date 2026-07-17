/* Site-wide announcement banner — writes announce.json, which /announce serves and
   every open tab polls (~8s). No restart needed. Auto-expires (default 30 min).
   Usage:  node announce.mjs "Update in 5 minutes!"        banner for 30 min
           node announce.mjs "Update in 5 minutes!" 10     banner for 10 min
           node announce.mjs --clear                       take it down now */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(HERE, 'announce.json');
const args = process.argv.slice(2);

// a purely numeric last arg = duration in minutes (default 30)
let mins = 30;
if (args.length > 1 && /^\d+$/.test(args[args.length - 1])) mins = Math.max(1, parseInt(args.pop(), 10));
const arg = args.join(' ').trim();

if (!arg) { console.log('usage: node announce.mjs "message" [minutes]   |   node announce.mjs --clear'); process.exit(1); }
if (arg === '--clear') {
  fs.writeFileSync(FILE, JSON.stringify({ msg: '', ts: Date.now() }));
  console.log('✅ announcement cleared — banners disappear within ~10s');
} else {
  const msg = arg.slice(0, 200);
  fs.writeFileSync(FILE, JSON.stringify({ msg, ts: Date.now(), ttlMs: mins * 60000 }));
  console.log(`✅ announcing: "${msg}" — live everywhere in ~10s, auto-expires in ${mins} min`);
}
