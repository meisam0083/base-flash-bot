import { createPublicClient, http, isAddressEqual } from 'viem';
import { base } from 'viem/chains';

const RPC = process.env.BASE_RPC_URL || 'https://base-rpc.publicnode.com';
const POOL = '0xa238dd80c259a72e81d7e4664a9801593f98d1c5';
const PROVIDER = '0xe20fcbdbffc4dd138ce8b2e6fbb6cb49777ad64d';
const ZERO = '0x0000000000000000000000000000000000000000';
const QUOTER = '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a';
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const L1_ORACLE = '0x420000000000000000000000000000000000000F';
const client = createPublicClient({ chain: base, transport: http(RPC, { timeout: 30_000, retryCount: 2 }) });

const providerAbi = [
 {type:'function',name:'getPool',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address'}]},
 {type:'function',name:'getPriceOracle',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address'}]}
];
const poolAbi = [
 {type:'function',name:'FLASHLOAN_PREMIUM_TOTAL',stateMutability:'view',inputs:[],outputs:[{name:'',type:'uint128'}]},
 {type:'function',name:'getReservesList',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address[]'}]},
 {type:'function',name:'getEModeCategoryData',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'tuple',components:[
  {name:'ltv',type:'uint16'},{name:'liquidationThreshold',type:'uint16'},{name:'liquidationBonus',type:'uint16'},{name:'priceSource',type:'address'},{name:'label',type:'string'}
 ]}]},
 {type:'function',name:'getEModeCategoryCollateralConfig',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'tuple',components:[{name:'ltv',type:'uint16'},{name:'liquidationThreshold',type:'uint16'},{name:'liquidationBonus',type:'uint16'}]}]},
 {type:'function',name:'getEModeCategoryCollateralBitmap',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'uint128'}]},
 {type:'function',name:'getEModeCategoryBorrowableBitmap',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'uint128'}]},
 {type:'function',name:'getIsEModeCategoryIsolated',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'bool'}]},
 {type:'function',name:'getReserveData',stateMutability:'view',inputs:[{name:'asset',type:'address'}],outputs:[{name:'',type:'tuple',components:[
  {name:'configuration',type:'tuple',components:[{name:'data',type:'uint256'}]},
  {name:'liquidityIndex',type:'uint128'},{name:'currentLiquidityRate',type:'uint128'},{name:'variableBorrowIndex',type:'uint128'},{name:'currentVariableBorrowRate',type:'uint128'},{name:'currentStableBorrowRate',type:'uint128'},{name:'lastUpdateTimestamp',type:'uint40'},{name:'id',type:'uint16'},{name:'aTokenAddress',type:'address'},{name:'stableDebtTokenAddress',type:'address'},{name:'variableDebtTokenAddress',type:'address'},{name:'interestRateStrategyAddress',type:'address'},{name:'accruedToTreasury',type:'uint128'},{name:'unbacked',type:'uint128'},{name:'isolationModeTotalDebt',type:'uint128'}
 ]}]}
];
const oracleAbi = [
 {type:'function',name:'BASE_CURRENCY',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address'}]},
 {type:'function',name:'BASE_CURRENCY_UNIT',stateMutability:'view',inputs:[],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'getAssetPrice',stateMutability:'view',inputs:[{name:'asset',type:'address'}],outputs:[{name:'',type:'uint256'}]}
];
const tokenAbi = [
 {type:'function',name:'decimals',stateMutability:'view',inputs:[],outputs:[{name:'',type:'uint8'}]},
 {type:'function',name:'symbol',stateMutability:'view',inputs:[],outputs:[{name:'',type:'string'}]}
];

const quoterAbi = [{type:'function',name:'quoteExactInputSingle',stateMutability:'nonpayable',inputs:[{name:'params',type:'tuple',components:[{name:'tokenIn',type:'address'},{name:'tokenOut',type:'address'},{name:'amountIn',type:'uint256'},{name:'fee',type:'uint24'},{name:'sqrtPriceLimitX96',type:'uint160'}]}],outputs:[{name:'amountOut',type:'uint256'},{name:'sqrtPriceX96After',type:'uint160'},{name:'initializedTicksCrossed',type:'uint32'},{name:'gasEstimate',type:'uint256'}]}];
const l1Abi = [{type:'function',name:'getL1Fee',stateMutability:'view',inputs:[{name:'data',type:'bytes'}],outputs:[{name:'',type:'uint256'}]}];

const checks = [];
const check = (name, ok, detail) => { checks.push({name,ok,detail}); console.log((ok?'PASS':'FAIL')+' '+name+': '+detail); };
const address = (x) => typeof x === 'string' && /^0x[0-9a-fA-F]{40}$/.test(x);
try {
 const chainId = await client.getChainId();
 check('chain-id', chainId === 8453, String(chainId));
 if (chainId !== 8453) throw new Error('RPC is not Base Mainnet');
 const [poolCode, providerCode] = await Promise.all([client.getBytecode({address:POOL,blockTag:'latest'}),client.getBytecode({address:PROVIDER,blockTag:'latest'})]);
 check('pool-bytecode', !!poolCode && poolCode !== '0x', poolCode ? poolCode.slice(0,18)+'…' : 'no code');
 check('provider-bytecode', !!providerCode && providerCode !== '0x', providerCode ? providerCode.slice(0,18)+'…' : 'no code');
 if (!poolCode || !providerCode) throw new Error('Pool or provider has no deployed bytecode');
 const [resolvedPool, oracle] = await Promise.all([
  client.readContract({address:PROVIDER,abi:providerAbi,functionName:'getPool'}),
  client.readContract({address:PROVIDER,abi:providerAbi,functionName:'getPriceOracle'})
 ]);
 check('provider-pool-match', isAddressEqual(resolvedPool,POOL), resolvedPool);
 check('oracle-address', address(oracle) && oracle.toLowerCase() !== ZERO, oracle);
 if (!isAddressEqual(resolvedPool,POOL) || !address(oracle)) throw new Error('Provider contract resolution mismatch');
 const oracleCode = await client.getBytecode({address:oracle,blockTag:'latest'});
 check('oracle-bytecode', !!oracleCode && oracleCode !== '0x', oracleCode ? oracleCode.slice(0,18)+'…' : 'no code');
 if (!oracleCode || oracleCode === '0x') throw new Error('Oracle has no deployed bytecode');
 const [flashPremium,gasPrice,quoterCode,l1OracleCode] = await Promise.all([
  client.readContract({address:POOL,abi:poolAbi,functionName:'FLASHLOAN_PREMIUM_TOTAL'}),
  client.getGasPrice(),
  client.getBytecode({address:QUOTER,blockTag:'latest'}),
  client.getBytecode({address:L1_ORACLE,blockTag:'latest'})
 ]);
 check('flashloan-premium',flashPremium>=0n && flashPremium<1000n,flashPremium.toString()+' bps');
 check('base-gas-price',gasPrice>0n,gasPrice.toString()+' wei');
 check('uniswap-quoter-v2-bytecode',!!quoterCode&&quoterCode!=='0x',quoterCode?quoterCode.slice(0,18)+'…':'no code');
 check('base-l1-gas-oracle-bytecode',!!l1OracleCode&&l1OracleCode!=='0x',l1OracleCode?l1OracleCode.slice(0,18)+'…':'no code');
 if(!quoterCode||quoterCode==='0x'||!l1OracleCode||l1OracleCode==='0x')throw new Error('DEX quoter or Base L1 gas oracle missing');
 const l1Fee=await client.readContract({address:L1_ORACLE,abi:l1Abi,functionName:'getL1Fee',args:['0x'+'ff'.repeat(128)]});
 check('base-l1-data-fee',l1Fee>=0n,l1Fee.toString()+' wei for synthetic 128-byte payload');
 let bestSwapQuote=0n,bestSwapFee=0,bestSwapGas=0n;
 for(const fee of [100,500,3000,10000]){
  try{
   const q=await client.readContract({address:QUOTER,abi:quoterAbi,functionName:'quoteExactInputSingle',args:[{tokenIn:WETH,tokenOut:USDC,amountIn:1000000000000000n,fee,sqrtPriceLimitX96:0n}]});
   if(q[0]>bestSwapQuote){bestSwapQuote=q[0];bestSwapFee=fee;bestSwapGas=q[3];}
  }catch{}
 }
 check('uniswap-weth-usdc-live-quote',bestSwapQuote>0n,'amountOut='+bestSwapQuote+' fee='+bestSwapFee+' gasEstimate='+bestSwapGas);
 const [baseCurrency,baseCurrencyUnit,reserves] = await Promise.all([
  client.readContract({address:oracle,abi:oracleAbi,functionName:'BASE_CURRENCY'}),
  client.readContract({address:oracle,abi:oracleAbi,functionName:'BASE_CURRENCY_UNIT'}),
  client.readContract({address:POOL,abi:poolAbi,functionName:'getReservesList'})
 ]);
 check('oracle-base-currency', address(baseCurrency), baseCurrency);
 check('oracle-base-unit', baseCurrencyUnit > 0n, baseCurrencyUnit.toString());
 check('reserve-list', reserves.length > 0, 'count='+reserves.length);
 let reserveFailures=0;
 const reserveResults=[];
 for (const asset of reserves) {
  try {
   const [r,decimals,symbol,price] = await Promise.all([
    client.readContract({address:POOL,abi:poolAbi,functionName:'getReserveData',args:[asset]}),
    client.readContract({address:asset,abi:tokenAbi,functionName:'decimals'}),
    client.readContract({address:asset,abi:tokenAbi,functionName:'symbol'}),
    client.readContract({address:oracle,abi:oracleAbi,functionName:'getAssetPrice',args:[asset]})
   ]);
   const cfg = r.configuration?.data ?? r.configuration?.[0] ?? r[0]?.data ?? r[0];
   const config = BigInt(cfg);
   const configDecimals=Number((config>>48n)&255n);
   const id=Number(r.id ?? r[7]);
   const ok=Number(decimals)===configDecimals && price>0n && id>=0;
   if (!ok) reserveFailures++;
   reserveResults.push({asset,symbol,decimals:Number(decimals),configDecimals,reserveId:id,oraclePrice:price.toString(),ok});
   console.log((ok?'PASS':'FAIL')+' reserve '+symbol+' '+asset+' decimals='+decimals+'/'+configDecimals+' price='+price);
  } catch(e) {
   reserveFailures++;
   reserveResults.push({asset,ok:false,error:e.shortMessage||e.message});
   console.log('FAIL reserve '+asset+': '+(e.shortMessage||e.message));
  }
 }
 check('all-reserve-metadata-and-prices', reserveFailures===0, 'reserves='+reserves.length+', failures='+reserveFailures);
 let legacyOk=false, modernOk=false, activeCategories=0, categoryErrors=[];
 for(let id=1;id<=20;id++){
  try {
   const data=await client.readContract({address:POOL,abi:poolAbi,functionName:'getEModeCategoryData',args:[id]});
   const ltv=Number(data.ltv ?? data[0]);
   const lt=Number(data.liquidationThreshold ?? data[1]);
   const bonus=Number(data.liquidationBonus ?? data[2]);
   legacyOk=true;
   if(ltv||lt||bonus) activeCategories++;
  } catch(e) { if(id===1) categoryErrors.push('legacy: '+(e.shortMessage||e.message)); break; }
 }
 try {
  const cfg=await client.readContract({address:POOL,abi:poolAbi,functionName:'getEModeCategoryCollateralConfig',args:[1]});
  const bitmap=await client.readContract({address:POOL,abi:poolAbi,functionName:'getEModeCategoryCollateralBitmap',args:[1]});
  const borrowable=await client.readContract({address:POOL,abi:poolAbi,functionName:'getEModeCategoryBorrowableBitmap',args:[1]});
  const isolated=await client.readContract({address:POOL,abi:poolAbi,functionName:'getIsEModeCategoryIsolated',args:[1]});
  modernOk=true;
  check('modern-emode-getters',true,'collateral config='+JSON.stringify(cfg,(k,v)=>typeof v==='bigint'?v.toString():v)+', bitmaps='+bitmap+'/'+borrowable+', isolated='+isolated);
 } catch(e) {
  categoryErrors.push('modern: '+(e.shortMessage||e.message));
  check('modern-emode-getters',false,categoryErrors.at(-1));
 }
 check('legacy-emode-getter',legacyOk,'active categories observed='+activeCategories+(categoryErrors[0]?' '+categoryErrors[0]:''));
 check('emode-abi-discovery',legacyOk||modernOk,'legacy='+legacyOk+', modern='+modernOk);
 const failed=checks.filter(x=>!x.ok);
 console.log(JSON.stringify({chainId,pool:POOL,provider:PROVIDER,oracle,baseCurrency,baseCurrencyUnit:baseCurrencyUnit.toString(),reserveCount:reserves.length,reserveResults,emode:{legacyOk,modernOk,activeCategories,categoryErrors},checks,passed:failed.length===0},null,2));
 if(failed.length) process.exitCode=1;
} catch(e) {
 console.error('LIVE VERIFICATION ABORTED:',e.shortMessage||e.message, e.details||'', e.cause?.message||'');
 process.exitCode=1;
}
