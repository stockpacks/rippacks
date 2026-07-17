import { ethers } from 'ethers';
const p = new ethers.JsonRpcProvider((process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com'), { chainId: 4663, name: 'rh' });
const PM = '0x8366a39CC670B4001A1121B8F6A443A643e40951';
const STATEVIEW = '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b';
const TOK = { USDG:'0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', WETH:'0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
  NVDA:'0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', TSLA:'0x322F0929c4625eD5bAd873c95208D54E1c003b2d',
  AAPL:'0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9', SPY:'0x117cc2133c37B721F49dE2A7a74833232B3B4C0C' };
const quote = new Set([TOK.USDG.toLowerCase(), TOK.WETH.toLowerCase()]);
const name = a => Object.keys(TOK).find(k => TOK[k].toLowerCase() === a.toLowerCase()) || a.slice(0,10);
const INIT = ethers.id('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)');
const pad = a => '0x' + a.toLowerCase().replace('0x','').padStart(64,'0');
const stocks = [TOK.NVDA,TOK.TSLA,TOK.AAPL,TOK.SPY].map(pad);
const iface = new ethers.Interface(['event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)']);
const sv = new ethers.Contract(STATEVIEW, ['function getLiquidity(bytes32) view returns (uint128)','function getSlot0(bytes32) view returns (uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)'], p);

const latest = await p.getBlockNumber();
const STEP = 10000, ranges = [];
for (let f = 0; f <= latest; f += STEP) ranges.push([f, Math.min(f+STEP-1, latest)]);
async function scan(topics){ const out=[]; for(let i=0;i<ranges.length;i+=16){ const b=ranges.slice(i,i+16).map(([f,t])=>p.getLogs({address:PM,topics,fromBlock:f,toBlock:t}).catch(()=>[])); for(const l of await Promise.all(b)) out.push(...l);} return out; }
const logs = [...await scan([INIT,null,stocks,null]), ...await scan([INIT,null,null,stocks])];

// keep only stock↔(USDG|WETH), dedupe by poolId
const byId = new Map();
for (const log of logs){ const d=iface.parseLog(log); const c0=d.args.currency0.toLowerCase(), c1=d.args.currency1.toLowerCase();
  if(!(quote.has(c0)||quote.has(c1))) continue; byId.set(d.args.id, d); }
console.log(`${byId.size} stock↔USDG/WETH pools. Checking liquidity...\n`);
const rows = [];
for (const [id,d] of byId){ let liq='0', tick='—'; try{ liq=(await sv.getLiquidity(id)).toString(); const s=await sv.getSlot0(id); tick=s.tick.toString(); }catch(e){}
  rows.push({ pair:`${name(d.args.currency0)}/${name(d.args.currency1)}`, fee:Number(d.args.fee), ts:Number(d.args.tickSpacing), hooks:d.args.hooks==='0x0000000000000000000000000000000000000000'?'none':d.args.hooks.slice(0,10), liq:BigInt(liq), id }); }
rows.sort((a,b)=> (b.liq>a.liq?1:b.liq<a.liq?-1:0));
for (const r of rows){ if(r.liq>0n) console.log(`✅ ${r.pair.padEnd(11)} fee=${String(r.fee).padStart(7)} ts=${String(r.ts).padStart(6)} hooks=${r.hooks}  LIQ=${r.liq}\n     ${r.id}`); }
console.log('\n── zero-liquidity pools (created but empty): '+rows.filter(r=>r.liq===0n).length+' ──');
for (const r of rows.filter(r=>r.liq===0n)) console.log(`   ${r.pair} fee=${r.fee} ts=${r.ts}`);
