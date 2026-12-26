import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http
} from 'viem';
import { base } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

const CONFIRMATION_PHRASE = 'I_ACCEPT_MAINNET_RISK';
const AAVE_POOL = '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5';
const ROUTER = '0x2626664c2603336E57B271c5C0b26F421741e481';

export const EXECUTOR_ABI = [
  { type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'paused', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  {
    type: 'function',
    name: 'executeLiquidation',
    stateMutability: 'nonpayable',
    inputs: [{
      name: 'p',
      type: 'tuple',
      components: [
        { name: 'borrower', type: 'address' },
        { name: 'collateralAsset', type: 'address' },
        { name: 'debtAsset', type: 'address' },
        { name: 'debtToCover', type: 'uint256' },
        { name: 'amountOutMinimum', type: 'uint256' },
        { name: 'minProfit', type: 'uint256' },
        { name: 'uniswapFee', type: 'uint24' },
        { name: 'deadline', type: 'uint256' }
      ]
    }],
    outputs: [{ name: 'profitPaid', type: 'uint256' }]
  }
];

function asBigInt(value, label) {
  try { return BigInt(value); }
  catch { throw new Error('Invalid numeric field: ' + label); }
}

function opportunityUsdCents(row, opportunity) {
  const price = row.riskData?.prices?.find(
    item => String(item.asset).toLowerCase() === String(opportunity.debtAsset).toLowerCase()
  );
  if (!price?.effectiveOraclePriceRaw || !row.riskData?.baseCurrencyUnit) return null;
  const decimals = BigInt(opportunity.debtTokenDecimals);
  const net = asBigInt(opportunity.netProfitRaw, 'netProfitRaw');
  const priceRaw = asBigInt(price.effectiveOraclePriceRaw, 'debt oracle price');
  const baseUnit = asBigInt(row.riskData.baseCurrencyUnit, 'base currency unit');
  if (net <= 0n || baseUnit <= 0n) return null;
  return net * priceRaw * 100n / ((10n ** decimals) * baseUnit);
}

export function createLiquidationExecutor({
  getEnv = key => process.env[key],
  now = () => Date.now(),
  accountFactory = privateKeyToAccount,
  clientsFactory = ({ account, rpcUrl }) => ({
    publicClient: createPublicClient({ chain: base, transport: http(rpcUrl) }),
    walletClient: createWalletClient({ account, chain: base, transport: http(rpcUrl) })
  })
} = {}) {
  return {
    async executeBest(loans) {
      if (getEnv('EXECUTION_ENABLED') !== 'true') return { mode: 'disabled', submitted: false };
      if (getEnv('MAINNET_EXECUTION_CONFIRMATION') !== CONFIRMATION_PHRASE) {
        return { mode: 'blocked', submitted: false, reason: 'mainnet-confirmation-missing' };
      }

      const privateKey = getEnv('LIQUIDATOR_PRIVATE_KEY');
      const contractAddress = getEnv('LIQUIDATOR_CONTRACT_ADDRESS');
      const rpcUrl = getEnv('BASE_RPC_URL') || 'https://mainnet.base.org';
      if (!privateKey || !/^0x[0-9a-fA-F]{64}$/.test(privateKey) || !contractAddress) {
        return { mode: 'blocked', submitted: false, reason: 'executor-wallet-or-contract-not-configured' };
      }

      const minProfitUsdCents = BigInt(Math.max(1, Math.round(Number(getEnv('LIQUIDATION_MIN_NET_PROFIT_USD') || '2') * 100)));
      const candidates = [];
      for (const row of Array.isArray(loans) ? loans : []) {
        if (row.riskDataReadComplete !== true || row.valuationReconciliation?.matches !== true ||
            row.riskData?.usdValuationVerified !== true || row.liquidationAnalysisStatus !== 'estimated-read-only') continue;
        for (const opportunity of row.liquidationOpportunities || []) {
          if (opportunity.profitable !== true || opportunity.forkSimulationPassed !== true || (!opportunity.uniswapFeeTier && opportunity.collateralAsset !== opportunity.debtAsset)) continue;
          const usdCents = opportunityUsdCents(row, opportunity);
          if (usdCents === null || usdCents < minProfitUsdCents) continue;
          candidates.push({ row, opportunity, usdCents });
        }
      }
      candidates.sort((a, b) => a.usdCents === b.usdCents ? 0 : a.usdCents > b.usdCents ? -1 : 1);
      const selected = candidates[0];
      if (!selected) return { mode: 'idle', submitted: false, reason: 'no-verified-profitable-opportunity' };

      const account = accountFactory(privateKey);
      const address = getAddress(contractAddress);
      const { publicClient, walletClient } = clientsFactory({ account, rpcUrl });
      const chainId = await publicClient.getChainId();
      if (chainId !== 8453) throw new Error('Execution RPC is not Base Mainnet.');
      const [owner, paused] = await Promise.all([
        publicClient.readContract({ address, abi: EXECUTOR_ABI, functionName: 'owner' }),
        publicClient.readContract({ address, abi: EXECUTOR_ABI, functionName: 'paused' })
      ]);
      if (String(owner).toLowerCase() !== String(account.address).toLowerCase()) {
        return { mode: 'blocked', submitted: false, reason: 'signer-is-not-contract-owner' };
      }
      if (paused) return { mode: 'blocked', submitted: false, reason: 'executor-contract-paused' };

      const op = selected.opportunity;
      const gasCost = asBigInt(op.gasCostDebtRaw, 'gasCostDebtRaw');
      const estimatedNet = asBigInt(op.netProfitRaw, 'netProfitRaw');
      const safetyMargin = gasCost / 2n + 1n;
      const params = {
        borrower: getAddress(op.borrower),
        collateralAsset: getAddress(op.collateralAsset),
        debtAsset: getAddress(op.debtAsset),
        debtToCover: asBigInt(op.actualDebtToCoverRaw, 'actualDebtToCoverRaw'),
        amountOutMinimum: asBigInt(op.minAmountOutAfterSlippageRaw, 'minAmountOutAfterSlippageRaw'),
        // Contract profit is measured before the externally paid transaction gas.
        // Add estimated gas back so the enforced remainder still covers estimated net profit.
        minProfit: estimatedNet + gasCost + safetyMargin,
        uniswapFee: Number(op.uniswapFeeTier || 0),
        deadline: BigInt(Math.floor(now() / 1000) + 60)
      };
      if (params.debtToCover <= 0n || params.amountOutMinimum <= 0n || params.minProfit <= 0n) {
        return { mode: 'blocked', submitted: false, reason: 'invalid-execution-amounts' };
      }

      const simulation = await publicClient.simulateContract({
        account,
        address,
        abi: EXECUTOR_ABI,
        functionName: 'executeLiquidation',
        args: [params]
      });
      const hash = await walletClient.writeContract(simulation.request);
      return {
        mode: 'submitted',
        submitted: true,
        hash,
        borrower: params.borrower,
        estimatedNetProfitUsd: Number(selected.usdCents) / 100,
        minProfitRaw: params.minProfit.toString()
      };
    }
  };
}
