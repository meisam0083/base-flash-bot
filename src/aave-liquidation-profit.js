export const UNISWAP_V3_QUOTER_V2_BASE = '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a';
export const BASE_WETH = '0x4200000000000000000000000000000000000006';
export const BASE_L1_GAS_ORACLE = '0x420000000000000000000000000000000000000F';
const BPS = 10_000n;
const WAD = 10n ** 18n;
const CLOSE_FACTOR_HF_THRESHOLD = 95n * 10n ** 16n;
const DEFAULT_CLOSE_FACTOR_BPS = 5_000n;
const MAX_CLOSE_FACTOR_BPS = 10_000n;
const QUOTE_FEES = [100, 500, 3000, 10000];

const poolExecutionAbi = [{type:'function',name:'FLASHLOAN_PREMIUM_TOTAL',stateMutability:'view',inputs:[],outputs:[{name:'',type:'uint128'}]}];
const oracleAbi = [{type:'function',name:'getAssetPrice',stateMutability:'view',inputs:[{name:'asset',type:'address'}],outputs:[{name:'',type:'uint256'}]}];
const quoterAbi = [{type:'function',name:'quoteExactInputSingle',stateMutability:'nonpayable',inputs:[{name:'params',type:'tuple',components:[{name:'tokenIn',type:'address'},{name:'tokenOut',type:'address'},{name:'amountIn',type:'uint256'},{name:'fee',type:'uint24'},{name:'sqrtPriceLimitX96',type:'uint160'}]}],outputs:[{name:'amountOut',type:'uint256'},{name:'sqrtPriceX96After',type:'uint160'},{name:'initializedTicksCrossed',type:'uint32'},{name:'gasEstimate',type:'uint256'}]}];
const l1OracleAbi = [{type:'function',name:'getL1Fee',stateMutability:'view',inputs:[{name:'data',type:'bytes'}],outputs:[{name:'',type:'uint256'}]}];

const ceilDiv=(a,b)=>{if(b<=0n)throw new Error('Division denominator must be positive.');return a===0n?0n:(a+b-1n)/b;};
const formatUnits=(value,decimals)=>{const n=BigInt(value),sign=n<0n?'-':'',raw=(n<0n?-n:n).toString();if(decimals===0)return sign+raw;const padded=raw.padStart(decimals+1,'0'),whole=padded.slice(0,-decimals),fraction=padded.slice(-decimals).replace(/0+$/,'');return sign+(fraction?whole+'.'+fraction:whole);};
const asBigInt=value=>typeof value==='bigint'?value:BigInt(value);

