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


test('reconciles reserve-level values against Aave account totals at one pinned block',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'base-liquidator-reconcile-'));
  const stateFile=path.join(dir,'index.json');
  const user='0x0000000000000000000000000000000000000001';
  const asset='0x00000000000000000000000000000000000000a1';
  const aToken='0x00000000000000000000000000000000000000a2';
  const stableDebt='0x00000000000000000000000000000000000000a3';
  const variableDebt='0x00000000000000000000000000000000000000a4';
  const oracle='0x00000000000000000000000000000000000000f2';
  const provider=AAVE_POOL_ADDRESSES_PROVIDER_BASE;
  const config=(7500n)|(8000n<<16n)|(10500n<<32n)|(6n<<48n)|(1n<<56n);
  await fs.writeFile(stateFile,JSON.stringify({version:1,chainId:BASE_CHAIN_ID,pool:AAVE_POOL_BASE,startBlock:'1',nextBlock:'100',candidates:[user]}));
  const readBlocks=[];
  const client={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>100n,
    getGasPrice:async()=>1000000n,
    getBytecode:async()=> '0x6000',
    getLogs:async()=>[],
    readContract:async({address,functionName,args=[],blockNumber})=>{
      if(functionName==='FLASHLOAN_PREMIUM_TOTAL')return 5n;
      if(functionName==='getL1Fee')return 1000n;
      if(functionName==='getAssetPrice'&&args[0]==='0x4200000000000000000000000000000000000006')return 200000000000n;
      readBlocks.push(blockNumber);
      if(address===AAVE_POOL_BASE&&functionName==='getUserAccountData')return [100000000n,90000000n,0n,0n,0n,900000000000000000n];
      if(address===AAVE_POOL_BASE&&functionName==='getReservesList')return [asset];
      if(address===AAVE_POOL_BASE&&functionName==='getUserConfiguration')return {data:3n};
      if(address===AAVE_POOL_BASE&&functionName==='getReserveData')return {configuration:{data:config},id:0n,aTokenAddress:aToken,stableDebtTokenAddress:stableDebt,variableDebtTokenAddress:variableDebt};
      if(address===aToken&&functionName==='balanceOf')return 1000000n;
      if(address===stableDebt&&functionName==='balanceOf')return 0n;
      if(address===variableDebt&&functionName==='balanceOf')return 900000n;
      if(address===asset&&functionName==='symbol')return 'USDC';
      if(address===asset&&functionName==='decimals')return 6;
      if(address===provider&&functionName==='getPriceOracle')return oracle;
      if(address===oracle&&functionName==='BASE_CURRENCY')return '0x0000000000000000000000000000000000000000';
      if(address===oracle&&functionName==='BASE_CURRENCY_UNIT')return 100000000n;
      if(address===AAVE_POOL_BASE&&functionName==='getUserEMode')return 0n;
      if(address===oracle&&functionName==='getAssetPrice'&&args[0]===asset)return 100000000n;
      throw new Error('Unexpected mocked read '+functionName+' at '+address);
    }
  };
  const monitor=createMonitor({startBlock:1n,publicClient:client,stateFile});
  const rows=await monitor.getLoans();
  assert.equal(rows.length,1);
  assert.equal(rows[0].riskDataReadComplete,true);
  assert.equal(rows[0].valuationReconciliation.matches,true);
  assert.equal(rows[0].valuationReconciliation.snapshotBlock,'100');
  assert.equal(rows[0].valuationReconciliation.collateralDeltaBaseRaw,'0');
  assert.equal(rows[0].valuationReconciliation.debtDeltaBaseRaw,'0');
  assert.ok(readBlocks.every(block=>block===100n));
  assert.equal(rows[0].liquidationAnalysisStatus,'estimated-read-only');
  assert.equal(rows[0].liquidationOpportunities.length,1);
  assert.equal(rows[0].liquidationOpportunities[0].executionEnabled,false);
  await fs.rm(dir,{recursive:true,force:true});
});

test('persists and restores the Aave index through an async storage adapter',async()=>{
  const values=new Map();
  const stateStore={
    get:async key=>values.has(key)?structuredClone(values.get(key)):null,
    setJSON:async(key,value)=>{values.set(key,structuredClone(value));return {modified:true};}
  };
  const firstRanges=[];
  const firstClient={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>8n,
    getLogs:async({fromBlock,toBlock})=>{firstRanges.push([fromBlock,toBlock]);return [];}
  };
  const first=createMonitor({startBlock:1n,publicClient:firstClient,stateFile:null,stateStore,confirmations:0,chunkSize:5n});
  await first.tick();
  assert.deepEqual(firstRanges,[[1n,5n],[6n,8n]]);
  assert.equal(values.get('index').nextBlock,'9');
  assert.equal(values.get('index').latestBlock,'8');
  const secondRanges=[];
  const secondClient={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>10n,
    getLogs:async({fromBlock,toBlock})=>{secondRanges.push([fromBlock,toBlock]);return [];}
  };
  const second=createMonitor({startBlock:1n,publicClient:secondClient,stateFile:null,stateStore,confirmations:0,chunkSize:5n});
  await second.initialize();
  assert.equal(second.getStatus().nextBlock,'9');
  assert.equal(second.getStatus().latestBlock,'8');
  await second.tick();
  assert.deepEqual(secondRanges,[[9n,10n]]);
  assert.equal(values.get('index').nextBlock,'11');
});


test('scheduled loan batches rotate through candidates and persist their cursor',async()=>{
  const values=new Map();
  const addresses=Array.from({length:3},(_,i)=>'0x'+(i+1).toString(16).padStart(40,'0'));
  const stateStore={
    get:async key=>values.has(key)?structuredClone(values.get(key)):null,
    setJSON:async(key,value)=>{values.set(key,structuredClone(value));return {modified:true};}
  };
  const seen=[];
  const client={
    getChainId:async()=>BASE_CHAIN_ID,
    getBlockNumber:async()=>100n,
    getLogs:async()=>[],
    readContract:async({functionName,args})=>{
      if(functionName!=='getUserAccountData')throw new Error('Unexpected read');
      seen.push(args[0]);
      return [200000000n,100000000n,0n,0n,0n,1500000000000000000n];
    }
  };
  values.set('index',{version:1,chainId:BASE_CHAIN_ID,pool:AAVE_POOL_BASE,startBlock:'1',nextBlock:'101',latestBlock:'100',loanCursor:0,candidates:addresses});
  const first=createMonitor({startBlock:1n,publicClient:client,stateFile:null,stateStore});
  await first.getLoans({maxAccounts:2});
  assert.deepEqual(first.getLastBatchAddresses(),addresses.slice(0,2));
  assert.equal(values.get('index').loanCursor,2);
  const second=createMonitor({startBlock:1n,publicClient:client,stateFile:null,stateStore});
  await second.getLoans({maxAccounts:2});
  assert.deepEqual(second.getLastBatchAddresses(),[addresses[2],addresses[0]]);
  assert.equal(values.get('index').loanCursor,1);
  assert.equal(seen.length,4);
});
