import { ethers } from 'ethers';
const p = new ethers.JsonRpcProvider((process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com'), { chainId: 4663, name: 'rh' });
const PM = '0x8366a39CC670B4001A1121B8F6A443A643e40951';
const TOK = { USDG:'0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', WETH:'0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
  NVDA:'0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', TSLA:'0x322F0929c4625eD5bAd873c95208D54E1c003b2d',
  AAPL:'0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9', SPY:'0x117cc2133c37B721F49dE2A7a74833232B3B4C0C' };
const name = a => Object.keys(TOK).find(k => TOK[k].toLowerCase() === a.toLowerCase()) || a.slice(0,10);
const INIT = ethers.id('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)');
const pad = a => '0x' + a.toLowerCase().replace('0x','').padStart(64,'0');
const stocks = [TOK.NVDA,TOK.TSLA,TOK.AAPL,TOK.SPY].map(pad);
const iface = new ethers.Interface(['event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)']);

const latest = await p.getBlockNumber();
const STEP = 10000; const ranges = [];
for (let f = 0; f <= latest; f += STEP) ranges.push([f, Math.min(f+STEP-1, latest)]);
console.log(`scanning ${ranges.length} ranges (10k each) to block ${latest}...`);

async function scan(topics) {
  const out = [];
  const CONC = 16;
  for (let i = 0; i < ranges.length; i += CONC) {
    const batch = ranges.slice(i, i+CONC).map(([from,to]) =>
      p.getLogs({ address: PM, topics, fromBlock: from, toBlock: to }).catch(()=>[]));
    for (const logs of await Promise.all(batch)) out.push(...logs);
  }
  return out;
}
// stock as currency0 OR currency1
const a = await scan([INIT, null, stocks, null]);
const b = await scan([INIT, null, null, stocks]);
const seen = new Set(); const pools = [];
for (const log of [...a, ...b]) { if (seen.has(log.data+log.topics[1])) continue; seen.add(log.data+log.topics[1]); pools.push(log); }
console.log(`\nfound ${pools.length} stock pools:\n`);
for (const log of pools) {
  const d = iface.parseLog(log);
  console.log(`${name(d.args.currency0)} / ${name(d.args.currency1)}  fee=${d.args.fee}  tickSpacing=${d.args.tickSpacing}  hooks=${d.args.hooks==='0x0000000000000000000000000000000000000000'?'none':d.args.hooks}`);
  console.log(`   poolId=${d.args.id}  @block ${log.blockNumber}`);
}
