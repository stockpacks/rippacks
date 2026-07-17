/* one-shot audit: every StockWithdrawn on the current vault — card value vs USDG swapped vs fee kept */
import { ethers } from 'ethers';
import fs from 'node:fs';

const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split('\n').filter(l => l.includes('=')).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const p = new ethers.JsonRpcProvider(env.QUICKNODE_RPC || env.RPC_URL, { chainId: 4663, name: 'rh' });
const abi = JSON.parse(fs.readFileSync('vault.abi.json'));
const V = new ethers.Contract(env.VAULT_ADDRESS, abi, p);
const from = Number(env.VAULT_DEPLOY_BLOCK);

const tip = await p.getBlockNumber();
async function scan(filter) {
  const out = [];
  for (let a = from; a <= tip; a += 9999) out.push(...await V.queryFilter(filter, a, Math.min(a + 9998, tip)));
  return out;
}
console.log(`scanning blocks ${from}..${tip} (${tip - from} blocks)`);
const wd = await scan(V.filters.StockWithdrawn());
const pf = await scan(V.filters.PullFilled());
const cardVal = {};
for (const e of pf) cardVal[e.args.cardId.toString()] = Number(e.args.valueUSDG) / 1e6;

console.log('StockWithdrawn events:', wd.length);
let totVal = 0, totIn = 0;
const byTx = {};
for (const e of wd) {
  const id = e.args.cardId.toString(), val = cardVal[id] ?? null;
  const usdgIn = Number(e.args.usdgIn) / 1e6;
  const tick = Buffer.from(e.args.ticker.slice(2), 'hex').toString().replace(/[^A-Z]/g, '');
  const feePct = val ? ((1 - usdgIn / val) * 100).toFixed(2) : '?';
  totVal += val || 0; totIn += usdgIn;
  byTx[e.transactionHash] = (byTx[e.transactionHash] || 0) + 1;
  console.log(`card ${id} ${tick.padEnd(5)} value $${val} -> swapped $${usdgIn.toFixed(4)} | fee kept ${feePct}% | ${e.transactionHash.slice(0, 12)} blk ${e.blockNumber}`);
}
if (wd.length) {
  console.log(`TOTALS: value $${totVal.toFixed(2)} -> swaps $${totIn.toFixed(2)} -> house kept $${(totVal - totIn).toFixed(2)} (${((1 - totIn / totVal) * 100).toFixed(2)}%)`);
  console.log('cards per tx:', Object.values(byTx).join(', '));
}
console.log('totalStockPaidOut:', Number(await V.totalStockPaidOut()) / 1e6);
