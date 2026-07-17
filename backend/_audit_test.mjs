/* Security regression tests for the Phase-1 fixes. Run: node _audit_test.mjs */
import './env.mjs';
import { DB } from './db.mjs';

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗ FAIL:', name); } };

console.log('\n── C1: atomic payment claim (replay-race) ──');
{
  const h = '0x' + 'a'.repeat(64);
  DB.releaseDeposit(h); // clean slate
  // fire many "concurrent" claims of the SAME hash — exactly one may win
  const results = await Promise.all(Array.from({ length: 50 }, () => Promise.resolve().then(() => DB.claimDeposit(h))));
  const wins = results.filter(Boolean).length;
  ok('exactly ONE of 50 concurrent claims succeeds (was N → drain)', wins === 1);
  ok('a second claim of the same hash fails', DB.claimDeposit(h) === false);
  DB.releaseDeposit(h);
  ok('after release, the hash can be claimed again (valid retry works)', DB.claimDeposit(h) === true);
  DB.releaseDeposit(h);
  ok('two DIFFERENT hashes both claim independently',
    DB.claimDeposit('0x' + 'b'.repeat(64)) === true && DB.claimDeposit('0x' + 'c'.repeat(64)) === true);
  DB.releaseDeposit('0x' + 'b'.repeat(64)); DB.releaseDeposit('0x' + 'c'.repeat(64));
}

console.log('\n── stats are server-side (read-only check) ──');
{
  ok('stats seeded at/above the launch floor', DB.stats().packsRipped >= 104 && DB.stats().stockPaid >= 1318.42);
}

console.log(`\nRESULT: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
