import solc from 'solc';
import fs from 'node:fs';
const source = fs.readFileSync('src/PacksVault.sol', 'utf8');
const input = {
  language: 'Solidity',
  sources: { 'PacksVault.sol': { content: source } },
  settings: { viaIR: true, optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errs = (out.errors || []).filter(e => e.severity === 'error');
const warns = (out.errors || []).filter(e => e.severity === 'warning');
if (errs.length) { console.log('❌ ERRORS:'); errs.forEach(e => console.log(e.formattedMessage)); process.exit(1); }
warns.forEach(w => console.log('⚠ ', w.formattedMessage.split('\n')[0]));
const c = out.contracts['PacksVault.sol']['PacksVault'];
fs.mkdirSync('out', { recursive: true });
fs.writeFileSync('out/PacksVault.abi.json', JSON.stringify(c.abi, null, 2));
fs.writeFileSync('out/PacksVault.bin', c.evm.bytecode.object);
console.log('✅ compiled. bytecode size:', c.evm.bytecode.object.length / 2, 'bytes; abi methods:', c.abi.filter(x=>x.type==='function').length);
