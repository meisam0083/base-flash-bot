import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateLiquidationAmounts, buildLiquidationOpportunities, fetchLiquidationCostContext, BASE_WETH, BASE_L1_GAS_ORACLE, UNISWAP_V3_QUOTER_V2_BASE } from '../src/aave-liquidation-profit.js';

const baseUnit=100000000n;
const debtPrice=100000000n;
const collateralPrice=200000000000n;
const common={healthFactorRaw:980000000000000000n,totalDebtBaseRaw:10000n*baseUnit,baseCurrencyUnit:baseUnit,debtRaw:6000n*1000000n,collateralRaw:4n*10n**18n,debtPriceRaw:debtPrice,collateralPriceRaw:collateralPrice,debtDecimals:6,collateralDecimals:18,liquidationBonusBps:10500,liquidationProtocolFeeBps:1000};

test('applies Aave position-wide 50% close-factor cap and liquidation protocol fee',()=>{
 const r=calculateLiquidationAmounts(common);
 assert.equal(r.eligible,true);
 assert.equal(r.closeFactorBps,'5000');
 assert.equal(r.maxDebtToCoverRaw,'5000000000');
 assert.equal(r.actualDebtToCoverRaw,'5000000000');
 assert.equal(r.grossCollateralToLiquidateRaw,'2625000000000000000');
 assert.equal(r.protocolFeeRaw,'12500000000000000');
 assert.equal(r.collateralToLiquidatorRaw,'2612500000000000000');
});

test('allows full reserve debt liquidation at or below 0.95 health factor',()=>{
 const r=calculateLiquidationAmounts({...common,healthFactorRaw:950000000000000000n});
 assert.equal(r.eligible,true);
 assert.equal(r.closeFactorBps,'10000');
 assert.equal(r.actualDebtToCoverRaw,'6000000000');
});

test('uses 100% close factor when either reserve value is below 2,000 base units',()=>{
 const r=calculateLiquidationAmounts({...common,collateralRaw:9n*10n**17n});
 assert.equal(r.closeFactorBps,'10000');
});

test('caps debt repayment when available collateral is insufficient',()=>{
 const r=calculateLiquidationAmounts({...common,collateralRaw:1n*10n**18n,healthFactorRaw:900000000000000000n});
 assert.equal(r.eligible,true);
 assert.equal(r.collateralFullyConsumed,true);
 assert.ok(BigInt(r.actualDebtToCoverRaw)<6000000000n);
});

test('rejects partial liquidations that would leave Aave dust',()=>{
 const r=calculateLiquidationAmounts({...common,collateralRaw:3000000000000000000n});
 assert.equal(r.eligible,false);
 assert.equal(r.reason,'aave-dust-protection-would-revert');
});

test('rejects healthy accounts',()=>{
 const r=calculateLiquidationAmounts({...common,healthFactorRaw:1000000000000000000n});
 assert.equal(r.eligible,false);
 assert.equal(r.reason,'health-factor-not-below-one');
});

test('fetches live flash premium, WETH oracle price and Base L1 data fee',async()=>{
 const client={
  readContract:async({address,functionName,args=[]})=>{
   if(functionName==='FLASHLOAN_PREMIUM_TOTAL')return 5n;
   if(functionName==='getAssetPrice'&&args[0]===BASE_WETH)return 200000000000n;
   if(address===BASE_L1_GAS_ORACLE&&functionName==='getL1Fee')return 12345n;
   throw new Error('Unexpected read '+functionName);
  },
  getGasPrice:async()=>1000000n,
  getBytecode:async({address})=>address===UNISWAP_V3_QUOTER_V2_BASE?'0x6000':undefined
 };
 const r=await fetchLiquidationCostContext(client,{poolAddress:'0x00000000000000000000000000000000000000f0',oracleAddress:'0x00000000000000000000000000000000000000f1',blockNumber:100n,l1DataBytes:128});
 assert.equal(r.flashLoanPremiumBps,5n);
 assert.equal(r.gasPriceWei,1000000n);
 assert.equal(r.wethPriceRaw,200000000000n);
 assert.equal(r.l1FeeWei,12345n);
});

test('uses the best live Uniswap V3 fee-tier quote and includes premium, slippage and gas',async()=>{
 const collateral='0x00000000000000000000000000000000000000a1',debt='0x00000000000000000000000000000000000000b2';
 const risk={baseCurrencyUnit:baseUnit.toString(),usdValuationVerified:true,valuationComplete:true,totalDebtBaseRaw:(10000n*baseUnit).toString(),positionRisk:[
  {asset:collateral,effectiveLiquidationBonusBps:10500,effectiveLiquidationProtocolFeeBps:0},
  {asset:debt,effectiveLiquidationBonusBps:10500,effectiveLiquidationProtocolFeeBps:0}
 ],prices:[
  {asset:collateral,effectiveOraclePriceRaw:collateralPrice.toString()},
  {asset:debt,effectiveOraclePriceRaw:debtPrice.toString()}
 ]};
 const row={borrower:'0x0000000000000000000000000000000000000001',healthFactor:0.9,healthFactorRaw:'900000000000000000',riskDataReadComplete:true,valuationReconciliation:{matches:true},riskData:risk,positions:[
  {asset:collateral,symbol:'WETH',decimals:18,collateralRaw:(4n*10n**18n).toString(),collateralEnabled:true,reserveActive:true,reservePaused:false,stableDebtRaw:'0',variableDebtRaw:'0',borrowing:false},
  {asset:debt,symbol:'USDC',decimals:6,collateralRaw:'0',collateralEnabled:false,reserveActive:true,reservePaused:false,stableDebtRaw:'0',variableDebtRaw:(6000n*1000000n).toString(),borrowing:true}
 ]};
 const client={readContract:async({functionName,args=[]})=>{
  const fee=args[0].fee;
  return [fee===500?5000000000n:fee===3000?5100000000n:4000000000n,0n,1,100000n];
 }};
 const costs={flashLoanPremiumBps:5n,gasPriceWei:1000000n,wethPriceRaw:collateralPrice,l1FeeWei:1000n,l1DataBytes:32};
 const r=await buildLiquidationOpportunities(client,row,{poolAddress:'0x00000000000000000000000000000000000000f0',oracleAddress:'0x00000000000000000000000000000000000000f1',blockNumber:100n,costContext:costs,slippageBps:100,liquidationGasUnits:700000n});
 assert.equal(r.length,1);
 assert.equal(r[0].uniswapFeeTier,3000);
 assert.equal(r[0].quotedAmountOutRaw,'5100000000');
 assert.equal(r[0].slippageBps,100);
 assert.equal(r[0].executionEnabled,false);
 assert.equal(r[0].requiresForkSimulation,true);
 assert.ok(r[0].netProfitRaw!==undefined);
});
