import { ethers } from 'ethers';
import fs from 'node:fs';
const env = Object.fromEntries(fs.readFileSync('../backend/.env','utf8').split('\n').filter(l=>l.includes('=')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
const p = new ethers.JsonRpcProvider(env.RPC_URL,{chainId:4663,name:'rh'});
const abi = JSON.parse(fs.readFileSync('out/PacksVault.abi.json'));
const V='0xaa74a014B2c1c1e5e405d671a731fe5Eb7C4C86f';
const v = new ethers.Contract(V, abi, p);
const nextReq = await v.nextRequestId();
console.log('nextRequestId:', nextReq.toString(), '(so', (nextReq-1n).toString(), 'pack(s) opened)');
for (let i=1n; i<nextReq; i++){ const r=await v.requests(i); console.log(`  req ${i}: user ${r.user.slice(0,8)}… tier ${r.tier} status ${r.status} (1=pending,2=filled)`); }
// scan events since deploy
const START=11573679, latest=await p.getBlockNumber();
const OPENED=ethers.id('PackOpened(uint256,address,uint8,uint256)'), FILLED=ethers.id('PullFilled(uint256,address,uint256,bytes8,uint96,uint8)');
let opened=0, filled=0;
for(let f=START; f<=latest; f+=9000){const to=Math.min(f+8999,latest);
  opened+=(await p.getLogs({address:V,topics:[OPENED],fromBlock:f,toBlock:to}).catch(()=>[])).length;
  filled+=(await p.getLogs({address:V,topics:[FILLED],fromBlock:f,toBlock:to}).catch(()=>[])).length;}
console.log('PackOpened events:', opened, '| PullFilled events:', filled);
console.log('contract USDG balance:', ethers.formatUnits(await new ethers.Contract(env.USDG_ADDRESS,['function balanceOf(address) view returns(uint256)'],p).balanceOf(V),6));