export function calculateLiquidationAmounts({healthFactorRaw,totalDebtBaseRaw,baseCurrencyUnit,debtRaw,collateralRaw,debtPriceRaw,collateralPriceRaw,debtDecimals,collateralDecimals,liquidationBonusBps,liquidationProtocolFeeBps=0}){
 const hf=asBigInt(healthFactorRaw),totalDebtBase=asBigInt(totalDebtBaseRaw),baseUnit=asBigInt(baseCurrencyUnit);
 const debt=asBigInt(debtRaw),collateral=asBigInt(collateralRaw),debtPrice=asBigInt(debtPriceRaw),collateralPrice=asBigInt(collateralPriceRaw);
 const bonus=asBigInt(liquidationBonusBps),protocolFee=asBigInt(liquidationProtocolFeeBps),debtUnit=10n**BigInt(debtDecimals),collateralUnit=10n**BigInt(collateralDecimals);
 if(hf>=WAD)return {eligible:false,reason:'health-factor-not-below-one'};
 if(debt===0n||collateral===0n)return {eligible:false,reason:'empty-debt-or-collateral'};
 if(debtPrice===0n||collateralPrice===0n||bonus<BPS)return {eligible:false,reason:'invalid-oracle-price-or-liquidation-bonus'};
 if(baseUnit<=0n)return {eligible:false,reason:'invalid-base-currency-unit'};
 const reserveDebtBase=ceilDiv(debt*debtPrice,debtUnit),reserveCollateralBase=collateral*collateralPrice/collateralUnit;
 const minMaxCloseFactorThreshold=2_000n*baseUnit;
 let closeFactorBps=MAX_CLOSE_FACTOR_BPS,maxDebtToCover=debt;
 if(hf>CLOSE_FACTOR_HF_THRESHOLD&&reserveDebtBase>=minMaxCloseFactorThreshold&&reserveCollateralBase>=minMaxCloseFactorThreshold){
  closeFactorBps=DEFAULT_CLOSE_FACTOR_BPS;
  const totalDefaultDebtBase=(totalDebtBase*DEFAULT_CLOSE_FACTOR_BPS+BPS/2n)/BPS;
  if(reserveDebtBase>totalDefaultDebtBase)maxDebtToCover=totalDefaultDebtBase*debtUnit/debtPrice;
 }
 if(maxDebtToCover>debt)maxDebtToCover=debt;
 if(maxDebtToCover===0n)return {eligible:false,reason:'zero-close-factor-limit'};
 const baseCollateral=(debtPrice*maxDebtToCover*collateralUnit)/(collateralPrice*debtUnit);
 let grossCollateral=baseCollateral*bonus/BPS,actualDebtToCover=maxDebtToCover;
 if(grossCollateral>collateral){
  grossCollateral=collateral;
  const debtValueNeeded=(collateralPrice*grossCollateral*debtUnit)/(debtPrice*collateralUnit);
  actualDebtToCover=ceilDiv(debtValueNeeded*BPS,bonus);
  if(actualDebtToCover>maxDebtToCover)actualDebtToCover=maxDebtToCover;
 }
 if(grossCollateral===0n||actualDebtToCover===0n)return {eligible:false,reason:'rounding-produced-zero-amount'};
 const baseCollateralForFee=grossCollateral*BPS/bonus,bonusCollateral=grossCollateral-baseCollateralForFee;
 const protocolFeeRaw=protocolFee===0n?0n:ceilDiv(bonusCollateral*protocolFee,BPS);
 const collateralToLiquidator=grossCollateral-protocolFeeRaw;
 if(collateralToLiquidator<=0n)return {eligible:false,reason:'protocol-fee-consumes-collateral'};
 const debtFullyRepaid=actualDebtToCover>=debt,collateralFullyConsumed=grossCollateral+protocolFeeRaw>=collateral;
 if(!debtFullyRepaid&&!collateralFullyConsumed){
  const debtLeftBase=ceilDiv((debt-actualDebtToCover)*debtPrice,debtUnit);
  const collateralLeftBase=(collateral-grossCollateral-protocolFeeRaw)*collateralPrice/collateralUnit;
  const minLeftover=1_000n*baseUnit;
  if(debtLeftBase<minLeftover||collateralLeftBase<minLeftover)return {eligible:false,reason:'aave-dust-protection-would-revert',closeFactorBps:closeFactorBps.toString(),maxDebtToCoverRaw:maxDebtToCover.toString(),actualDebtToCoverRaw:actualDebtToCover.toString(),debtLeftBaseRaw:debtLeftBase.toString(),collateralLeftBaseRaw:collateralLeftBase.toString()};
 }
 return {eligible:true,closeFactorBps:closeFactorBps.toString(),maxDebtToCoverRaw:maxDebtToCover.toString(),actualDebtToCoverRaw:actualDebtToCover.toString(),grossCollateralToLiquidateRaw:grossCollateral.toString(),protocolFeeRaw:protocolFeeRaw.toString(),collateralToLiquidatorRaw:collateralToLiquidator.toString(),reserveDebtBaseRaw:reserveDebtBase.toString(),reserveCollateralBaseRaw:reserveCollateralBase.toString(),debtFullyRepaid,collateralFullyConsumed};
}

