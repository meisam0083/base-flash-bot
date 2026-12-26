# Base Liquidation Engine — implementation specification

## Product goal
Build a Base lending-liquidation monitor and, only after validation, an atomic flash-loan liquidator. The intended pipeline discovers collateralized loans, estimates liquidation proceeds, funds repayment with a flash loan, repays it in the same transaction, and routes residual profit to the configured wallet.

## Important distinction
The repository currently contains read-only discovery and risk-data reads. It does NOT execute liquidations, request flash loans, or transfer profits.

## Base market scope
Start with Aave V3 on Base. Every integration must be pinned to verified chain ID, contract addresses, ABI/version, oracle source and deployment documentation.

## Pipeline
1. Index borrower candidates from Aave Pool events; do not claim the event-derived list is exhaustive.
2. Read account Health Factor, reserve balances, user E-Mode and the market Price Oracle.
3. Value reserves only in the oracle's reported base currency. Label values USD only when the oracle base currency is the zero address.
4. Decode reserve decimals, LTV, liquidation threshold, liquidation bonus and reserve ID from the reserve configuration/data. Treat reserve-config E-Mode category bits as deprecated on modern deployments; use the user's E-Mode collateral, borrowable and LTV-zero bitmaps keyed by reserve ID.
5. On modern Aave deployments, apply E-Mode collateral parameters from getEModeCategoryCollateralConfig and membership bitmaps; use the asset's own Aave Oracle price because the deprecated legacy priceSource is zero. Retain the legacy custom-price-source path only as a backwards-compatible fallback.
6. Calculate collateral and stable/variable debt values using integer fixed-point arithmetic; retain raw token balances, raw oracle prices, effective price source and base-currency values.
7. Calculate exact close factor, debt-to-cover, collateral seizure, protocol fee, DEX quote, flash-loan premium, gas, slippage and net profit.
8. Simulate the complete transaction against a recent Base fork.
9. Only after independent review, build and audit an atomic flash-loan executor. Mainnet execution remains disabled until explicit user approval.

## Wallet and key safety
- Payout wallet is a public address only.
- Never put a seed phrase or private key in browser code, GitHub, frontend settings, logs or committed environment files.
- Keep signing credentials in a backend secret manager with strict spend limits.
- No mainnet execution before independent audit and explicit user confirmation.

## Current status
The live, read-only Base verification passed on 2026-12-26 using the PublicNode Base RPC endpoint. It confirmed chain ID 8453; deployed bytecode at the Aave Pool, PoolAddressesProvider and Oracle; provider.getPool() matching the configured Pool; zero-address USD base currency with BASE_CURRENCY_UNIT 100000000; 15 listed reserves; nonzero Oracle prices and matching token/config decimals for all 15 reserves; and both legacy and modern E-Mode getters. The PoolAddressesProvider constant was corrected to the full 20-byte address ending in D.

The monitor reads raw aToken, stable-debt and variable-debt balances; reserve IDs; token decimals; reserve LTV, liquidation threshold and liquidation bonus; Oracle prices; and base-currency valuations using integer arithmetic. Modern E-Mode handling uses collateral, borrowable and LTV-zero bitmaps keyed by reserve ID, plus the isolated flag and category collateral configuration. It uses each underlying asset's Oracle price on modern deployments and preserves the legacy custom-price-source path only for older deployments. USD labels are emitted only when BASE_CURRENCY is the zero address. Automated tests cover modern bitmap membership, isolated collateral, LTV-zero behavior, legacy fallback and exact valuation.

The monitor now reads account aggregates, reserve positions and Oracle prices at one pinned block, then emits a per-borrower valuationReconciliation result with raw deltas. An automated fixture confirms exact reconciliation. This remains read-only risk data, not a liquidation-profit calculation or execution eligibility proof. Live market verification confirms contract addresses and reserve metadata, but the reconciliation flag still needs to be observed on real indexed borrower accounts before production use. The event-derived candidate list is not exhaustive.

## Remaining limitations
- Event-derived borrower discovery can miss accounts and must not be described as exhaustive.
- Inspect valuationReconciliation.matches for real indexed borrowers; a mismatch must block downstream liquidation evaluation until explained.
- Close factor, debt-to-cover, protocol fee, swap quotes, gas, flash-loan premium, slippage and net-profit calculations remain outstanding.
- Health Factor below 1.2 is a monitoring candidate only. Eligibility must be rechecked immediately before any future transaction.
- No wallet signing, flash-loan execution or live transactions are included.
