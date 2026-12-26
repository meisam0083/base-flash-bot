import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAaveRiskData } from '../src/aave-risk-data.js';

const pool='0x00000000000000000000000000000000000000f0',provider='0x00000000000000000000000000000000000000f1',oracle='0x00000000000000000000000000000000000000f2',user='0x0000000000000000000000000000000000000001',asset='0x00000000000000000000000000000000000000a1',priceSource='0x00000000000000000000000000000000000000a2',zero='0x0000000000000000000000000000000000000000';
const position=(overrides={})=>({asset,symbol:'TEST',decimals:6,reserveId:2,reserveEModeCategoryId:1,collateralEnabled:true,borrowing:false,collateralRaw:'1000000',stableDebtRaw:'0',variableDebtRaw:'0',reserveLtvBps:7500,reserveLiquidationThresholdBps:8000,reserveLiquidationBonusBps:10500,...overrides});
const baseReads=async({address,functionName,args=[]})=>{
 if(address===provider&&functionName==='getPriceOracle')return oracle;
 if(address===oracle&&functionName==='BASE_CURRENCY')return zero;
 if(address===oracle&&functionName==='BASE_CURRENCY_UNIT')return 100000000n;
 if(address===pool&&functionName==='getUserEMode')return 1n;
 if(address===oracle&&functionName==='getAssetPrice'&&args[0]===asset)return 250000000000n;
 throw new Error('Unexpected mock call '+functionName);
};

test('uses modern E-Mode bitmaps and per-asset Oracle prices on current Aave deployments',async()=>{
 const client={readContract:async(args)=>{
  const {address,functionName,args:fnArgs=[]}=args;
  if(address===pool&&functionName==='getEModeCategoryCollateralConfig')return {ltv:9000,liquidationThreshold:9300,liquidationBonus:10200};
  if(address===pool&&functionName==='getEModeCategoryCollateralBitmap')return 1n<<2n;
  if(address===pool&&functionName==='getEModeCategoryBorrowableBitmap')return 1n<<2n;
  if(address===pool&&functionName==='getEModeCategoryLtvzeroBitmap')return 0n;
  if(address===pool&&functionName==='getIsEModeCategoryIsolated')return true;
  if(address===pool&&functionName==='getEModeCategoryLabel')return 'ETH correlated';
  return baseReads(args);
 }};
 const result=await fetchAaveRiskData(client,user,[position({reserveEModeCategoryId:0})],pool,provider);
 assert.equal(result.emodeDataFormat,'aave-v3-modern-bitmap');
 assert.equal(result.eMode.label,'ETH correlated');
 assert.equal(result.eMode.collateralBitmap,'4');
 assert.equal(result.eMode.borrowableBitmap,'4');
 assert.equal(result.eModePriceRaw,null);
 assert.equal(result.prices[0].pricingMode,'asset-oracle');
 assert.equal(result.positionRisk[0].collateralInEModeCategory,true);
 assert.equal(result.positionRisk[0].borrowableInEModeCategory,true);
 assert.equal(result.positionRisk[0].effectiveLtvBps,9000);
 assert.equal(result.positionRisk[0].effectiveLiquidationThresholdBps,9300);
 assert.equal(result.positionRisk[0].effectiveLiquidationBonusBps,10200);
 assert.equal(result.totalCollateralBaseCurrency,'2500');
});

test('sets LTV to zero for isolated E-Mode collateral outside its bitmap',async()=>{
 const client={readContract:async(args)=>{
  const {address,functionName}=args;
  if(address===pool&&functionName==='getEModeCategoryCollateralConfig')return {ltv:9000,liquidationThreshold:9300,liquidationBonus:10200};
  if(address===pool&&functionName==='getEModeCategoryCollateralBitmap')return 1n<<1n;
  if(address===pool&&functionName==='getEModeCategoryBorrowableBitmap')return 0n;
  if(address===pool&&functionName==='getEModeCategoryLtvzeroBitmap')return 0n;
  if(address===pool&&functionName==='getIsEModeCategoryIsolated')return true;
  if(address===pool&&functionName==='getEModeCategoryLabel')return 'Isolated';
  return baseReads(args);
 }};
 const result=await fetchAaveRiskData(client,user,[position({reserveId:2,reserveEModeCategoryId:0})],pool,provider);
 assert.equal(result.positionRisk[0].collateralInEModeCategory,false);
 assert.equal(result.positionRisk[0].effectiveLtvBps,0);
 assert.equal(result.positionRisk[0].effectiveLiquidationThresholdBps,8000);
 assert.equal(result.positionRisk[0].effectiveLiquidationBonusBps,10500);
});

