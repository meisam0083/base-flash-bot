import { getStore } from '@netlify/blobs';
import { createMonitor, AAVE_POOL_DEPLOYMENT_BLOCK } from '../../../src/aave-monitor.js';

const env = (key, fallback = '') => {
  const value = Netlify.env.get(key);
  return value == null || value === '' ? fallback : value;
};

export function createNetlifyMonitor() {
  const stateStore = getStore({ name: 'aave-index', consistency: 'strong' });
  return createMonitor({
    rpcUrl: env('BASE_RPC_URL', 'https://mainnet.base.org'),
    startBlock: BigInt(env('AAVE_START_BLOCK', AAVE_POOL_DEPLOYMENT_BLOCK.toString())),
    stateFile: null,
    stateStore,
    scanOnGetLoans: false,
    confirmations: Number(env('AAVE_CONFIRMATIONS', '2')),
    chunkSize: BigInt(env('AAVE_LOG_CHUNK_SIZE', '1500')),
    maxChunksPerTick: Number(env('AAVE_MAX_CHUNKS_PER_TICK', '4')),
    l1DataBytes: Number(env('BASE_L1_DATA_BYTES', '2048')),
    slippageBps: Number(env('LIQUIDATION_SLIPPAGE_BPS', '100')),
    liquidationGasUnits: BigInt(env('LIQUIDATION_GAS_UNITS', '700000'))
  });
}

export { env };
