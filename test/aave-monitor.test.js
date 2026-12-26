import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { formatAccount, BASE_CHAIN_ID, AAVE_POOL_BASE, AAVE_POOL_ADDRESSES_PROVIDER_BASE, AAVE_POOL_DEPLOYMENT_BLOCK, createMonitor } from '../src/aave-monitor.js';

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
test('uses the verified Base Aave V3 Pool address and deployment block',()=>{
  assert.equal(AAVE_POOL_BASE.toLowerCase(),'0xa238dd80c259a72e81d7e4664a9801593f98d1c5');
  assert.equal(AAVE_POOL_ADDRESSES_PROVIDER_BASE.toLowerCase(),'0xe20fc bdbffc4dd138ce8b2e6fbb6cb49777ad64d'.replace(' ',''));
  assert.equal(AAVE_POOL_DEPLOYMENT_BLOCK,2357134n);
});
test('persists the scan cursor and resumes from it after restart',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'base-liquidator-'));
  const stateFile=path.join(dir,'index.json');
  const firstRanges=[];
  const firstClient={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>6n,
    getLogs:async({fromBlock,toBlock})=>{firstRanges.push([fromBlock,toBlock]);return [];}
  };
  const first=createMonitor({startBlock:1n,publicClient:firstClient,stateFile,confirmations:0,chunkSize:5n});
  await first.tick();
  assert.deepEqual(firstRanges,[[1n,5n],[6n,6n]]);
  assert.equal(first.getStatus().nextBlock,'7');
  const saved=JSON.parse(await fs.readFile(stateFile,'utf8'));
  assert.equal(saved.nextBlock,'7');
  const secondRanges=[];
  const secondClient={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>10n,
    getLogs:async({fromBlock,toBlock})=>{secondRanges.push([fromBlock,toBlock]);return [];}
  };
  const second=createMonitor({startBlock:1n,publicClient:secondClient,stateFile,confirmations:0,chunkSize:5n});
  await second.tick();
  assert.deepEqual(secondRanges,[[7n,10n]]);
  assert.equal(second.getStatus().nextBlock,'11');
  await fs.rm(dir,{recursive:true,force:true});
});
test('rejects a stored index created for a different start block',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'base-liquidator-'));
  const stateFile=path.join(dir,'index.json');
  await fs.writeFile(stateFile,JSON.stringify({version:1,chainId:BASE_CHAIN_ID,pool:AAVE_POOL_BASE,startBlock:'10',nextBlock:'20',candidates:[]}));
  const client={getChainId:async()=>BASE_CHAIN_ID,getBlockNumber:async()=>30n,getLogs:async()=>[]};
  const monitor=createMonitor({startBlock:1n,publicClient:client,stateFile});
  await monitor.tick();
  assert.match(monitor.getStatus().error,/different AAVE_START_BLOCK/);
  await fs.rm(dir,{recursive:true,force:true});
});

test('limits concurrent account reads and reuses the short-lived loan cache',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'base-liquidator-cache-'));
  const stateFile=path.join(dir,'index.json');
  const addresses=Array.from({length:12},(_,i)=>'0x'+(i+1).toString(16).padStart(40,'0'));
  await fs.writeFile(stateFile,JSON.stringify({version:1,chainId:BASE_CHAIN_ID,pool:AAVE_POOL_BASE,startBlock:'1',nextBlock:'1',candidates:addresses}));
  let active=0;
  let peak=0;
  let accountReads=0;
  let ancillaryReads=0;
  const client={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>0n,
    getLogs:async()=>[],
    readContract:async({functionName})=>{
      active++;
      peak=Math.max(peak,active);
      await new Promise(resolve=>setTimeout(resolve,5));
      active--;
      if(functionName==='getUserAccountData'){
        accountReads++;
        return [200000000n,100000000n,0n,0n,0n,1000000000000000000n];
      }
      ancillaryReads++;
      throw new Error('Ancillary position reads intentionally unavailable in this concurrency-only test');
    }
  };
  const monitor=createMonitor({startBlock:1n,publicClient:client,stateFile});
  const first=await monitor.getLoans();
  assert.equal(first.length,12);
  assert.ok(peak<=8);
  assert.equal(accountReads,12);
  assert.equal(ancillaryReads,12);
  const second=await monitor.getLoans();
  assert.equal(second.length,12);
  assert.equal(accountReads,12);
  assert.equal(ancillaryReads,12);
  assert.equal(monitor.getStatus().accountsChecked,12);
  assert.equal(monitor.getStatus().accountReadErrors,0);
  await fs.rm(dir,{recursive:true,force:true});
});


test('bounds historical log indexing per tick and reports remaining backlog',async()=>{
  const ranges=[];
  const client={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>100n,
    getLogs:async({fromBlock,toBlock})=>{ranges.push([fromBlock,toBlock]);return [];}
  };
  const monitor=createMonitor({startBlock:1n,publicClient:client,stateFile:null,confirmations:0,chunkSize:10n,maxChunksPerTick:2});
  await monitor.tick();
  assert.deepEqual(ranges,[[1n,10n],[11n,20n]]);
  assert.equal(monitor.getStatus().indexedThrough,'20');
  assert.equal(monitor.getStatus().catchUpRemainingBlocks,'80');
  assert.equal(monitor.getStatus().chunksProcessedLastTick,2);
  await monitor.tick();
  assert.deepEqual(ranges.slice(2),[[21n,30n],[31n,40n]]);
});

test('retries loading a state file after a transient read failure',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'base-liquidator-retry-'));
  const stateFile=path.join(dir,'index.json');
  const client={getChainId:async()=>BASE_CHAIN_ID,getBlockNumber:async()=>1n,getLogs:async()=>[]};
  const monitor=createMonitor({startBlock:1n,publicClient:client,stateFile,confirmations:0});
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(stateFile,JSON.stringify({version:1,chainId:BASE_CHAIN_ID,pool:AAVE_POOL_BASE,startBlock:'1',nextBlock:'1',candidates:[]}));
  await monitor.tick();
  assert.equal(monitor.getStatus().ready,true);
  await fs.rm(dir,{recursive:true,force:true});
});
