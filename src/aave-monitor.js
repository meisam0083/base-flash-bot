import { createPublicClient, http, parseAbiItem, decodeEventLog } from 'viem';
import { base } from 'viem/chains';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchUserReservePositions } from './aave-positions.js';
import { fetchAaveRiskData } from './aave-risk-data.js';
import { fetchLiquidationCostContext, buildLiquidationOpportunities } from './aave-liquidation-profit.js';

export const BASE_CHAIN_ID = 8453;
export const AAVE_POOL_BASE = '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5';
export const AAVE_POOL_ADDRESSES_PROVIDER_BASE = '0xe20fCBdBfFC4Dd138cE8b2E6FBb6CB49777ad64D';
export const AAVE_POOL_DEPLOYMENT_BLOCK = 2357134n;
const poolAbi = [{type:'function',name:'getUserAccountData',stateMutability:'view',inputs:[{name:'user',type:'address'}],outputs:[{name:'totalCollateralBase',type:'uint256'},{name:'totalDebtBase',type:'uint256'},{name:'availableBorrowsBase',type:'uint256'},{name:'currentLiquidationThreshold',type:'uint256'},{name:'ltv',type:'uint256'},{name:'healthFactor',type:'uint256'}]}];
const events = [
  parseAbiItem('event Supply(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint16 indexed referralCode)'),
  parseAbiItem('event Borrow(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint8 interestRateMode,uint256 borrowRate,uint16 indexed referralCode)'),
  parseAbiItem('event Repay(address indexed reserve,address indexed user,address indexed repayer,uint256 amount,bool useATokens)'),
  parseAbiItem('event Withdraw(address indexed reserve,address indexed user,address indexed to,uint256 amount)'),
  parseAbiItem('event LiquidationCall(address indexed collateralAsset,address indexed debtAsset,address indexed user,uint256 debtCovered,uint256 liquidatedCollateralAmount,address liquidator,bool receiveAToken)')
];
const toNumber = (v, scale=1e8) => Number(v) / scale;
export const formatAccount = (address, data) => {
  const [collateral,debt,,,,hf] = data;
  const healthFactor = Number(hf) / 1e18;
  return { protocol:'Aave V3', chainId:BASE_CHAIN_ID, borrower:address, collateralUsd:toNumber(collateral), debtUsd:toNumber(debt), healthFactor, healthFactorRaw:BigInt(hf).toString(), status: healthFactor < 1 ? 'liquidatable-candidate' : healthFactor < 1.1 ? 'near-liquidation' : 'healthy', verifiedAt:new Date().toISOString(), executionEnabled:false };
};

