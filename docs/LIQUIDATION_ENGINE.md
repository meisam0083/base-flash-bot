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
4. Decode reserve decimals, LTV, liquidation threshold, liquidation bonus and E-Mode category from the reserve configuration. Compare the user's E-Mode category with each reserve category.
5. For matching E-Mode reserves, use the category's custom price source when nonzero, exactly as Aave V3 GenericLogic does; otherwise use the reserve's own Oracle price. The custom price source is queried through Aave Oracle getAssetPrice(priceSource), not treated as a Chainlink aggregator address.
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
The read-only monitor reads Aave reserve balances, reserve IDs, reserve decimals, reserve LTV/liquidation threshold/bonus, reserve E-Mode category IDs, the user's E-Mode category, the legacy five-field getEModeCategoryData response, and market Oracle prices. For matching E-Mode reserves, it now applies the configured custom price source when nonzero, matching Aave V3's pricing path. It returns per-position collateral and debt valuation in the Oracle base currency with raw integer values and exact decimal strings. USD labels are used only when BASE_CURRENCY is the zero address. This is risk metadata, not a liquidation-profit calculation or execution eligibility proof.

## Remaining limitations
- Event-derived borrower discovery can miss accounts and must not be described as exhaustive.
- The deployed Base Pool ABI and E-Mode return layout still require live Base RPC confirmation against the current deployment; this code follows the legacy five-field getEModeCategoryData interface currently used by the integration.
- The Oracle base-currency unit must be a power of ten for decimal formatting; otherwise raw values remain available and formatted valuation is null.
- Aave account aggregate values should be reconciled against the sum of reserve-level values before considering this data production-verified.
- Close factor, debt-to-cover, protocol fee, swap quotes, gas, flash-loan premium, slippage and net-profit calculations remain outstanding.
- Health Factor below 1.2 is a monitoring candidate only. Eligibility must be rechecked immediately before any future transaction.
- No wallet signing, flash-loan execution or live transactions are included.