test('sets E-Mode LTV to zero when reserve is in ltvzero bitmap',async()=>{
 const client={readContract:async(args)=>{
  const {address,functionName}=args;
  if(address===pool&&functionName==='getEModeCategoryCollateralConfig')return {ltv:9000,liquidationThreshold:9300,liquidationBonus:10200};
  if(address===pool&&functionName==='getEModeCategoryCollateralBitmap')return 1n<<2n;
  if(address===pool&&functionName==='getEModeCategoryBorrowableBitmap')return 1n<<2n;
  if(address===pool&&functionName==='getEModeCategoryLtvzeroBitmap')return 1n<<2n;
  if(address===pool&&functionName==='getIsEModeCategoryIsolated')return false;
  if(address===pool&&functionName==='getEModeCategoryLabel')return 'LTV zero';
  return baseReads(args);
 }};
 const result=await fetchAaveRiskData(client,user,[position()],pool,provider);
 assert.equal(result.positionRisk[0].effectiveLtvBps,0);
 assert.equal(result.positionRisk[0].effectiveLiquidationThresholdBps,9300);
});

test('falls back to legacy E-Mode custom price source only when modern getters are unavailable',async()=>{
 const client={readContract:async(args)=>{
  const {address,functionName,args:fnArgs=[]}=args;
  if(address===pool&&functionName==='getEModeCategoryCollateralConfig')throw new Error('unsupported selector');
  if(address===pool&&functionName==='getEModeCategoryData')return {ltv:8000,liquidationThreshold:8500,liquidationBonus:10100,priceSource,label:'Legacy stablecoins'};
  if(address===oracle&&functionName==='getAssetPrice'&&fnArgs[0]===priceSource)return 200000000000n;
  if(address===oracle&&functionName==='getAssetPrice'&&fnArgs[0]===asset)return 250000000000n;
  return baseReads(args);
 }};
 const result=await fetchAaveRiskData(client,user,[position({decimals:18,collateralRaw:(2n*10n**18n).toString(),reserveEModeCategoryId:1})],pool,provider);
 assert.equal(result.emodeDataFormat,'aave-v3-legacy-five-field');
 assert.equal(result.eMode.label,'Legacy stablecoins');
 assert.equal(result.eModePriceRaw,'200000000000');
 assert.equal(result.prices[0].effectiveOraclePriceRaw,'200000000000');
 assert.equal(result.prices[0].pricingMode,'legacy-emode-custom-price-source');
 assert.equal(result.positionRisk[0].effectiveLiquidationBonusBps,10100);
 assert.equal(result.positionRisk[0].effectiveLtvBps,8000);
});

test('does not label non-USD oracle base currency as USD',async()=>{
 const base='0x00000000000000000000000000000000000000f3';
 const client={readContract:async(args)=>{
  const {address,functionName}=args;
  if(address===provider)return oracle;
  if(address===oracle&&functionName==='BASE_CURRENCY')return base;
  if(address===oracle&&functionName==='BASE_CURRENCY_UNIT')return 100000000n;
  if(address===pool&&functionName==='getUserEMode')return 0n;
  throw new Error('Unexpected mock call');
 }};
 const result=await fetchAaveRiskData(client,user,[],pool,provider);
 assert.equal(result.usdValuationVerified,false);assert.equal(result.baseCurrency,base);
});

test('retains reserve bonus when collateral is outside legacy E-Mode category',async()=>{
 const client={readContract:async(args)=>{
  const {address,functionName,args:fnArgs=[]}=args;
  if(address===pool&&functionName==='getEModeCategoryCollateralConfig')throw new Error('legacy deployment');
  if(address===pool&&functionName==='getEModeCategoryData')return {ltv:8000,liquidationThreshold:8500,liquidationBonus:10100,priceSource:zero,label:'Stablecoins'};
  if(address===oracle&&functionName==='getAssetPrice'&&fnArgs[0]===asset)return 250000000000n;
  return baseReads(args);
 }};
 const result=await fetchAaveRiskData(client,user,[position({reserveEModeCategoryId:2})],pool,provider);
 assert.equal(result.positionRisk[0].collateralInEModeCategory,false);
 assert.equal(result.positionRisk[0].effectiveLiquidationBonusBps,10500);
 assert.equal(result.prices[0].effectiveOraclePriceRaw,'250000000000');
});
