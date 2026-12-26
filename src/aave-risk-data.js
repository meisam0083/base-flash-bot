const providerAbi = [
  { type:'function', name:'getPriceOracle', stateMutability:'view', inputs:[], outputs:[{name:'',type:'address'}] }
];
const oracleAbi = [
  { type:'function', name:'getAssetPrice', stateMutability:'view', inputs:[{name:'asset',type:'address'}], outputs:[{name:'',type:'uint256'}] },
  { type:'function', name:'BASE_CURRENCY', stateMutability:'view', inputs:[], outputs:[{name:'',type:'address'}] },
  { type:'function', name:'BASE_CURRENCY_UNIT', stateMutability:'view', inputs:[], outputs:[{name:'',type:'uint256'}] }
];
const poolRiskAbi = [
  { type:'function', name:'getUserEMode', stateMutability:'view', inputs:[{name:'user',type:'address'}], outputs:[{name:'',type:'uint256'}] },
  { type:'function', name:'getEModeCategoryData', stateMutability:'view', inputs:[{name:'id',type:'uint8'}], outputs:[{name:'',type:'tuple',components:[
    {name:'ltv',type:'uint16'},
    {name:'liquidationThreshold',type:'uint16'},
    {name:'liquidationBonus',type:'uint16'},
    {name:'priceSource',type:'address'},
    {name:'label',type:'string'},
    {name:'borrowableBitmap',type:'uint128'},
    {name:'collateralBitmap',type:'uint128'}
  ]}]}
];
const ZERO='0x0000000000000000000000000000000000000000';
const asBigInt=value=>{
  if(typeof value==='bigint') return value;
  if(Array.isArray(value)) return asBigInt(value[0]);
  if(value && typeof value==='object' && 'data' in value) return asBigInt(value.data);
  return BigInt(value);
};
const asAddress=value=>typeof value==='string'?value:value?.[0] ?? value;
const tupleField=(value,name,index)=>value?.[name] ?? value?.[index];
const formatOraclePrice=(raw,unit)=>{
  if(unit===0n) return null;
  let decimals=0;
  let scale=unit;
  while(scale>1n && scale%10n===0n){decimals++;scale/=10n;}
  if(scale!==1n) return null;
  const padded=raw.toString().padStart(decimals+1,'0');
  const whole=padded.slice(0,-decimals || undefined);
  const fraction=decimals?padded.slice(-decimals).replace(/0+$/,''):'';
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
    eMode={
      id:userEMode,
      ltvBps:Number(asBigInt(tupleField(raw,'ltv',0))),
      liquidationThresholdBps:Number(asBigInt(tupleField(raw,'liquidationThreshold',1))),
      liquidationBonusBps:Number(asBigInt(tupleField(raw,'liquidationBonus',2))),
      priceSource:asAddress(tupleField(raw,'priceSource',3)),
      label:tupleField(raw,'label',4) ?? '',
      borrowableBitmap:asBigInt(tupleField(raw,'borrowableBitmap',5)).toString(),
      collateralBitmap:asBigInt(tupleField(raw,'collateralBitmap',6)).toString()
    };
  }
  const unit=asBigInt(baseCurrencyUnit);
  const prices=await Promise.all(positions.map(async position=>{
    const raw=asBigInt(await client.readContract({address:oracle,abi:oracleAbi,functionName:'getAssetPrice',args:[position.asset]}));
    const decimals=Number(position.decimals);
    return {
      asset:position.asset,
      symbol:position.symbol,
      oraclePriceRaw:raw.toString(),
      oraclePriceBaseCurrency:formatOraclePrice(raw,unit),
      baseCurrencyUnit:unit.toString()
    };
  }));
  const baseCurrencyIsUsd=asAddress(baseCurrency).toLowerCase()===ZERO;
  return {
    oracleAddress:oracle,
    baseCurrency:baseCurrencyIsUsd?'USD':asAddress(baseCurrency),
    baseCurrencyUnit:unit.toString(),
    userEMode,
    eMode,
    prices,
    priceUnitVerified:true,
    usdValuationVerified:baseCurrencyIsUsd
  };
}
