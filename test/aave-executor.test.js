import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidationExecutor } from '../src/aave-executor.js';

const key='0x'+'11'.repeat(32);
const owner='0x0000000000000000000000000000000000000001';
const contract='0x0000000000000000000000000000000000000002';
const borrower='0x0000000000000000000000000000000000000003';
const collateral='0x0000000000000000000000000000000000000004';
const debt='0x0000000000000000000000000000000000000005';
const loan=[{
  borrower,healthFactor:0.9, riskDataReadComplete:true,
  valuationReconciliation:{matches:true},
  riskData:{usdValuationVerified:true,baseCurrencyUnit:'100000000',prices:[{asset:debt,effectiveOraclePriceRaw:'100000000'}]},
  liquidationAnalysisStatus:'estimated-read-only',
  liquidationOpportunities:[{
    borrower,collateralAsset:collateral,debtAsset:debt,profitable:true,
    forkSimulationPassed:true,actualDebtToCoverRaw:'1000000',minAmountOutAfterSlippageRaw:'1200000',
    netProfitRaw:'100000',gasCostDebtRaw:'10000',debtTokenDecimals:6,uniswapFeeTier:500
  }]
}];

const baseEnv={
  EXECUTION_ENABLED:'true',
  MAINNET_EXECUTION_CONFIRMATION:'I_ACCEPT_MAINNET_RISK',
  LIQUIDATOR_PRIVATE_KEY:key,
  LIQUIDATOR_CONTRACT_ADDRESS:contract,
  BASE_RPC_URL:'https://rpc.example',
  LIQUIDATION_MIN_NET_PROFIT_USD:'0.01'
};

function makeClients({ownerValue=owner,pausedValue=false,hash='0xabc'}={}) {
  const calls={simulated:null,written:null};
  return {
    calls,
    publicClient:{
      getChainId:async()=>8453,
      readContract:async({functionName})=>functionName==='owner'?ownerValue:pausedValue,
      simulateContract:async args=>{calls.simulated=args;return {request:{prepared:true}}}
    },
    walletClient:{writeContract:async request=>{calls.written=request;return hash}}
  };
}

test('execution is disabled unless explicitly enabled',async()=>{
  const executor=createLiquidationExecutor({getEnv:key=>key==='EXECUTION_ENABLED'?'false':baseEnv[key]});
  assert.deepEqual(await executor.executeBest(loan),{mode:'disabled',submitted:false});
});

test('requires a separate mainnet confirmation phrase',async()=>{
  const executor=createLiquidationExecutor({getEnv:key=>key==='MAINNET_EXECUTION_CONFIRMATION'?'':baseEnv[key]});
  const result=await executor.executeBest(loan);
  assert.equal(result.mode,'blocked');
  assert.equal(result.reason,'mainnet-confirmation-missing');
});

test('simulates before sending and uses the verified contract owner',async()=>{
  const clients=makeClients();
  const executor=createLiquidationExecutor({
    getEnv:key=>baseEnv[key],
    accountFactory:()=>({address:owner}),
    clientsFactory:()=>clients,
    now:()=>1_800_000_000_000
  });
  const result=await executor.executeBest(loan);
  assert.equal(result.mode,'submitted');
  assert.equal(result.hash,'0xabc');
  assert.ok(clients.calls.simulated);
  assert.ok(clients.calls.written);
  const params=clients.calls.simulated.args[0];
  assert.equal(params.borrower,borrower);
  assert.equal(params.minProfit.toString(),'115001');
  assert.equal(params.deadline,1_800_000_060n);
});

test('does not send if the signer is not the contract owner',async()=>{
  const clients=makeClients({ownerValue:'0x0000000000000000000000000000000000000099'});
  const executor=createLiquidationExecutor({
    getEnv:key=>baseEnv[key],
    accountFactory:()=>({address:owner}),
    clientsFactory:()=>clients
  });
  const result=await executor.executeBest(loan);
  assert.equal(result.reason,'signer-is-not-contract-owner');
  assert.equal(clients.calls.written,null);
});

test('does not send if the contract is paused',async()=>{
  const clients=makeClients({pausedValue:true});
  const executor=createLiquidationExecutor({
    getEnv:key=>baseEnv[key],
    accountFactory:()=>({address:owner}),
    clientsFactory:()=>clients
  });
  const result=await executor.executeBest(loan);
  assert.equal(result.reason,'executor-contract-paused');
  assert.equal(clients.calls.written,null);
});

test('rejects a non-Base RPC before reading the executor',async()=>{
  const clients=makeClients();
  clients.publicClient.getChainId=async()=>1;
  const executor=createLiquidationExecutor({
    getEnv:key=>baseEnv[key],
    accountFactory:()=>({address:owner}),
    clientsFactory:()=>clients
  });
  await assert.rejects(executor.executeBest(loan),/not Base Mainnet/);
});
