import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAaveRiskData } from '../src/aave-risk-data.js';

test('reads Aave oracle prices in the oracle base currency and user E-Mode', async()=>{
  const pool='0x00000000000000000000000000000000000000f0';
  const provider='0x00000000000000000000000000000000000000f1';
  const oracle='0x00000000000000000000000000000000000000f2';
  const user='0x0000000000000000000000000000000000000001';
  const asset='0x00000000000000000000000000000000000000a1';
  const client={readContract:async({address,functionName,args=[]})=>{
    if(address===provider && functionName==='getPriceOracle') return oracle;
    if(address===oracle && functionName==='BASE_CURRENCY') return '0x0000000000000000000000000000000000000000';
    if(address===oracle && functionName==='BASE_CURRENCY_UNIT') return 100000000n;
    if(address===pool && functionName==='getUserEMode') return 1n;
    if(address===pool && functionName==='getEModeCategoryData' && args[0]===1) return {
      ltv:8000, liquidationThreshold:8500, liquidationBonus:10100,
      priceSource:'0x0000000000000000000000000000000000000000',
      label:'Stablecoins', borrowableBitmap:3n, collateralBitmap:5n
    };
    if(address===oracle && functionName==='getAssetPrice' && args[0]===asset) return 250000000000n;
    throw new Error('Unexpected mock call '+functionName);
  }};
  const result=await fetchAaveRiskData(client,user,[{asset,symbol:'WETH',decimals:18}],pool,provider);
  assert.equal(result.baseCurrency,'USD');
  assert.equal(result.usdValuationVerified,true);
  assert.equal(result.userEMode,1);
  assert.equal(result.eMode.label,'Stablecoins');
  assert.equal(result.eMode.liquidationBonusBps,10100);
  assert.equal(result.prices[0].oraclePriceRaw,'250000000000');
  assert.equal(result.prices[0].oraclePriceBaseCurrency,'2500');
});

test('does not label non-USD oracle base currency as USD', async()=>{
  const provider='0x00000000000000000000000000000000000000f1';
  const oracle='0x00000000000000000000000000000000000000f2';
  const base='0x00000000000000000000000000000000000000f3';
  const pool='0x00000000000000000000000000000000000000f0';
  const client={readContract:async({address,functionName})=>{
    if(address===provider) return oracle;
    if(address===oracle && functionName==='BASE_CURRENCY') return base;
    if(address===oracle && functionName==='BASE_CURRENCY_UNIT') return 100000000n;
    if(address===pool) return 0n;
    throw new Error('Unexpected mock call');
  }};
  const result=await fetchAaveRiskData(client,'0x0000000000000000000000000000000000000001',[],pool,provider);
  assert.equal(result.usdValuationVerified,false);
  assert.equal(result.baseCurrency,base);
});
