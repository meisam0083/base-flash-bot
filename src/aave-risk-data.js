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
 ]}]},
 {type:'function',name:'getEModeCategoryCollateralConfig',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'tuple',components:[{name:'ltv',type:'uint16'},{name:'liquidationThreshold',type:'uint16'},{name:'liquidationBonus',type:'uint16'}]}]},
 {type:'function',name:'getEModeCategoryLabel',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'string'}]},
 {type:'function',name:'getEModeCategoryCollateralBitmap',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'uint128'}]},
 {type:'function',name:'getEModeCategoryBorrowableBitmap',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'uint128'}]},
 {type:'function',name:'getEModeCategoryLtvzeroBitmap',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'uint128'}]},
 {type:'function',name:'getIsEModeCategoryIsolated',stateMutability:'view',inputs:[{name:'id',type:'uint8'}],outputs:[{name:'',type:'bool'}]}
];
const ZERO='0x0000000000000000000000000000000000000000';
const asBigInt=v=>typeof v==='bigint'?v:Array.isArray(v)?asBigInt(v[0]):v&&typeof v==='object'&&'data'in v?asBigInt(v.data):BigInt(v);
const asAddress=v=>typeof v==='string'?v:v?.[0]??v;
const field=(v,n,i)=>v?.[n]??v?.[i];
const unitDecimals=unit=>{let decimals=0,remaining=unit;while(remaining>1n&&remaining%10n===0n){decimals++;remaining/=10n;}return remaining===1n?decimals:null;};
const formatUnitsExact=(value,decimals)=>{if(decimals===null)return null;const raw=BigInt(value).toString();if(decimals===0)return raw;const p=raw.padStart(decimals+1,'0'),whole=p.slice(0,-decimals),fraction=p.slice(-decimals).replace(/0+$/,'');return fraction?whole+'.'+fraction:whole;};
const readOptional=async(read,args,fallback)=>{try{return await read(args);}catch{return fallback;}};
const bitmapHas=(bitmap,index)=>index!==undefined&&index!==null&&Number.isInteger(Number(index))&&Number(index)>=0&&Number(index)<128&&(BigInt(bitmap)&(1n<<BigInt(index)))!==0n;