export async function fetchLiquidationCostContext(client,{poolAddress,oracleAddress,blockNumber,l1DataBytes=2048}){
 if(!Number.isInteger(l1DataBytes)||l1DataBytes<128||l1DataBytes>8192)throw new Error('BASE_L1_DATA_BYTES must be an integer from 128 to 8192.');
 const [flashLoanPremiumBps,gasPriceWei,wethPriceRaw,quoterCode]=await Promise.all([
  client.readContract({address:poolAddress,abi:poolExecutionAbi,functionName:'FLASHLOAN_PREMIUM_TOTAL',...(blockNumber!==undefined?{blockNumber}:{})}),
  client.getGasPrice(),
  client.readContract({address:oracleAddress,abi:oracleAbi,functionName:'getAssetPrice',args:[BASE_WETH],...(blockNumber!==undefined?{blockNumber}:{})}),
  client.getBytecode({address:UNISWAP_V3_QUOTER_V2_BASE})
 ]);
 if(!quoterCode)throw new Error('Uniswap V3 QuoterV2 has no bytecode on Base.');
 if(asBigInt(gasPriceWei)===0n)throw new Error('Base gas price is zero.');
 if(asBigInt(wethPriceRaw)===0n)throw new Error('Aave Oracle returned a zero WETH price.');
 const l1FeeWei=await client.readContract({address:BASE_L1_GAS_ORACLE,abi:l1OracleAbi,functionName:'getL1Fee',args:['0x'+'ff'.repeat(l1DataBytes)]});
 return {flashLoanPremiumBps:asBigInt(flashLoanPremiumBps),gasPriceWei:asBigInt(gasPriceWei),wethPriceRaw:asBigInt(wethPriceRaw),l1FeeWei:asBigInt(l1FeeWei),l1DataBytes,quoterAddress:UNISWAP_V3_QUOTER_V2_BASE};
}

async function quoteCollateral(client,tokenIn,tokenOut,amountIn,blockNumber){
 if(tokenIn.toLowerCase()===tokenOut.toLowerCase())return {amountOut:amountIn,gasEstimate:0n,fee:0,route:'direct'};
 let best=null;
 for(const fee of QUOTE_FEES){
  try{
   const result=await client.readContract({address:UNISWAP_V3_QUOTER_V2_BASE,abi:quoterAbi,functionName:'quoteExactInputSingle',args:[{tokenIn,tokenOut,amountIn,fee,sqrtPriceLimitX96:0n}],...(blockNumber!==undefined?{blockNumber}:{})});
   const amountOut=asBigInt(result[0]??result.amountOut),gasEstimate=asBigInt(result[3]??result.gasEstimate);
   if(amountOut>0n&&(!best||amountOut>best.amountOut))best={amountOut,gasEstimate,fee,route:'uniswap-v3'};
  }catch{}
 }
 if(!best)throw new Error('No Uniswap V3 pool/quote for this collateral-to-debt pair.');
 return best;
}