export function createMonitor({rpcUrl, startBlock, publicClient, stateFile=path.resolve('.data/aave-index.json'), stateStore=null, scanOnGetLoans=true, confirmations=2, chunkSize=1500n, maxChunksPerTick=4, l1DataBytes=2048, slippageBps=100, liquidationGasUnits=700000n}={}) {
  if (startBlock === undefined || startBlock === null) throw new Error('AAVE_START_BLOCK is required: set the verified Aave Base Pool deployment block before indexing.');
  const initialStartBlock = BigInt(startBlock);
  if (initialStartBlock < 0n) throw new Error('AAVE_START_BLOCK must be zero or a positive block number.');
  if (!Number.isInteger(confirmations) || confirmations < 0) throw new Error('confirmations must be a non-negative integer.');
  if (BigInt(chunkSize) <= 0n) throw new Error('chunkSize must be greater than zero.');
  if (!Number.isInteger(maxChunksPerTick) || maxChunksPerTick < 1) throw new Error('maxChunksPerTick must be a positive integer.');
  const client = publicClient || createPublicClient({chain:base,transport:http(rpcUrl || 'https://mainnet.base.org',{timeout:20_000})});
  let cursor = initialStartBlock;
  let busy = false;
  let loaded = false;
  const candidates = new Set();
  let lastError = null;
  let latestBlock = null;
  let cachedLoans = [];
  let cachedLoansAt = 0;
  let loanRefreshPromise = null;
  let accountsChecked = 0;
  let accountReadErrors = 0;
  let lastAccountReadAt = null;
  let chunksProcessedLastTick = 0;
  let loanCursor = 0;
  let lastBatchAddresses = [];

  async function loadState() {
    if (loaded) return;
    let saved = null;
    if (stateStore) {
      saved = await stateStore.get('index', { type: 'json' });
    } else if (stateFile) {
      try { saved = JSON.parse(await fs.readFile(stateFile, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (saved) {
      if (saved.version !== 1 || saved.chainId !== BASE_CHAIN_ID || saved.pool?.toLowerCase() !== AAVE_POOL_BASE.toLowerCase()) {
        throw new Error('Stored Aave index state does not match this network or Pool.');
      }
      if (BigInt(saved.startBlock) !== initialStartBlock) throw new Error('Stored index uses a different AAVE_START_BLOCK; use the original value or reset the index file intentionally.');
      const savedCursor = BigInt(saved.nextBlock);
      if (savedCursor < initialStartBlock) throw new Error('Stored index cursor is invalid.');
      cursor = savedCursor;
      latestBlock = saved.latestBlock == null ? null : String(saved.latestBlock);
      loanCursor = Number.isSafeInteger(saved.loanCursor) && saved.loanCursor >= 0 ? saved.loanCursor : 0;
      for (const address of saved.candidates || []) {
        if (typeof address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(address)) candidates.add(address.toLowerCase());
      }
    }
    loaded = true;
  }

  async function saveState(nextBlock) {
    const snapshot = {version:1,chainId:BASE_CHAIN_ID,pool:AAVE_POOL_BASE,startBlock:initialStartBlock.toString(),nextBlock:nextBlock.toString(),latestBlock,loanCursor,candidates:[...candidates]};
    if (stateStore) {
      await stateStore.setJSON('index', snapshot);
      return;
    }
    if (!stateFile) return;
    const directory = path.dirname(stateFile);
    await fs.mkdir(directory,{recursive:true});
    const temporary = stateFile + '.tmp';
    await fs.writeFile(temporary,JSON.stringify(snapshot),{encoding:'utf8',mode:0o600});
    await fs.rename(temporary,stateFile);
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await loadState();
      const chainId = await client.getChainId();
      if (chainId !== BASE_CHAIN_ID) throw new Error(`Wrong chain: expected 8453, received ${chainId}`);
      const head = await client.getBlockNumber();
      latestBlock = head.toString();
      const safeHead = head > BigInt(confirmations) ? head - BigInt(confirmations) : 0n;
      chunksProcessedLastTick = 0;
      while (cursor <= safeHead && chunksProcessedLastTick < maxChunksPerTick) {
        const toBlock = cursor + BigInt(chunkSize) - 1n > safeHead ? safeHead : cursor + BigInt(chunkSize) - 1n;
        const logs = await client.getLogs({address:AAVE_POOL_BASE, fromBlock:cursor, toBlock, events});
        for (const log of logs) {
          try {
            const decoded = decodeEventLog({abi:events, data:log.data, topics:log.topics});
            const args = decoded.args;
            const candidate = args.onBehalfOf || args.user;
            if (candidate && /^0x[0-9a-fA-F]{40}$/.test(candidate)) candidates.add(candidate.toLowerCase());
          } catch {}
        }
        const nextBlock = toBlock + 1n;
        await saveState(nextBlock);
        cursor = nextBlock;
        chunksProcessedLastTick++;
      }
      if (chunksProcessedLastTick === 0) await saveState(cursor);
      lastError = null;
    } catch (error) {
      lastError = error.message || String(error);
    } finally { busy = false; }
  }

  async function getLoans({maxAccounts} = {}) {
    if (scanOnGetLoans) await tick();
    else await loadState();
    const batched = Number.isSafeInteger(maxAccounts) && maxAccounts > 0;
    if (!batched && Date.now() - cachedLoansAt < 15_000) return cachedLoans;
    if (loanRefreshPromise) return loanRefreshPromise;
    loanRefreshPromise = (async () => {
      const snapshotBlock = await client.getBlockNumber();
      const allAddresses = [...candidates];
      const addresses = batched && allAddresses.length
        ? Array.from({length:Math.min(maxAccounts,allAddresses.length)},(_,i)=>allAddresses[(loanCursor+i)%allAddresses.length])
        : allAddresses;
      lastBatchAddresses = batched ? addresses : allAddresses;
      if (batched && allAddresses.length) {
        loanCursor = (loanCursor + addresses.length) % allAddresses.length;
        await saveState(cursor);
      }
      const rows = [];
      let nextIndex = 0;
      let checked = 0;
      let failures = 0;
      let liquidationCostContextPromise = null;
      const worker = async () => {
        while (true) {
          const index = nextIndex++;
          if (index >= addresses.length) return;
          try {
            const data = await client.readContract({address:AAVE_POOL_BASE,abi:poolAbi,functionName:'getUserAccountData',args:[addresses[index]],blockNumber:snapshotBlock});
            checked++;
            const row = formatAccount(addresses[index],data);
            if (row.debtUsd > 0 && row.healthFactor < 1.2) {
              try {
                row.positions = await fetchUserReservePositions(client, addresses[index], AAVE_POOL_BASE, {blockNumber:snapshotBlock});
                row.reservePositionReadComplete = true;
              } catch (positionError) {
                row.positions = [];
                row.reservePositionReadComplete = false;
                row.positionDataError = positionError.message || String(positionError);
              }
              if (row.reservePositionReadComplete) {
                try {
                  row.riskData = await fetchAaveRiskData(client, addresses[index], row.positions, AAVE_POOL_BASE, AAVE_POOL_ADDRESSES_PROVIDER_BASE, {blockNumber:snapshotBlock});
                  row.riskDataReadComplete = true;
                  const aggregateCollateral = BigInt(data[0]);
                  const aggregateDebt = BigInt(data[1]);
                  const positionsCollateral = BigInt(row.riskData.totalCollateralBaseRaw);
                  const positionsDebt = BigInt(row.riskData.totalDebtBaseRaw);
                  const collateralDelta = aggregateCollateral - positionsCollateral;
                  const debtDelta = aggregateDebt - positionsDebt;
                  const abs = value => value < 0n ? -value : value;
                  const tolerance = 1n;
                  row.valuationReconciliation = {
                    snapshotBlock: snapshotBlock.toString(),
                    aggregateCollateralBaseRaw: aggregateCollateral.toString(),
                    positionsCollateralBaseRaw: positionsCollateral.toString(),
                    collateralDeltaBaseRaw: collateralDelta.toString(),
                    aggregateDebtBaseRaw: aggregateDebt.toString(),
                    positionsDebtBaseRaw: positionsDebt.toString(),
                    debtDeltaBaseRaw: debtDelta.toString(),
                    toleranceBaseRaw: tolerance.toString(),
                    matches: abs(collateralDelta) <= tolerance && abs(debtDelta) <= tolerance
                  };
                  if (row.valuationReconciliation.matches && row.healthFactorRaw && BigInt(row.healthFactorRaw) < 10n**18n && row.riskData.usdValuationVerified) {
                    try {
                      if (!liquidationCostContextPromise) {
                        liquidationCostContextPromise = fetchLiquidationCostContext(client, {
                          poolAddress:AAVE_POOL_BASE,
                          oracleAddress:row.riskData.oracleAddress,
                          blockNumber:snapshotBlock,
                          l1DataBytes:Number(l1DataBytes)
                        });
                      }
                      const costContext = await liquidationCostContextPromise;
                      row.liquidationOpportunities = await buildLiquidationOpportunities(client,row,{
                        poolAddress:AAVE_POOL_BASE,
                        oracleAddress:row.riskData.oracleAddress,
                        blockNumber:snapshotBlock,
                        costContext,
                        slippageBps:Number(slippageBps),
                        liquidationGasUnits:BigInt(liquidationGasUnits)
                      });
                      row.liquidationAnalysisStatus = 'estimated-read-only';
                    } catch (analysisError) {
                      row.liquidationOpportunities = [];
                      row.liquidationAnalysisStatus = 'unavailable';
                      row.liquidationAnalysisError = analysisError.message || String(analysisError);
                    }
                  } else {
                    row.liquidationOpportunities = [];
                    row.liquidationAnalysisStatus = row.healthFactorRaw && BigInt(row.healthFactorRaw) >= 10n**18n ? 'not-liquidatable-health-factor' : 'blocked-by-valuation-reconciliation';
                  }
                } catch (riskError) {
                  row.riskDataReadComplete = false;
                  row.riskDataError = riskError.message || String(riskError);
                }
              }
              rows.push(row);
            }
          } catch { failures++; }
        }
      };
      await Promise.all(Array.from({length:Math.min(8,addresses.length)},worker));
      rows.sort((a,b)=>a.healthFactor-b.healthFactor);
      accountsChecked = checked;
      accountReadErrors = failures;
      lastAccountReadAt = new Date().toISOString();
      if (!batched) {
        cachedLoans = rows;
        cachedLoansAt = Date.now();
      }
      return rows;
    })().finally(() => { loanRefreshPromise = null; });
    return loanRefreshPromise;
  }
  return {
    getStatus:()=>({chainId:BASE_CHAIN_ID,network:'Base Mainnet',protocol:'Aave V3',pool:AAVE_POOL_BASE,latestBlock,indexedThrough:cursor>initialStartBlock?(cursor-1n).toString():null,nextBlock:cursor.toString(),candidateCount:candidates.size,accountsChecked,accountReadErrors,lastAccountReadAt,ready:!lastError && latestBlock!==null && loaded,error:lastError,mode:'read-only',executionEnabled:false,chunksProcessedLastTick,catchUpRemainingBlocks:latestBlock!==null && cursor<=BigInt(latestBlock)?(BigInt(latestBlock)-cursor+1n).toString():'0'}),
    initialize:loadState,
    getLoans,
    getLastBatchAddresses:()=>[...lastBatchAddresses],
    tick
  };
}
