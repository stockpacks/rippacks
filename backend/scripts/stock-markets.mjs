import { ethers } from 'ethers';
const p = new ethers.JsonRpcProvider((process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com'), { chainId: 4663, name: 'rh' });
const PM='0x8366a39CC670B4001A1121B8F6A443A643e40951', SV='0xf3334192d15450cdd385c8b70e03f9a6bd9e673b';
const USDG='0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'.toLowerCase();
const STOCKS={AAPL:'0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',AMD:'0x86923f96303D656E4aa86D9d42D1e57ad2023fdC',AMZN:'0x12f190a9F9d7D37a250758b26824B97CE941bF54',BABA:'0xad25Ac6C84D497db898fa1E8387bf6Af3532a1c4',BE:'0x822CC93fFD030293E9842c30BBD678F530701867',COIN:'0x6330D8C3178a418788dF01a47479c0ce7CCF450b',CRCL:'0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5',CRWV:'0x5f10A1C971B69e47e059e1dC91901B59b3fB49C3',GOOGL:'0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3',INTC:'0xc72b96e0E48ecd4DC75E1e45396e26300BC39681',META:'0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35',MSFT:'0xe93237C50D904957Cf27E7B1133b510C669c2e74',MU:'0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD',NVDA:'0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC',ORCL:'0xb0992820E760d836549ba69BC7598b4af75dEE03',PLTR:'0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A',SNDK:'0xB90A19fF0Af67f7779afF50A882A9CfF42446400',SPCX:'0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa',TSLA:'0x322F0929c4625eD5bAd873c95208D54E1c003b2d',USAR:'0xd917B029C761D264c6A312BBbcDA868658eF86a6',SPY:'0x117cc2133c37B721F49dE2A7a74833232B3B4C0C'};
const nameOf=a=>Object.keys(STOCKS).find(k=>STOCKS[k].toLowerCase()===a.toLowerCase())||a.slice(0,8);
const INIT=ethers.id('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)');
const pad=a=>'0x'+a.toLowerCase().replace('0x','').padStart(64,'0');
const stockTopics=Object.values(STOCKS).map(pad);
const iface=new ethers.Interface(['event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)']);
const sv=new ethers.Contract(SV,['function getLiquidity(bytes32) view returns (uint128)'],p);
const latest=await p.getBlockNumber(); const STEP=10000,ranges=[]; for(let f=0;f<=latest;f+=STEP)ranges.push([f,Math.min(f+STEP-1,latest)]);
async function scan(topics){const out=[];for(let i=0;i<ranges.length;i+=16){const b=ranges.slice(i,i+16).map(([f,t])=>p.getLogs({address:PM,topics,fromBlock:f,toBlock:t}).catch(()=>[]));for(const l of await Promise.all(b))out.push(...l);}return out;}
process.stderr.write('scanning...\n');
const logs=[...await scan([INIT,null,stockTopics,null]),...await scan([INIT,null,null,stockTopics])];
// keep stock<->USDG only, dedupe
const byId=new Map();
for(const log of logs){const d=iface.parseLog(log);const c0=d.args.currency0.toLowerCase(),c1=d.args.currency1.toLowerCase();
  if(c0!==USDG&&c1!==USDG)continue; const stock=c0===USDG?d.args.currency1:d.args.currency0; byId.set(d.args.id,{d,stock});}
// concurrent liquidity
const entries=[...byId.entries()];
const liqs=await Promise.all(entries.map(([id])=>sv.getLiquidity(id).catch(()=>0n)));
const best=new Map();
entries.forEach(([id,{d,stock}],i)=>{const liq=liqs[i]; if(liq===0n)return; const k=stock.toLowerCase(); const cur=best.get(k);
  const hooks=d.args.hooks==='0x0000000000000000000000000000000000000000';
  if(!cur||liq>cur.liq)best.set(k,{token:stock,liq,fee:Number(d.args.fee),ts:Number(d.args.tickSpacing),hooks});});
const have=[...best.keys()], missing=Object.entries(STOCKS).filter(([k,a])=>!best.has(a.toLowerCase())).map(([k])=>k);
console.log(`\n✅ STOCKS WITH LIQUID USDG POOL (${best.size}/${Object.keys(STOCKS).length}):\n`);
const rows=[...best.values()].map(v=>({...v,s:nameOf(v.token)})).sort((a,b)=>b.liq>a.liq?1:-1);
for(const r of rows)console.log(`  ${r.s.padEnd(6)} liq=${r.liq.toString().padEnd(19)} fee=${String(r.fee).padStart(6)} ts=${String(r.ts).padStart(5)} ${r.hooks?'no-hook':'HOOK'}`);
console.log(`\n❌ NO liquid USDG pool: ${missing.join(', ')||'none'}`);