export async function buildLiquidationOpportunities(client,row,{poolAddress,oracleAddress,blockNumber,costContext,slippageBps=100,liquidationGasUnits=700_000n}){
 if(!Number.isInteger(Number(slippageBps))||Number(slippageBps)<0||Number(slippageBps)>3000)throw new Error('LIQUIDATION_SLIPPAGE_BPS must be an integer from 0 to 3000.');
 if(asBigInt(liquidationGasUnits)<=0n)throw new Error('LIQUIDATION_GAS_UNITS must be positive.');
 if(!row.riskDataReadComplete||!row.valuationReconciliation?.matches)return [];
 const healthFactorRaw=asBigInt(row.healthFactorRaw);
 if(healthFactorRaw>=WAD)return [];
 const risk=row.riskData,baseUnit=asBigInt(risk.baseCurrencyUnit);
 if(!risk.usdValuationVerified||!risk.valuationComplete)return [];
 const riskByAsset=new Map(risk.positionRisk.map(p=>[p.asset.toLowerCase(),p]));
 const priceByAsset=new Map(risk.prices.map(p=>[p.asset.toLowerCase(),p]));
 const collaterals=row.positions.filter(p=>BigInt(p.collateralRaw)>0n&&p.collateralEnabled&&p.reserveActive&&!p.reservePaused);
 const debts=row.positions.filter(p=>(BigInt(p.stableDebtRaw)+BigInt(p.variableDebtRaw))>0n&&p.borrowing&&p.reserveActive&&!p.reservePaused);
 const opportunities=[];
 for(const collateral of collaterals)for(const debt of debts){
  const cr=riskByAsset.get(collateral.asset.toLowerCase()),cp=priceByAsset.get(collateral.asset.toLowerCase());
  const dp=priceByAsset.get(debt.asset.toLowerCase());
  if(!cr||!cp||!dp)continue;
  const debtRaw=BigInt(debt.stableDebtRaw)+BigInt(debt.variableDebtRaw);
  const amounts=calculateLiquidationAmounts({healthFactorRaw,totalDebtBaseRaw:risk.totalDebtBaseRaw,baseCurrencyUnit:baseUnit,debtRaw,collateralRaw:collateral.collateralRaw,debtPriceRaw:dp.effectiveOraclePriceRaw,collateralPriceRaw:cp.effectiveOraclePriceRaw,debtDecimals:debt.decimals,collateralDecimals:collateral.decimals,liquidationBonusBps:cr.effectiveLiquidationBonusBps,liquidationProtocolFeeBps:cr.effectiveLiquidationProtocolFeeBps??0});
  if(!amounts.eligible)continue;
  try{
   const quote=await quoteCollateral(client,collateral.asset,debt.asset,BigInt(amounts.collateralToLiquidatorRaw),blockNumber);
   const minAmountOut=quote.amountOut*(BPS-BigInt(slippageBps))/BPS;
   const oracleExpectedOut=BigInt(amounts.collateralToLiquidatorRaw)*BigInt(cp.effectiveOraclePriceRaw)*(10n**BigInt(debt.decimals))/(BigInt(dp.effectiveOraclePriceRaw)*(10n**BigInt(collateral.decimals)));
   const priceImpactBps=oracleExpectedOut>0n&&quote.amountOut<oracleExpectedOut?(oracleExpectedOut-quote.amountOut)*BPS/oracleExpectedOut:0n;
   const premium=ceilDiv(BigInt(amounts.actualDebtToCoverRaw)*costContext.flashLoanPremiumBps,BPS);
   const totalGasUnits=BigInt(liquidationGasUnits)+quote.gasEstimate;
   const gasCostWei=totalGasUnits*costContext.gasPriceWei+costContext.l1FeeWei;
   const debtUnit=10n**BigInt(debt.decimals);
   const gasCostDebtRaw=ceilDiv(gasCostWei*costContext.wethPriceRaw*debtUnit,WAD*BigInt(dp.effectiveOraclePriceRaw));
   const netProfitRaw=minAmountOut-BigInt(amounts.actualDebtToCoverRaw)-premium-gasCostDebtRaw;
   opportunities.push({borrower:row.borrower,healthFactor:row.healthFactor,collateralAsset:collateral.asset,collateralSymbol:collateral.symbol,debtAsset:debt.asset,debtSymbol:debt.symbol,blockNumber:blockNumber?.toString()??null,...amounts,quoteRoute:quote.route,uniswapFeeTier:quote.fee,quotedAmountOutRaw:quote.amountOut.toString(),minAmountOutAfterSlippageRaw:minAmountOut.toString(),slippageBps:Number(slippageBps),priceImpactBps:Number(priceImpactBps),flashLoanPremiumBps:costContext.flashLoanPremiumBps.toString(),flashLoanPremiumRaw:premium.toString(),liquidationGasUnits:BigInt(liquidationGasUnits).toString(),swapGasEstimate:quote.gasEstimate.toString(),totalGasUnits:totalGasUnits.toString(),gasPriceWei:costContext.gasPriceWei.toString(),l1DataFeeWei:costContext.l1FeeWei.toString(),l1DataBytes:costContext.l1DataBytes,gasCostWei:gasCostWei.toString(),gasCostDebtRaw:gasCostDebtRaw.toString(),netProfitRaw:netProfitRaw.toString(),netProfit:formatUnits(netProfitRaw,debt.decimals),debtTokenDecimals:debt.decimals,collateralTokenDecimals:collateral.decimals,profitable:netProfitRaw>0n,estimateQuality:'indicative-conservative',l1FeeMethod:'Base GasPriceOracle getL1Fee using all-0xff synthetic payload',liquidationGasMethod:'configurable fixed gas budget plus QuoterV2 swap gas estimate',executionEnabled:false,requiresForkSimulation:true});
  }catch(error){opportunities.push({borrower:row.borrower,healthFactor:row.healthFactor,collateralAsset:collateral.asset,collateralSymbol:collateral.symbol,debtAsset:debt.asset,debtSymbol:debt.symbol,eligible:false,quoteError:error.message||String(error),executionEnabled:false});}
 }
 opportunities.sort((a,b)=>{if(a.netProfitRaw===undefined)return 1;if(b.netProfitRaw===undefined)return -1;const av=BigInt(a.netProfitRaw),bv=BigInt(b.netProfitRaw);return av===bv?0:av>bv?-1:1;});
 return opportunities;
}
