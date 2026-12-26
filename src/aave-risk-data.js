const providerAbi = [{type:'function',name:'getPriceOracle',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address'}]}];
const oracleAbi = [
 {type:'function',name:'getAssetPrice',stateMutability:'view',inputs:[{name:'asset',type:'address'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'BASE_CURRENCY',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address'}]},
 {type:'function',name:'BASE_CURRENCY_UNIT',stateMutability:'view',inputs:[],outputs:[{name:'',type:'uint256'}]}
];
// Legacy Aave V3 returns five fields here; reserve E-Mode membership is stored per reserve.
const poolRiskAbi = [
 {type:'function',name:'getUserEMode',stateMutability:'view',inputs:[{name:'user',type:'address'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'getEModeCategoryData',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'tuple',components:[
  {name:'ltv',type:'uint16'},{name:'liquidationThreshold',type:'uint16'},{name:'liquidationBonus',type:'uint16'},{name:'priceSource',type:'address'},{name:'label',type:'string'}
 ]}]}
];
const ZERO='0x0000000000000000000000000000000000000000';
const asBigInt=v=>typeof v==='bigint'?v:Array.isArray(v)?asBigInt(v[0]):v&&typeof v==='object'&&'data'in v?asBigInt(v.data):BigInt(v);
const asAddress=v=>typeof v==='string'?v:v?.[0]??v;
const field=(v,n,i)=>v?.[n]??v?.[i];
const formatPrice=(raw,unit)=>{
 if(unit===0n)return null;
 let d=0,s=unit;
 while(s>1n&&s%10n===0n){d++;s/=10n;}
 if(s!==1n)return null;
 const p=raw.toString().padStart(d+1,'0'),w=d?p.slice(0,-d):p,f=d?p.slice(-d).replace(/0+$/,''):'';
 return f?w+'.'+f:w;
};
export async function fetchAaveRiskData(client,user,positions,poolAddress,providerAddress){
 const oracle=await client.readContract({address:providerAddress,abi:providerAbi,functionName:'getPriceOracle'});
 const [baseCurrency,baseCurrencyUnit,userEModeRaw]=await Promise.all([
  client.readContract({address:oracle,abi:oracleAbi,functionName:'BASE_CURRENCY'}),
  client.readContract({address:oracle,abi:oracleAbi,functionName:'BASE_CURRENCY_UNIT'}),
  client.readContract({address:poolAddress,abi:poolRiskAbi,functionName:'getUserEMode',args:[user]})
 ]);
 const userEMode=Number(asBigInt(userEModeRaw));
 let eMode=null;
 if(userEMode>0){
  const raw=await client.readContract({address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryData',args:[userEMode]});
  eMode={id:userEMode,ltvBps:Number(asBigInt(field(raw,'ltv',0))),liquidationThresholdBps:Number(asBigInt(field(raw,'liquidationThreshold',1))),liquidationBonusBps:Number(asBigInt(field(raw,'liquidationBonus',2))),priceSource:asAddress(field(raw,'priceSource',3)),label:field(raw,'label',4)??'',dataFormat:'aave-v3-legacy-five-field'};
 }
 const unit=asBigInt(baseCurrencyUnit);
 const prices=await Promise.all(positions.map(async p=>{
  const raw=asBigInt(await client.readContract({address:oracle,abi:oracleAbi,functionName:'getAssetPrice',args:[p.asset]}));
  return {asset:p.asset,symbol:p.symbol,oraclePriceRaw:raw.toString(),oraclePriceBaseCurrency:formatPrice(raw,unit),baseCurrencyUnit:unit.toString()};
 }));
 const baseCurrencyIsUsd=asAddress(baseCurrency).toLowerCase()===ZERO;
 const positionRisk=positions.map(p=>{
  const match=userEMode>0&&Number(p.reserveEModeCategoryId)===userEMode;
  return {asset:p.asset,reserveEModeCategoryId:p.reserveEModeCategoryId,collateralEligibleByEMode:userEMode===0?null:match,effectiveLiquidationBonusBps:match&&p.collateralEnabled?eMode.liquidationBonusBps:p.reserveLiquidationBonusBps,effectiveLiquidationBonusVerified:p.reserveEModeCategoryId!==null&&(userEMode===0||!p.collateralEnabled||match)};
 });
 return {oracleAddress:oracle,baseCurrency:baseCurrencyIsUsd?'USD':asAddress(baseCurrency),baseCurrencyUnit:unit.toString(),userEMode,eMode,prices,positionRisk,priceUnitVerified:true,usdValuationVerified:baseCurrencyIsUsd};
}
