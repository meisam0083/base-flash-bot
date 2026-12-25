import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAccount, BASE_CHAIN_ID, AAVE_POOL_BASE, createMonitor } from '../src/aave-monitor.js';

test('formats Aave account values and marks liquidation candidates',()=>{
  const row=formatAccount('0x0000000000000000000000000000000000000001',[10000000000n,9000000000n,0n,0n,0n,999000000000000000n]);
  assert.equal(row.chainId,BASE_CHAIN_ID);
  assert.equal(row.collateralUsd,100);
  assert.equal(row.debtUsd,90);
  assert.equal(row.status,'liquidatable-candidate');
  assert.equal(row.executionEnabled,false);
});
test('refuses to start without an explicit historical index start block',()=>{
  assert.throws(()=>createMonitor({}),/AAVE_START_BLOCK is required/);
});
test('uses the verified Base Aave V3 Pool address',()=>{
  assert.equal(AAVE_POOL_BASE.toLowerCase(),'0xa238dd80c259a72e81d7e4664a9801593f98d1c5');
});
