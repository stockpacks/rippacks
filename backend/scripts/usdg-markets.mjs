import { ethers } from 'ethers';
const p = new ethers.JsonRpcProvider((process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com'), { chainId: 4663, name: 'rh' });
const PM = '0x8366a39CC670B4001A1121B8F6A443A643e40951';
const SV = '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b';
const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
// known symbols from RH docs (fallback to on-chain symbol())
const KNOWN = { '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9':'AAPL','0x86923f96303d656e4aa86d9d42d1e57ad2023fdc':'AMD','0x12f190a9f9d7d37a250758b26824b97ce941bf54':'AMZN','0xad25ac6c84d497db898fa1e8387bf6af3532a1c4':'BABA','0x822cc93ffd030293e9842c30bbd678f530701867':'BE','0x6330d8c3178a418788df01a47479c0ce7ccf450b':'COIN','0xdf0992e440dd0be65bd8439b609d6d4366bf1cb5':'CRCL','0x5f10a1c971b69e47e059e1dc91901b59b3fb49c3':'CRWV','0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3':'GOOGL','0xc72b96e0e48ecd4dc75e1e45396e26300bc39681':'INTC','0xc0d6457c16cc70d6790dd43521c899c87ce02f35':'META','0xe93237c50d904957cf27e7b1133b510c669c2e74':'MSFT','0xff080c8ce2e5feadaca0da81314ae59d232d4afd':'MU','0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec':'NVDA','0xb0992820e760d836549ba69bc7598b4af75dee03':'ORCL','0x894e1ec2d74ffe5aef8dc8a9e84686accb964f2a':'PLTR','0xb90a19ff0af67f7779aff50a882a9cff42446400':'SNDK','0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea':'SPCX','0x322f0929c4625ed5bad873c95208d54e1c003b2d':'TSLA','0xd917b029c761d264c6a312bbbcda868658ef86a6':'USAR','0x117cc2133c37b721f49de2a7a74833232b3b4c0c':'SPY','0x0bd7d308f8e1639fab988df18a8011f41eacad73':'WETH' };
const INIT = ethers.id('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)');
const pad = a => '0x' + a.toLowerCase().replace('0x','').padStart(64,'0');
const iface = new ethers.Interface(['event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)']);
const sv = new ethers.Contract(SV, ['function getLiquidity(bytes32) view returns (uint128)'], p);
const latest = await p.getBlockNumber();
const STEP=10000, ranges=[]; for(let f=0;f<=latest;f+=STEP) ranges.push([f,Math.min(f+STEP-1,latest)]);
async function scan(topics){const out=[];for(let i=0;i<ranges.length;i+=16){const b=ranges.slice(i,i+16).map(([f,t])=>p.getLogs({address:PM,topics,fromBlock:f,toBlock:t}).catch(()=>[]));for(const l of await Promise.all(b))out.push(...l);}return out;}
// all pools where USDG is currency0 OR currency1
const logs=[...await scan([INIT,null,pad(USDG),null]),...await scan([INIT,null,null,pad(USDG)])];
const sym = async a => { const k=a.toLowerCase(); if(KNOWN[k])return KNOWN[k]; try{return await new ethers.Contract(a,['function symbol() view returns(string)'],p).symbol();}catch{return a.slice(0,8);} };
// best (deepest-liq) USDG pool per other-token
const best = new Map();
for(const log of logs){ const d=iface.parseLog(log); const other=(d.args.currency0.toLowerCase()===USDG.toLowerCase())?d.args.currency1:d.args.currency0;
  const hooks=d.args.hooks==='0x0000000000000000000000000000000000000000';
  let liq=0n; try{liq=await sv.getLiquidity(d.args.id);}catch{}
  if(liq===0n) continue;
  const cur=best.get(other.toLowerCase());
  if(!cur||liq>cur.liq) best.set(other.toLowerCase(),{token:other,liq,fee:Number(d.args.fee),ts:Number(d.args.tickSpacing),hooks,id:d.args.id});
}
console.log(`\nTOKENS WITH A LIQUID USDG POOL (${best.size}):\n`);
const rows=[]; for(const[,v]of best) rows.push({...v,s:await sym(v.token)});
rows.sort((a,b)=>b.liq>a.liq?1:-1);
for(const r of rows) console.log(`${r.s.padEnd(7)} liq=${r.liq.toString().padEnd(20)} fee=${String(r.fee).padStart(6)} ts=${String(r.ts).padStart(5)} ${r.hooks?'no-hook':'HOOK!'}  ${r.token}`);
