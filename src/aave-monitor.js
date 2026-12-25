import { createPublicClient, http, parseAbiItem, getEventSelector, decodeEventLog } from 'viem';
import { base } from 'viem/chains';

export const BASE_CHAIN_ID = 8453;
export const AAVE_POOL_BASE = '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5';
const poolAbi = [{type:'function',name:'getUserAccountData',stateMutability:'view',inputs:[{name:'user',type:'address'}],outputs:[{name:'totalCollateralBase',type:'uint256'},{name:'totalDebtBase',type:'uint256'},{name:'availableBorrowsBase',type:'uint256'},{name:'currentLiquidationThreshold',type:'uint256'},{name:'ltv',type:'uint256'},{name:'healthFactor',type:'uint256'}]}];
const events = [
  parseAbiItem('event Supply(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint16 indexed referralCode)'),
  parseAbiItem('event Borrow(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint8 interestRateMode,uint256 borrowRate,uint16 indexed referralCode)'),
  parseAbiItem('event Repay(address indexed reserve,address indexed user,address indexed repayer,uint256 amount,bool useATokens)'),
  parseAbiItem('event Withdraw(address indexed reserve,address indexed user,address indexed to,uint256 amount)'),
  parseAbiItem('event LiquidationCall(address indexed collateralAsset,address indexed debtAsset,address indexed user,uint256 debtCovered,uint256 liquidatedCollateralAmount,address liquidator,bool receiveAToken)')
];
const selectors = events.map(getEventSelector);
const toNumber = (v, scale=1e8) => Number(v) / scale;
export const formatAccount = (address, data) => {
  const [collateral,debt,,,,hf] = data;
  const healthFactor = Number(hf) / 1e18;
  return { protocol:'Aave V3', chainId:BASE_CHAIN_ID, borrower:address, collateralUsd:toNumber(collateral), debtUsd:toNumber(debt), healthFactor, status: healthFactor < 1 ? 'liquidatable-candidate' : healthFactor < 1.1 ? 'near-liquidation' : 'healthy', verifiedAt:new Date().toISOString(), executionEnabled:false };
};

export function createMonitor({rpcUrl, startBlock, publicClient}={}) {
  if (!startBlock && startBlock !== 0) throw new Error('AAVE_START_BLOCK is required: set the verified Aave Base Pool deployment block before indexing.');
  const client = publicClient || createPublicClient({chain:base,transport:http(rpcUrl || 'https://mainnet.base.org',{timeout:20_000})});
  let cursor = BigInt(startBlock);
  let busy = false;
  const candidates = new Set();
  let lastError = null;
  let latestBlock = null;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const chainId = await client.getChainId();
      if (chainId !== BASE_CHAIN_ID) throw new Error(`Wrong chain: expected 8453, received ${chainId}`);
      const head = await client.getBlockNumber();
      latestBlock = head.toString();
      const chunk = 1500n;
      while (cursor <= head) {
        const toBlock = cursor + chunk - 1n > head ? head : cursor + chunk - 1n;
        const logs = await client.getLogs({address:AAVE_POOL_BASE, fromBlock:cursor, toBlock, events});
        for (const log of logs) {
          try {
            const decoded = decodeEventLog({abi:events, data:log.data, topics:log.topics});
            const a = decoded.args;
            const candidate = a.onBehalfOf || a.user;
            if (candidate && /^0x[0-9a-fA-F]{40}$/.test(candidate)) candidates.add(candidate.toLowerCase());
          } catch {}
        }
        cursor = toBlock + 1n;
      }
      lastError = null;
    } catch (error) {
      lastError = error.message || String(error);
    } finally { busy = false; }
  }
  async function getLoans() {
    await tick();
    const rows = [];
    for (const address of candidates) {
      try {
        const data = await client.readContract({address:AAVE_POOL_BASE,abi:poolAbi,functionName:'getUserAccountData',args:[address]});
        const row = formatAccount(address,data);
        if (row.debtUsd > 0 && row.healthFactor < 1.2) rows.push(row);
      } catch {}
    }
    rows.sort((a,b)=>a.healthFactor-b.healthFactor);
    return rows;
  }
  return {
    getStatus:()=>({chainId:BASE_CHAIN_ID,network:'Base Mainnet',protocol:'Aave V3',pool:AAVE_POOL_BASE,latestBlock,indexedThrough:cursor>0n?(cursor-1n).toString():null,candidateCount:candidates.size,ready:!lastError && latestBlock!==null,error:lastError,mode:'read-only',executionEnabled:false}),
    getLoans,
    tick
  };
}
