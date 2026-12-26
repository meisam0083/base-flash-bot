const poolReadAbi = [
 {type:'function',name:'getReservesList',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address[]'}]},
 {type:'function',name:'getUserConfiguration',stateMutability:'view',inputs:[{name:'user',type:'address'}],outputs:[{name:'',type:'tuple',components:[{name:'data',type:'uint256'}]}]},
 {type:'function',name:'getReserveData',stateMutability:'view',inputs:[{name:'asset',type:'address'}],outputs:[{name:'',type:'tuple',components:[
  {name:'configuration',type:'tuple',components:[{name:'data',type:'uint256'}]},
  {name:'liquidityIndex',type:'uint128'},{name:'currentLiquidityRate',type:'uint128'},{name:'variableBorrowIndex',type:'uint128'},{name:'currentVariableBorrowRate',type:'uint128'},{name:'currentStableBorrowRate',type:'uint128'},{name:'lastUpdateTimestamp',type:'uint40'},{name:'id',type:'uint16'},{name:'aTokenAddress',type:'address'},{name:'stableDebtTokenAddress',type:'address'},{name:'variableDebtTokenAddress',type:'address'},{name:'interestRateStrategyAddress',type:'address'},{name:'accruedToTreasury',type:'uint128'},{name:'unbacked',type:'uint128'},{name:'isolationModeTotalDebt',type:'uint128'}
 ]}]}
];
const erc20ReadAbi=[
 {type:'function',name:'balanceOf',stateMutability:'view',inputs:[{name:'account',type:'address'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'decimals',stateMutability:'view',inputs:[],outputs:[{name:'',type:'uint8'}]},
 {type:'function',name:'symbol',stateMutability:'view',inputs:[],outputs:[{name:'',type:'string'}]}
];
const ZERO='0x0000000000000000000000000000000000000000';
const asBigInt=v=>typeof v==='bigint'?v:Array.isArray(v)?asBigInt(v[0]):v&&typeof v==='object'&&'data'in v?asBigInt(v.data):typeof v==='string'?BigInt(v):(()=>{throw new Error('Unexpected Aave bitmap/configuration response.');})();
export function decodeUserReserveFlags(value,index){
 const b=asBigInt(value),i=BigInt(index);
 return {borrowing:(b&(1n<<(2n*i)))!==0n,collateral:(b&(1n<<(2n*i+1n)))!==0n};
}
export function decodeReserveConfiguration(value){
 const d=asBigInt(value);
 return {ltvBps:Number(d&0xffffn),liquidationThresholdBps:Number((d>>16n)&0xffffn),liquidationBonusBps:Number((d>>32n)&0xffffn),liquidationProtocolFeeBps:Number((d>>152n)&0xffffn),decimals:Number((d>>48n)&0xffn),active:((d>>56n)&1n)===1n,frozen:((d>>57n)&1n)===1n,paused:((d>>60n)&1n)===1n,eModeCategoryId:Number((d>>168n)&0xffn)};
}
const formatUnitsExact=(value,decimals)=>{
 const raw=BigInt(value).toString();if(decimals===0)return raw;
 const p=raw.padStart(decimals+1,'0'),whole=p.slice(0,-decimals),fraction=p.slice(-decimals).replace(/0+$/,'');
 return fraction?whole+'.'+fraction:whole;
};
export async function fetchUserReservePositions(client,user,poolAddress,{blockNumber}={}){
 const read=args=>client.readContract({...args,...(blockNumber!==undefined?{blockNumber}:{})});
 const reserves=await read({address:poolAddress,abi:poolReadAbi,functionName:'getReservesList'});
 const userConfig=await read({address:poolAddress,abi:poolReadAbi,functionName:'getUserConfiguration',args:[user]});
 const bitmap=asBigInt(userConfig),positions=[];
 for(let index=0;index<reserves.length;index++){
  const flags=decodeUserReserveFlags(bitmap,index);if(!flags.collateral&&!flags.borrowing)continue;
  const asset=reserves[index],reserve=await read({address:poolAddress,abi:poolReadAbi,functionName:'getReserveData',args:[asset]});
  const config=decodeReserveConfiguration(reserve.configuration),tokenReads=[];
  tokenReads.push(flags.collateral&&reserve.aTokenAddress!==ZERO?read({address:reserve.aTokenAddress,abi:erc20ReadAbi,functionName:'balanceOf',args:[user]}):Promise.resolve(0n));
  tokenReads.push(flags.borrowing&&reserve.stableDebtTokenAddress!==ZERO?read({address:reserve.stableDebtTokenAddress,abi:erc20ReadAbi,functionName:'balanceOf',args:[user]}):Promise.resolve(0n));
  tokenReads.push(flags.borrowing&&reserve.variableDebtTokenAddress!==ZERO?read({address:reserve.variableDebtTokenAddress,abi:erc20ReadAbi,functionName:'balanceOf',args:[user]}):Promise.resolve(0n));
  const [collateralRaw,stableDebtRaw,variableDebtRaw,symbol,tokenDecimals]=await Promise.all([
   tokenReads[0],tokenReads[1],tokenReads[2],
   read({address:asset,abi:erc20ReadAbi,functionName:'symbol'}),
   read({address:asset,abi:erc20ReadAbi,functionName:'decimals'})
  ]);
  if(Number(tokenDecimals)!==config.decimals)throw new Error('Reserve decimals mismatch for '+asset+': configuration='+config.decimals+', token='+tokenDecimals);
  positions.push({asset,reserveId:Number(reserve.id),reserveEModeCategoryId:config.eModeCategoryId,symbol,decimals:config.decimals,collateralEnabled:flags.collateral,borrowing:flags.borrowing,collateralAmount:formatUnitsExact(collateralRaw,config.decimals),stableDebtAmount:formatUnitsExact(stableDebtRaw,config.decimals),variableDebtAmount:formatUnitsExact(variableDebtRaw,config.decimals),totalDebtAmount:formatUnitsExact(stableDebtRaw+variableDebtRaw,config.decimals),collateralRaw:collateralRaw.toString(),stableDebtRaw:stableDebtRaw.toString(),variableDebtRaw:variableDebtRaw.toString(),reserveLtvBps:config.ltvBps,reserveLiquidationThresholdBps:config.liquidationThresholdBps,reserveLiquidationBonusBps:config.liquidationBonusBps,reserveLiquidationProtocolFeeBps:config.liquidationProtocolFeeBps,effectiveLiquidationBonusVerified:false,liquidationBonusNote:'effective E-Mode parameters are populated by the risk-data reader',reserveActive:config.active,reserveFrozen:config.frozen,reservePaused:config.paused,debtCoverage:'stable-and-variable'});
 }
 return positions;
}
