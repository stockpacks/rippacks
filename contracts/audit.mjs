import { ethers } from 'ethers';
import fs from 'node:fs';
const env = Object.fromEntries(fs.readFileSync('../backend/.env','utf8').split('\n').filter(l=>l.includes('=')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
const p = new ethers.JsonRpcProvider(env.RPC_URL,{chainId:4663,name:'rh'});
const abi = JSON.parse(fs.readFileSync('out/PacksVault.abi.json'));
const V='0xaa74a014B2c1c1e5e405d671a731fe5Eb7C4C86f';
const v = new ethers.Contract(V, abi, p);
const USER='0x298cd3De9f21178b5e51113c864777872be11505';
const PRICES=[1,10,25,50,100,1000]; const STAT=['none','HELD','SOLD','WITHDRAWN'];
const b8t = h => h==='0x0000000000000000'?'🔔':Buffer.from(h.slice(2),'hex').toString().replace(/\0+$/,'');

const next = Number(await v.nextRequestId());
let paidIn=0;
console.log('── REQUESTS (money IN) ──');
for(let i=1;i<next;i++){const r=await v.requests(i); paidIn+=PRICES[Number(r.tier)]; console.log(`  req ${i}: tier ${r.tier} = $${PRICES[Number(r.tier)]} paid  [${STAT[Number(r.status)]}]`);}
console.log('  TOTAL paid in: $'+paidIn);

console.log('\n── CARDS (drawn) ──');
const START=11573679, latest=await p.getBlockNumber();
const iface=new ethers.Interface(abi);
const PULLED=ethers.id('PullFilled(uint256,address,uint256,bytes8,uint96,uint8)');
let logs=[]; for(let f=START;f<=latest;f+=9000){const to=Math.min(f+8999,latest); logs.push(...await p.getLogs({address:V,topics:[PULLED],fromBlock:f,toBlock:to}).catch(()=>[]));}
let drawnValue=0;
for(const log of logs){const d=iface.parseLog(log); const cid=d.args.cardId.toString(); const val=Number(d.args.valueUSDG)/1e6; drawnValue+=val;
  let status='cash'; if(cid!=='0'){const c=await v.cards(cid); status=STAT[Number(c.status)];}
  console.log(`  card ${cid.padStart(2)}: ${b8t(d.args.ticker).padEnd(6)} $${val.toFixed(2).padStart(8)}  [${status}]`);}
console.log('  TOTAL drawn value: $'+drawnValue.toFixed(2));

console.log('\n── OUTFLOWS ──');
const SOLD=ethers.id('CardSold(uint256,address,uint256)'), STOCKW=ethers.id('StockWithdrawn(uint256,address,bytes8,uint256,uint256)'), CLAIMED=ethers.id('Claimed(address,uint256)');
async function evs(t){let o=[];for(let f=START;f<=latest;f+=9000){const to=Math.min(f+8999,latest);o.push(...await p.getLogs({address:V,topics:[t],fromBlock:f,toBlock:to}).catch(()=>[]));}return o;}
let sold=0,stockOut=0,claimedOut=0;
for(const l of await evs(SOLD)){const d=iface.parseLog(l); sold+=Number(d.args.credited)/1e6;}
for(const l of await evs(STOCKW)){const d=iface.parseLog(l); const usdgIn=Number(d.args.usdgIn)/1e6, stockOutAmt=Number(d.args.stockOut)/1e18; stockOut+=usdgIn; console.log(`  stock withdraw: $${usdgIn.toFixed(2)} USDG → ${stockOutAmt.toFixed(6)} ${b8t(d.args.ticker)}`);}
for(const l of await evs(CLAIMED)){const d=iface.parseLog(l); claimedOut+=Number(d.args.amount)/1e6; console.log(`  USDG claimed out: $${(Number(d.args.amount)/1e6).toFixed(2)}`);}
console.log(`  sell-back credited to claimable: $${sold.toFixed(2)}`);

console.log('\n── RECONCILE ──');
const usdgC=new ethers.Contract(env.USDG_ADDRESS,['function balanceOf(address) view returns(uint256)'],p);
const bal=Number(await usdgC.balanceOf(V))/1e6;
const claimable=Number(await v.claimable(USER))/1e6;
const totalClaim=Number(await v.totalClaimable())/1e6;
const houseFloat=Number(await v.houseFloat())/1e6;
console.log('  contract USDG balance:', bal.toFixed(2));
console.log('  expected (paidIn - stockOut - claimedOut):', (paidIn-stockOut-claimedOut).toFixed(2), bal.toFixed(2)===(paidIn-stockOut-claimedOut).toFixed(2)?'✓':'⚠ mismatch (or funded externally)');
console.log('  totalClaimable:', totalClaim.toFixed(2), '| your claimable:', claimable.toFixed(2), totalClaim.toFixed(2)===sold.minus?'':(totalClaim.toFixed(2)===(sold-claimedOut).toFixed(2)?'✓':''));
console.log('  houseFloat (withdrawable by owner):', houseFloat.toFixed(2), '=', (bal-totalClaim).toFixed(2), houseFloat.toFixed(2)===(bal-totalClaim).toFixed(2)?'✓':'⚠');
console.log('  SOLVENCY: contract $'+bal.toFixed(2)+' vs claimable owed $'+totalClaim.toFixed(2), bal>=totalClaim?'✓ solvent':'⚠ INSOLVENT');
