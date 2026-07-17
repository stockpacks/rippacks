import { ethers } from 'ethers';
const p = new ethers.JsonRpcProvider((process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com'), { chainId: 4663, name: 'rh' });
const SV='0xf3334192d15450cdd385c8b70e03f9a6bd9e673b', USDG='0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'.toLowerCase();
// ticker -> {addr, fee, ts} best USDG pool (from prior liquidity scan)
const M = {
  SPCX:['0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa',10000,200], NVDA:['0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC',3000,60],
  GOOGL:['0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3',3000,60], AAPL:['0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',10000,200],
  SPY:['0x117cc2133c37B721F49dE2A7a74833232B3B4C0C',3000,60], MSFT:['0xe93237C50D904957Cf27E7B1133b510C669c2e74',20000,400],
  TSLA:['0x322F0929c4625eD5bAd873c95208D54E1c003b2d',3000,60], PLTR:['0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A',20000,400],
  META:['0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35',3000,60], AMZN:['0x12f190a9F9d7D37a250758b26824B97CE941bF54',3000,60],
  MU:['0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD',10000,200], SNDK:['0xB90A19fF0Af67f7779afF50A882A9CfF42446400',20000,400],
  AMD:['0x86923f96303D656E4aa86D9d42D1e57ad2023fdC',20000,400], ORCL:['0xb0992820E760d836549ba69BC7598b4af75dEE03',20000,400],
  USAR:['0xd917B029C761D264c6A312BBbcDA868658eF86a6',910000,18200], INTC:['0xc72b96e0E48ecd4DC75E1e45396e26300BC39681',910000,18200],
  CRWV:['0x5f10A1C971B69e47e059e1dC91901B59b3fB49C3',910000,18200], CRCL:['0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5',900000,18000],
  BABA:['0xad25Ac6C84D497db898fa1E8387bf6Af3532a1c4',900000,18000], COIN:['0x6330D8C3178a418788dF01a47479c0ce7CCF450b',900000,18000],
  BE:['0x822CC93fFD030293E9842c30BBD678F530701867',910000,18200],
};
const sv=new ethers.Contract(SV,['function getSlot0(bytes32) view returns (uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)'],p);
const abi=ethers.AbiCoder.defaultAbiCoder(); const Z='0x0000000000000000000000000000000000000000';
function poolId(a,b,fee,ts,hooks){const[c0,c1]=a.toLowerCase()<b.toLowerCase()?[a,b]:[b,a];return ethers.keccak256(abi.encode(['address','address','uint24','int24','address'],[c0,c1,fee,ts,hooks]));}
const out={}; const prices={};
for(const[tk,[addr,fee,ts]]of Object.entries(M)){
  const id=poolId(addr,USDG,fee,ts,Z);
  let usd=0; try{const s=await sv.getSlot0(id); const sqrt=Number(s.sqrtPriceX96); const P=(sqrt/2**96)**2;
    const usdgIsC0 = USDG < addr.toLowerCase(); usd = usdgIsC0 ? 1e12/P : P*1e12; }catch(e){usd=-1;}
  out[tk]={token:ethers.getAddress(addr),decimals:18,poolFee:fee,tickSpacing:ts,hooks:Z};
  prices[tk]=Math.round(usd*100)/100;
}
console.log('PRICES='+JSON.stringify(prices,null,0));
console.log('\nPOOLS='+JSON.stringify(out));
