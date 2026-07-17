/* solvency + keeper-state audit for the current vault */
import { ethers } from 'ethers';
import fs from 'node:fs';

const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split('\n').filter(l => l.includes('=')).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const p = new ethers.JsonRpcProvider(env.QUICKNODE_RPC || env.RPC_URL, { chainId: 4663, name: 'rh' });
const abi = JSON.parse(fs.readFileSync('vault.abi.json'));
const V = new ethers.Contract(env.VAULT_ADDRESS, abi, p);
const usdg = new ethers.Contract(env.USDG_ADDRESS, ['function balanceOf(address) view returns (uint256)'], p);
const f = n => (Number(n) / 1e6).toFixed(2);

const [bal, float, bell, claim, next] = await Promise.all([
  usdg.balanceOf(env.VAULT_ADDRESS), V.houseFloat(), V.bellPool(), V.totalClaimable(), V.nextRequestId(),
]);
console.log('vault USDG balance :', f(bal));
console.log('houseFloat         :', f(float));
console.log('bellPool           :', f(bell));
console.log('totalClaimable     :', f(claim));
console.log('nextRequestId      :', Number(next));
// pending requests (status 1) in the recent tail
let pending = 0;
for (let i = Math.max(1, Number(next) - 50); i < Number(next); i++) {
  const r = await V.requests(i);
  if (Number(r.status) === 1) { pending++; console.log('  PENDING req', i, 'user', r.user); }
}
console.log('pending unfilled   :', pending);
console.log('keeper cursor      :', JSON.parse(fs.readFileSync('keeper-state.json', 'utf8')).minUnfilled);
console.log('treasury ETH       :', ethers.formatEther(await p.getBalance(env.TREASURY_ADDRESS)));
console.log('treasury USDG      :', f(await usdg.balanceOf(env.TREASURY_ADDRESS)));