export async function fetchAaveRiskData(client,user,positions,poolAddress,providerAddress,{blockNumber}={}){
 const read=args=>client.readContract({...args,...(blockNumber!==undefined?{blockNumber}:{})});
 const oracle=await read({address:providerAddress,abi:providerAbi,functionName:'getPriceOracle'});
 const [baseCurrency,baseCurrencyUnit,userEModeRaw]=await Promise.all([
  read({address:oracle,abi:oracleAbi,functionName:'BASE_CURRENCY'}),
  read({address:oracle,abi:oracleAbi,functionName:'BASE_CURRENCY_UNIT'}),
  read({address:poolAddress,abi:poolRiskAbi,functionName:'getUserEMode',args:[user]})
 ]);
 const userEMode=Number(asBigInt(userEModeRaw));
 let eMode=null,modernEMode=false,legacyEMode=null;
 if(userEMode>0){
  const modernConfig=await readOptional(read,{address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryCollateralConfig',args:[userEMode]},null);
  if(modernConfig!==null){
   modernEMode=true;
   const [collateralBitmap,borrowableBitmap,ltvzeroBitmap,isolated,label,legacy]=await Promise.all([
    read({address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryCollateralBitmap',args:[userEMode]}),
    readOptional(read,{address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryBorrowableBitmap',args:[userEMode]},0n),
    readOptional(read,{address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryLtvzeroBitmap',args:[userEMode]},0n),
    readOptional(read,{address:poolAddress,abi:poolRiskAbi,functionName:'getIsEModeCategoryIsolated',args:[userEMode]},false),
    readOptional(read,{address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryLabel',args:[userEMode]},''),
    readOptional(read,{address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryData',args:[userEMode]},null)
   ]);
   legacyEMode=legacy;
   eMode={id:userEMode,ltvBps:Number(asBigInt(field(modernConfig,'ltv',0))),liquidationThresholdBps:Number(asBigInt(field(modernConfig,'liquidationThreshold',1))),liquidationBonusBps:Number(asBigInt(field(modernConfig,'liquidationBonus',2))),label:label||field(legacy,'label',4)||'',collateralBitmap:asBigInt(collateralBitmap).toString(),borrowableBitmap:asBigInt(borrowableBitmap).toString(),ltvzeroBitmap:asBigInt(ltvzeroBitmap).toString(),isolated:Boolean(isolated),dataFormat:'aave-v3-modern-bitmap'};
  }else{
   legacyEMode=await read({address:poolAddress,abi:poolRiskAbi,functionName:'getEModeCategoryData',args:[userEMode]});
   eMode={id:userEMode,ltvBps:Number(asBigInt(field(legacyEMode,'ltv',0))),liquidationThresholdBps:Number(asBigInt(field(legacyEMode,'liquidationThreshold',1))),liquidationBonusBps:Number(asBigInt(field(legacyEMode,'liquidationBonus',2))),priceSource:asAddress(field(legacyEMode,'priceSource',3)),label:field(legacyEMode,'label',4)??'',dataFormat:'aave-v3-legacy-five-field'};
  }
 }
 const unit=asBigInt(baseCurrencyUnit),unitDigits=unitDecimals(unit);
 const legacyPriceSource=!modernEMode&&eMode?.priceSource&&eMode.priceSource.toLowerCase()!==ZERO;
 const eModePriceRaw=legacyPriceSource?asBigInt(await read({address:oracle,abi:oracleAbi,functionName:'getAssetPrice',args:[eMode.priceSource]})):null;
 const underlyingPrices=await Promise.all(positions.map(async p=>asBigInt(await read({address:oracle,abi:oracleAbi,functionName:'getAssetPrice',args:[p.asset]}))));
 const prices=[],positionRisk=[];
 let totalCollateralBaseRaw=0n,totalDebtBaseRaw=0n;
 for(let i=0;i<positions.length;i++){
  const p=positions[i],underlyingPriceRaw=underlyingPrices[i];
  const modernCollateralMember=modernEMode&&userEMode>0?bitmapHas(eMode.collateralBitmap,p.reserveId):null;
  const modernBorrowableMember=modernEMode&&userEMode>0?bitmapHas(eMode.borrowableBitmap,p.reserveId):null;
  const modernLtvZero=modernEMode&&userEMode>0?bitmapHas(eMode.ltvzeroBitmap,p.reserveId):false;
  const legacyCategoryMatch=!modernEMode&&userEMode>0&&Number(p.reserveEModeCategoryId)===userEMode;
  const inUserEMode=modernEMode?modernCollateralMember:legacyCategoryMatch;
  const useEModePrice=Boolean(legacyPriceSource&&legacyCategoryMatch);
  const effectivePriceRaw=useEModePrice?eModePriceRaw:underlyingPriceRaw;
  const collateralValueBaseRaw=BigInt(p.collateralRaw)*effectivePriceRaw/(10n**BigInt(p.decimals));
  const debtRaw=BigInt(p.stableDebtRaw)+BigInt(p.variableDebtRaw);
  const debtValueBaseRaw=debtRaw*effectivePriceRaw/(10n**BigInt(p.decimals));
  totalCollateralBaseRaw+=collateralValueBaseRaw;totalDebtBaseRaw+=debtValueBaseRaw;
  prices.push({asset:p.asset,symbol:p.symbol,underlyingOraclePriceRaw:underlyingPriceRaw.toString(),effectiveOraclePriceRaw:effectivePriceRaw.toString(),effectiveOraclePriceBaseCurrency:formatUnitsExact(effectivePriceRaw,unitDigits),effectivePriceSource:useEModePrice?eMode.priceSource:p.asset,pricingMode:useEModePrice?'legacy-emode-custom-price-source':'asset-oracle',baseCurrencyUnit:unit.toString()});
  let effectiveLtvBps=p.reserveLtvBps,effectiveLiquidationThresholdBps=p.reserveLiquidationThresholdBps,effectiveLiquidationBonusBps=p.reserveLiquidationBonusBps;
  if(modernEMode&&userEMode>0){
   if(modernCollateralMember){effectiveLtvBps=modernLtvZero?0:eMode.ltvBps;effectiveLiquidationThresholdBps=eMode.liquidationThresholdBps;effectiveLiquidationBonusBps=eMode.liquidationBonusBps;}
   else if(eMode.isolated){effectiveLtvBps=0;}
  }else if(legacyCategoryMatch){
   effectiveLtvBps=eMode.ltvBps;effectiveLiquidationThresholdBps=eMode.liquidationThresholdBps;effectiveLiquidationBonusBps=eMode.liquidationBonusBps;
  }
  positionRisk.push({asset:p.asset,reserveId:p.reserveId,reserveEModeCategoryIdDeprecated:p.reserveEModeCategoryId??null,emodeConfigurationFormat:modernEMode?'bitmap':'legacy-reserve-category-id',collateralInEModeCategory:modernEMode?modernCollateralMember:legacyCategoryMatch,borrowableInEModeCategory:modernEMode?modernBorrowableMember:null,ltvZeroInEMode:modernLtvZero,collateralEligibleByEMode:p.collateralEnabled?Boolean(inUserEMode):null,effectiveLtvBps,effectiveLiquidationThresholdBps,effectiveLiquidationBonusBps,effectiveLiquidationProtocolFeeBps:p.reserveLiquidationProtocolFeeBps??0,effectiveLiquidationBonusVerified:true,collateralValueBaseRaw:collateralValueBaseRaw.toString(),collateralValueBaseCurrency:formatUnitsExact(collateralValueBaseRaw,unitDigits),debtValueBaseRaw:debtValueBaseRaw.toString(),debtValueBaseCurrency:formatUnitsExact(debtValueBaseRaw,unitDigits),valuationComplete:unitDigits!==null});
 }
 const baseCurrencyIsUsd=asAddress(baseCurrency).toLowerCase()===ZERO;
 return {oracleAddress:oracle,baseCurrency:baseCurrencyIsUsd?'USD':asAddress(baseCurrency),baseCurrencyUnit:unit.toString(),userEMode,eMode,eModePriceRaw:eModePriceRaw?.toString()??null,emodeDataFormat:modernEMode?'aave-v3-modern-bitmap':userEMode>0?'aave-v3-legacy-five-field':'none',prices,positionRisk,totalCollateralBaseRaw:totalCollateralBaseRaw.toString(),totalDebtBaseRaw:totalDebtBaseRaw.toString(),totalCollateralBaseCurrency:formatUnitsExact(totalCollateralBaseRaw,unitDigits),totalDebtBaseCurrency:formatUnitsExact(totalDebtBaseRaw,unitDigits),priceUnitVerified:unitDigits!==null,usdValuationVerified:baseCurrencyIsUsd,valuationComplete:unitDigits!==null};
}
