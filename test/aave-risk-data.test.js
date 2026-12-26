import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAaveRiskData } from '../src/aave-risk-data.js';

test('applies custom E-Mode price source and calculates exact position values',async()=>{
 const pool='0x00000000000000000000000000000000000000f0',provider='0x00000000000000000000000000000000000000f1',oracle='0x00000000000000000000000000000000000000f2',user='0x0000000000000000000000000000000000000001',asset='0x00000000000000000000000000000000000000a1',priceSource='0x00000000000000000000000000000000000000a2';
 const client={readContract:async({address,functionName,args=[]})=>{
  if(address===provider&&functionName==='getPriceOracle')return oracle;
  if(address===oracle&&functionName==='BASE_CURRENCY')return '0x0000000000000000000000000000000000000000';
  if(address===oracle&&functionName==='BASE_CURRENCY_UNIT')return 100000000n;
  if(address===pool&&functionName==='getUserEMode')return 1n;
  if(address===pool&&functionName==='getEModeCategoryData'&&args[0]===1)return {ltv:8000,liquidationThreshold:8500,liquidationBonus:10100,priceSource,label:'Stablecoins'};
  if(address===oracle&&functionName==='getAssetPrice'&&args[0]===asset)return 250000000000n;
  if(address===oracle&&functionName==='getAssetPrice'&&args[0]===priceSource)return 200000000000n;
  throw new Error('Unexpected mock call '+functionName+' '+args[0]);
 }};
 const result=await fetchAaveRiskData(client,user,[{asset,symbol:'WETH',decimals:18,reserveEModeCategoryId:1,collateralEnabled:true,borrowing:false,collateralRaw:(2n*10n**18n).toString(),stableDebtRaw:'0',variableDebtRaw:'0',reserveLtvBps:7500,reserveLiquidationThresholdBps:8000,reserveLiquidationBonusBps:10500}],pool,provider);
 assert.equal(result.baseCurrency,'USD');assert.equal(result.usdValuationVerified,true);assert.equal(result.userEMode,1);
 assert.equal(result.eMode.label,'Stablecoins');assert.equal(result.eMode.liquidationBonusBps,10100);assert.equal(result.eMode.dataFormat,'aave-v3-legacy-five-field');
 assert.equal(result.eModePriceRaw,'200000000000');assert.equal(result.positionRisk[0].collateralEligibleByEMode,true);assert.equal(result.positionRisk[0].effectiveLiquidationBonusBps,10100);
 assert.equal(result.positionRisk[0].effectiveLtvBps,8000);assert.equal(result.positionRisk[0].effectiveLiquidationThresholdBps,8500);
 assert.equal(result.prices[0].underlyingOraclePriceRaw,'250000000000');assert.equal(result.prices[0].effectiveOraclePriceRaw,'200000000000');assert.equal(result.prices[0].pricingMode,'emode-custom-price-source');
 assert.equal(result.positionRisk[0].collateralValueBaseRaw,'400000000000');assert.equal(result.positionRisk[0].collateralValueBaseCurrency,'4000');
 assert.equal(result.totalCollateralBaseCurrency,'4000');assert.equal(result.totalDebtBaseCurrency,'0');
});

test('uses the underlying asset price when no custom E-Mode source is configured',async()=>{
 const pool='0x00000000000000000000000000000000000000f0',provider='0x00000000000000000000000000000000000000f1',oracle='0x00000000000000000000000000000000000000f2',asset='0x00000000000000000000000000000000000000a1';
 const client={readContract:async({address,functionName,args=[]})=>{
  if(address===provider)return oracle;if(address===oracle&&functionName==='BASE_CURRENCY')return '0x0000000000000000000000000000000000000000';
  if(address===oracle&&functionName==='BASE_CURRENCY_UNIT')return 100000000n;if(address===pool&&functionName==='getUserEMode')return 1n;
  if(address===pool&&functionName==='getEModeCategoryData')return {ltv:8000,liquidationThreshold:8500,liquidationBonus:10100,priceSource:'0x0000000000000000000000000000000000000000',label:'Stablecoins'};
  if(address===oracle&&functionName==='getAssetPrice'&&args[0]===asset)return 250000000000n;
  throw new Error('Unexpected mock call '+functionName);
 }};
 const result=await fetchAaveRiskData(client,'0x0000000000000000000000000000000000000001',[{asset,symbol:'USDC',decimals:6,reserveEModeCategoryId:1,collateralEnabled:true,collateralRaw:'1000000',stableDebtRaw:'0',variableDebtRaw:'0',reserveLtvBps:7500,reserveLiquidationThresholdBps:8000,reserveLiquidationBonusBps:10500}],pool,provider);
 assert.equal(result.eModePriceRaw,null);assert.equal(result.prices[0].pricingMode,'asset-oracle');assert.equal(result.positionRisk[0].collateralValueBaseCurrency,'2500');
});

test('does not label non-USD oracle base currency as USD',async()=>{
 const provider='0x00000000000000000000000000000000000000f1',oracle='0x00000000000000000000000000000000000000f2',base='0x00000000000000000000000000000000000000f3',pool='0x00000000000000000000000000000000000000f0';
 const client={readContract:async({address,functionName})=>{
  if(address===provider)return oracle;if(address===oracle&&functionName==='BASE_CURRENCY')return base;if(address===oracle&&functionName==='BASE_CURRENCY_UNIT')return 100000000n;if(address===pool)return 0n;throw new Error('Unexpected mock call');
 }};
 const result=await fetchAaveRiskData(client,'0x0000000000000000000000000000000000000001',[],pool,provider);
 assert.equal(result.usdValuationVerified,false);assert.equal(result.baseCurrency,base);
});

test('retains reserve bonus when collateral is outside the active E-Mode category',async()=>{
 const pool='0x00000000000000000000000000000000000000f0',provider='0x00000000000000000000000000000000000000f1',oracle='0x00000000000000000000000000000000000000f2',asset='0x00000000000000000000000000000000000000a1';
 const client={readContract:async({address,functionName,args=[]})=>{
  if(address===provider)return oracle;if(address===oracle&&functionName==='BASE_CURRENCY')return '0x0000000000000000000000000000000000000000';
  if(address===oracle&&functionName==='BASE_CURRENCY_UNIT')return 100000000n;if(address===pool&&functionName==='getUserEMode')return 1n;
  if(address===pool&&functionName==='getEModeCategoryData')return {ltv:8000,liquidationThreshold:8500,liquidationBonus:10100,priceSource:'0x0000000000000000000000000000000000000000',label:'Stablecoins'};
  if(address===oracle&&functionName==='getAssetPrice'&&args[0]===asset)return 250000000000n;
  throw new Error('Unexpected mock call '+functionName);
 }};
 const result=await fetchAaveRiskData(client,'0x0000000000000000000000000000000000000001',[{asset,symbol:'USDC',decimals:6,reserveEModeCategoryId:2,collateralEnabled:true,collateralRaw:'1000000',stableDebtRaw:'0',variableDebtRaw:'0',reserveLtvBps:7500,reserveLiquidationThresholdBps:8000,reserveLiquidationBonusBps:10500}],pool,provider);
 assert.equal(result.positionRisk[0].collateralEligibleByEMode,false);assert.equal(result.positionRisk[0].effectiveLiquidationBonusBps,10500);assert.equal(result.prices[0].effectiveOraclePriceRaw,'250000000000');
});
