import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeUserReserveFlags, decodeReserveConfiguration, fetchUserReservePositions } from '../src/aave-positions.js';

test('decodes Aave user reserve bitmap using two bits per reserve', () => {
  const bitmap = (1n << 1n) | (1n << 4n);
  assert.deepEqual(decodeUserReserveFlags(bitmap, 0), { borrowing: false, collateral: true });
  assert.deepEqual(decodeUserReserveFlags(bitmap, 2), { borrowing: true, collateral: false });
  assert.deepEqual(decodeUserReserveFlags(bitmap, 1), { borrowing: false, collateral: false });
});

test('decodes reserve decimals and liquidation bonus from configuration bitmap', () => {
  const config = (6n << 48n) | (10500n << 32n) | (1n << 56n);
  assert.deepEqual(decodeReserveConfiguration(config), {
    decimals: 6, liquidationBonusBps: 10500, active: true, frozen: false, paused: false
  });
});

test('reads only active user collateral and variable debt reserve balances', async () => {
  const assetA = '0x00000000000000000000000000000000000000a1';
  const assetB = '0x00000000000000000000000000000000000000b2';
  const aToken = '0x00000000000000000000000000000000000000a2';
  const debtToken = '0x00000000000000000000000000000000000000b3';
  const pool = '0x00000000000000000000000000000000000000f0';
  const user = '0x0000000000000000000000000000000000000001';
  const calls = [];
  const client = {
    readContract: async ({ address, functionName, args = [] }) => {
      calls.push({ address, functionName });
      if (functionName === 'getReservesList') return [assetA, assetB];
      if (functionName === 'getUserConfiguration') return { data: (1n << 1n) | (1n << 2n) };
      if (functionName === 'getReserveData' && address === pool && args[0] === assetA) {
        return {
          configuration: { data: (18n << 48n) | (11000n << 32n) | (1n << 56n) },
          aTokenAddress: aToken,
          stableDebtTokenAddress: '0x0000000000000000000000000000000000000000',
          variableDebtTokenAddress: '0x0000000000000000000000000000000000000000'
        };
      }
      if (functionName === 'getReserveData' && address === pool) {
        return {
          configuration: { data: (6n << 48n) | (10500n << 32n) | (1n << 56n) },
          aTokenAddress: '0x0000000000000000000000000000000000000000',
          stableDebtTokenAddress: '0x0000000000000000000000000000000000000000',
          variableDebtTokenAddress: debtToken
        };
      }
      if (functionName === 'balanceOf' && address === aToken) return 2n * 10n ** 18n;
      if (functionName === 'balanceOf' && address === debtToken) return 50n * 10n ** 6n;
      if (functionName === 'symbol' && address === assetA) return 'WETH';
      if (functionName === 'symbol' && address === assetB) return 'USDC';
      if (functionName === 'decimals' && address === assetA) return 18;
      if (functionName === 'decimals' && address === assetB) return 6;
      throw new Error('Unexpected mocked read: ' + functionName + ' at ' + address);
    }
  };

  const rows = await fetchUserReservePositions(client, user, pool);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].symbol, 'WETH');
  assert.equal(rows[0].collateralAmount, '2');
  assert.equal(rows[0].collateralEnabled, true);
  assert.equal(rows[0].reserveLiquidationBonusBps, 11000);
  assert.equal(rows[0].effectiveLiquidationBonusVerified, false);
  assert.equal(rows[1].symbol, 'USDC');
  assert.equal(rows[1].variableDebtAmount, '50');
  assert.equal(rows[1].borrowing, true);
  assert.equal(rows[1].debtCoverage, 'stable-and-variable');
  assert.equal(rows[1].stableDebtAmount, '0');
});
