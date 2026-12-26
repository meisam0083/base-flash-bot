const poolReadAbi = [
  { type: 'function', name: 'getReservesList', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address[]' }] },
  { type: 'function', name: 'getUserConfiguration', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ name: '', type: 'tuple', components: [{ name: 'data', type: 'uint256' }] }] },
  {
    type: 'function', name: 'getReserveData', stateMutability: 'view',
    inputs: [{ name: 'asset', type: 'address' }],
    outputs: [{ name: '', type: 'tuple', components: [
      { name: 'configuration', type: 'tuple', components: [{ name: 'data', type: 'uint256' }] },
      { name: 'liquidityIndex', type: 'uint128' },
      { name: 'currentLiquidityRate', type: 'uint128' },
      { name: 'variableBorrowIndex', type: 'uint128' },
      { name: 'currentVariableBorrowRate', type: 'uint128' },
      { name: 'currentStableBorrowRate', type: 'uint128' },
      { name: 'lastUpdateTimestamp', type: 'uint40' },
      { name: 'id', type: 'uint16' },
      { name: 'aTokenAddress', type: 'address' },
      { name: 'stableDebtTokenAddress', type: 'address' },
      { name: 'variableDebtTokenAddress', type: 'address' },
      { name: 'interestRateStrategyAddress', type: 'address' },
      { name: 'accruedToTreasury', type: 'uint128' },
      { name: 'unbacked', type: 'uint128' },
      { name: 'isolationModeTotalDebt', type: 'uint128' }
    ] }]
  }
];
const erc20ReadAbi = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint8' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'string' }] }
];

const ZERO = '0x0000000000000000000000000000000000000000';
const asBigInt = value => {
  if (typeof value === 'bigint') return value;
  if (Array.isArray(value)) return asBigInt(value[0]);
  if (value && typeof value === 'object' && 'data' in value) return asBigInt(value.data);
  if (typeof value === 'string') return BigInt(value);
  throw new Error('Unexpected Aave bitmap/configuration response.');
};

export function decodeUserReserveFlags(bitmapValue, reserveIndex) {
  const bitmap = asBigInt(bitmapValue);
  const borrowMask = 1n << (2n * BigInt(reserveIndex));
  const collateralMask = 1n << (2n * BigInt(reserveIndex) + 1n);
  return {
    borrowing: (bitmap & borrowMask) !== 0n,
    collateral: (bitmap & collateralMask) !== 0n
  };
}

export function decodeReserveConfiguration(configurationValue) {
  const data = asBigInt(configurationValue);
  return {
    decimals: Number((data >> 48n) & 0xffn),
    liquidationBonusBps: Number((data >> 32n) & 0xffffn),
    active: ((data >> 56n) & 1n) === 1n,
    frozen: ((data >> 57n) & 1n) === 1n,
    paused: ((data >> 60n) & 1n) === 1n
  };
}

const formatUnitsExact = (value, decimals) => {
  const raw = BigInt(value).toString();
  if (decimals === 0) return raw;
  const padded = raw.padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, '');
  return fraction ? whole + '.' + fraction : whole;
};

export async function fetchUserReservePositions(client, user, poolAddress) {
  const reserves = await client.readContract({
    address: poolAddress, abi: poolReadAbi, functionName: 'getReservesList'
  });
  const userConfig = await client.readContract({
    address: poolAddress, abi: poolReadAbi, functionName: 'getUserConfiguration', args: [user]
  });
  const bitmap = asBigInt(userConfig);
  const positions = [];

  for (let index = 0; index < reserves.length; index++) {
    const flags = decodeUserReserveFlags(bitmap, index);
    if (!flags.collateral && !flags.borrowing) continue;

    const asset = reserves[index];
    const reserve = await client.readContract({
      address: poolAddress, abi: poolReadAbi, functionName: 'getReserveData', args: [asset]
    });
    const config = decodeReserveConfiguration(reserve.configuration);
    const tokenReads = [];

    if (flags.collateral && reserve.aTokenAddress !== ZERO) {
      tokenReads.push(client.readContract({
        address: reserve.aTokenAddress, abi: erc20ReadAbi, functionName: 'balanceOf', args: [user]
      }));
    } else tokenReads.push(Promise.resolve(0n));

    if (flags.borrowing && reserve.stableDebtTokenAddress !== ZERO) {
      tokenReads.push(client.readContract({
        address: reserve.stableDebtTokenAddress, abi: erc20ReadAbi, functionName: 'balanceOf', args: [user]
      }));
    } else tokenReads.push(Promise.resolve(0n));

    if (flags.borrowing && reserve.variableDebtTokenAddress !== ZERO) {
      tokenReads.push(client.readContract({
        address: reserve.variableDebtTokenAddress, abi: erc20ReadAbi, functionName: 'balanceOf', args: [user]
      }));
    } else tokenReads.push(Promise.resolve(0n));

    const [collateralRaw, stableDebtRaw, variableDebtRaw, symbol, decimals] = await Promise.all([
      tokenReads[0], tokenReads[1], tokenReads[2],
      client.readContract({ address: asset, abi: erc20ReadAbi, functionName: 'symbol' }),
      client.readContract({ address: asset, abi: erc20ReadAbi, functionName: 'decimals' })
    ]);

    positions.push({
      asset,
      symbol,
      decimals: Number(decimals),
      collateralEnabled: flags.collateral,
      borrowing: flags.borrowing,
      collateralAmount: formatUnitsExact(collateralRaw, Number(decimals)),
      stableDebtAmount: formatUnitsExact(stableDebtRaw, Number(decimals)),
      variableDebtAmount: formatUnitsExact(variableDebtRaw, Number(decimals)),
      totalDebtAmount: formatUnitsExact(stableDebtRaw + variableDebtRaw, Number(decimals)),
      collateralRaw: collateralRaw.toString(),
      stableDebtRaw: stableDebtRaw.toString(),
      variableDebtRaw: variableDebtRaw.toString(),
      reserveLiquidationBonusBps: config.liquidationBonusBps,
      effectiveLiquidationBonusVerified: false,
      liquidationBonusNote: 'eMode override is not yet applied',
      reserveActive: config.active,
      reserveFrozen: config.frozen,
      reservePaused: config.paused,
      debtCoverage: 'stable-and-variable'
    });
  }

  return positions;
}
