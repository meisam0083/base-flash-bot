const providerAbi = [{type:'function',name:'getPriceOracle',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address'}]}];
const oracleAbi = [
 {type:'function',name:'getAssetPrice',stateMutability:'view',inputs:[{name:'asset',type:'address'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'BASE_CURRENCY',stateMutability:'view',inputs:[],outputs:[{name:'',type:'address'}]},
 {type:'function',name:'BASE_CURRENCY_UNIT',stateMutability:'view',inputs:[],outputs:[{name:'',type:'uint256'}]}
];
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
const unitDecimals=unit=>{
 let decimals=0,remaining=unit;
 while(remaining>1n&&remaining%10n===0n){decimals++;remaining/=10n;}
 return remaining===1n?decimals:null;
};
const formatUnitsExact=(value,decimals)=>{
 if(decimals===null)return null;
 const raw=BigInt(value).toString();if(decimals===0)return raw;
 const p=raw.padStart(decimals+1,'0'),whole=p.slice(0,-decimals),fraction=p.slice(-decimals).replace(/0+$/,'');
 return fraction?whole+'.'+fraction:whole;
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
 const unit=asBigInt(baseCurrencyUnit),unitDigits=unitDecimals(unit);
 const customPriceSource=eMode?.priceSource&&eMode.priceSource.toLowerCase()!==ZERO;
 const eModePriceRaw=customPriceSource?asBigInt(await client.readContract({address:oracle,abi:oracleAbi,functionName:'getAssetPrice',args:[eMode.priceSource]})):null;
 const underlyingPrices=await Promise.all(positions.map(async p=>asBigInt(await client.readContract({address:oracle,abi:oracleAbi,functionName:'getAssetPrice',args:[p.asset]}))));
 const prices=[],positionRisk=[];
 let totalCollateralBaseRaw=0n,totalDebtBaseRaw=0n;
 for(let i=0;i<positions.length;i++){
  const p=positions[i],underlyingPriceRaw=underlyingPrices[i];
  const inUserEMode=userEMode>0&&Number(p.reserveEModeCategoryId)===userEMode;
  const useEModePrice=inUserEMode&&eModePriceRaw!==null;
  const effectivePriceRaw=useEModePrice?eModePriceRaw:underlyingPriceRaw;
  const collateralValueBaseRaw=BigInt(p.collateralRaw)*effectivePriceRaw/(10n**BigInt(p.decimals));
  const debtRaw=BigInt(p.stableDebtRaw)+BigInt(p.variableDebtRaw);
  const debtValueBaseRaw=debtRaw*effectivePriceRaw/(10n**BigInt(p.decimals));
  totalCollateralBaseRaw+=collateralValueBaseRaw;totalDebtBaseRaw+=debtValueBaseRaw;
  prices.push({asset:p.asset,symbol:p.symbol,underlyingOraclePriceRaw:underlyingPriceRaw.toString(),effectiveOraclePriceRaw:effectivePriceRaw.toString(),effectiveOraclePriceBaseCurrency:formatUnitsExact(effectivePriceRaw,unitDigits),effectivePriceSource:useEModePrice?eMode.priceSource:p.asset,pricingMode:useEModePrice?'emode-custom-price-source':'asset-oracle',baseCurrencyUnit:unit.toString()});
  positionRisk.push({asset:p.asset,reserveEModeCategoryId:p.reserveEModeCategoryId,collateralEligibleByEMode:p.collateralEnabled&&userEMode>0?inUserEMode:null,effectiveLtvBps:p.collateralEnabled&&inUserEMode?eMode.ltvBps:p.reserveLtvBps,effectiveLiquidationThresholdBps:p.collateralEnabled&&inUserEMode?eMode.liquidationThresholdBps:p.reserveLiquidationThresholdBps,effectiveLiquidationBonusBps:p.collateralEnabled&&inUserEMode?eMode.liquidationBonusBps:p.reserveLiquidationBonusBps,effectiveLiquidationBonusVerified:true,collateralValueBaseRaw:collateralValueBaseRaw.toString(),collateralValueBaseCurrency:formatUnitsExact(collateralValueBaseRaw,unitDigits),debtValueBaseRaw:debtValueBaseRaw.toString(),debtValueBaseCurrency:formatUnitsExact(debtValueBaseRaw,unitDigits),valuationComplete:unitDigits!==null});
 }
 const baseCurrencyIsUsd=asAddress(baseCurrency).toLowerCase()===ZERO;
 return {oracleAddress:oracle,baseCurrency:baseCurrencyIsUsd?'USD':asAddress(baseCurrency),baseCurrencyUnit:unit.toString(),userEMode,eMode,eModePriceRaw:eModePriceRaw?.toString()??null,prices,positionRisk,totalCollateralBaseRaw:totalCollateralBaseRaw.toString(),totalDebtBaseRaw:totalDebtBaseRaw.toString(),totalCollateralBaseCurrency:formatUnitsExact(totalCollateralBaseRaw,unitDigits),totalDebtBaseCurrency:formatUnitsExact(totalDebtBaseRaw,unitDigits),priceUnitVerified:unitDigits!==null,usdValuationVerified:baseCurrencyIsUsd,valuationComplete:unitDigits!==null};
}
