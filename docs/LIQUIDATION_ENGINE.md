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
7. Calculate Aave close factor, debt-to-cover, collateral seizure, liquidation protocol fee, Uniswap V3 quote, flash-loan premium, Base execution/L1 data fee estimate, slippage and indicative net profit.
8. Simulate the complete transaction against a recent Base fork.
9. Only after independent review, build and audit an atomic flash-loan executor. Mainnet execution remains disabled until explicit user approval.

## Wallet and key safety
- Payout wallet is a public address only.
- Never put a seed phrase or private key in browser code, GitHub, frontend settings, logs or committed environment files.
- Keep signing credentials in a backend secret manager with strict spend limits.
- No mainnet execution before independent audit and explicit user confirmation.


## Option 3 — liquidation profitability estimator
Implemented as a read-only estimator:
- Uses the Aave liquidation close-factor rule: 50% of total account debt when HF is above 0.95 and both the selected debt reserve and collateral reserve are at least 2,000 base-currency units; otherwise the selected reserve debt may be fully covered.
- Applies the Aave 1,000-base-unit leftover/dust guard before reporting an eligible partial liquidation.
- Calculates collateral seizure using reserve/E-Mode liquidation bonus and the reserve's liquidation protocol fee (configuration bits 152–167).
- Requests live Uniswap V3 QuoterV2 exact-input quotes across fee tiers 100, 500, 3,000 and 10,000, selecting the highest output.
- Reads the Pool flash-loan premium, current gas price, WETH/USD Aave Oracle price and Base GasPriceOracle L1 data fee.
- Deducts flash-loan premium, gas converted into the debt token, an L1 data-fee estimate and configurable slippage from the quoted output.
- Defaults: 100 bps slippage, 700,000 liquidation gas units, and a 2,048-byte all-0xff synthetic L1 payload. These are configurable using LIQUIDATION_SLIPPAGE_BPS, LIQUIDATION_GAS_UNITS and BASE_L1_DATA_BYTES.

Important estimate limits:
- The liquidation gas budget is a conservative configurable assumption, not a measured executor gas simulation; the executor contract does not exist yet.
- The L1 fee uses a synthetic worst-case payload, not the eventual executor calldata.
- Uniswap V3 is the only DEX quote source in this phase; no route means no profitability estimate for that pair.
- The estimate is indicative and must be confirmed by a full Base fork simulation with the final executor bytecode and calldata.
- A positive estimate is not a guarantee of inclusion or profit. No transaction is signed or broadcast; executionEnabled remains false.

## Option 4 — Gemini advisory analysis
Implemented as an optional server-side advisory integration:
- Uses the official Gemini GenerateContent REST API with GEMINI_API_KEY sent only in the server request header.
- Defaults to gemini-3.8-flash; override with GEMINI_MODEL if the selected API key/project does not have access to that model.
- Adds GET /api/gemini/status and manual POST /api/gemini/analyze endpoints. The dashboard exposes a manual analysis action.
- Sends at most eight anonymized candidate summaries; borrower wallet addresses and raw reserve/account data are not sent.
- Requests schema-constrained JSON and validates the response before rendering it as text.
- Caches identical snapshots for five minutes and enforces a 30-second minimum interval between fresh requests. API errors, 429 responses and timeouts fail without stopping the Aave monitor.
- Gemini is strictly advisory. It cannot change Health Factor, oracle prices, close factor, debt-to-cover, profit calculations, eligibility or execution state.
- Configure GEMINI_API_KEY as a server environment secret. Optional GEMINI_MODEL defaults to gemini-3.8-flash. Never put the key in frontend code, browser storage, Git or public status responses.

This integration is code-complete but a live API handshake still requires a valid GEMINI_API_KEY in the deployed server environment. A successful CI test does not prove that the user's key has quota or model access.

## Current status
The live, read-only Base verification passed on 2026-12-26 using the PublicNode Base RPC endpoint. It confirmed chain ID 8453; deployed bytecode at the Aave Pool, PoolAddressesProvider and Oracle; provider.getPool() matching the configured Pool; zero-address USD base currency with BASE_CURRENCY_UNIT 100000000; 15 listed reserves; nonzero Oracle prices and matching token/config decimals for all 15 reserves; and both legacy and modern E-Mode getters. The PoolAddressesProvider constant was corrected to the full 20-byte address ending in D.

The monitor reads raw aToken, stable-debt and variable-debt balances; reserve IDs; token decimals; reserve LTV, liquidation threshold and liquidation bonus; Oracle prices; and base-currency valuations using integer arithmetic. Modern E-Mode handling uses collateral, borrowable and LTV-zero bitmaps keyed by reserve ID, plus the isolated flag and category collateral configuration. It uses each underlying asset's Oracle price on modern deployments and preserves the legacy custom-price-source path only for older deployments. USD labels are emitted only when BASE_CURRENCY is the zero address. Automated tests cover modern bitmap membership, isolated collateral, LTV-zero behavior, legacy fallback and exact valuation.

The monitor now reads account aggregates, reserve positions and Oracle prices at one pinned block, then emits a per-borrower valuationReconciliation result with raw deltas. An automated fixture confirms exact reconciliation. This remains read-only risk data, not a liquidation-profit calculation or execution eligibility proof. Live market verification confirms contract addresses and reserve metadata, but the reconciliation flag still needs to be observed on real indexed borrower accounts before production use. The event-derived candidate list is not exhaustive.

## Remaining limitations
- Event-derived borrower discovery can miss accounts and must not be described as exhaustive.
- Inspect valuationReconciliation.matches for real indexed borrowers; a mismatch must block downstream liquidation evaluation until explained.
- Profitability output remains indicative until a Base fork simulation measures the final executor transaction and confirms its exact gas/L1 data fee.
- Health Factor below 1.2 is a monitoring candidate only. Eligibility must be rechecked immediately before any future transaction.
- No wallet signing, flash-loan execution or live transactions are included.
