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
3. Value reserves only in the oracle's reported base currency. Label values USD only when the oracle base currency is the zero address (USD convention); otherwise preserve the base-currency address.
4. Decode each reserve's E-Mode category from the legacy reserve-configuration bitmap and compare it with the user's active E-Mode before applying category liquidation parameters.
5. Calculate exact close factor, debt-to-cover, collateral seizure, protocol fee, DEX quote, flash-loan premium, gas, slippage and net profit.
6. Simulate the complete transaction against a recent Base fork.
7. Only after independent review, build and audit an atomic flash-loan executor. Mainnet execution remains disabled until explicit user approval.

## Wallet and key safety
- Payout wallet is a public address only.
- Never put a seed phrase or private key in browser code, GitHub, frontend settings, logs or committed environment files.
- Keep signing credentials in a backend secret manager with strict spend limits.
- No mainnet execution before independent audit and explicit user confirmation.

## Current status
The read-only monitor reads Aave reserve balances, reserve IDs, reserve E-Mode category IDs, the user's E-Mode category, the five-field legacy getEModeCategoryData response, and market Oracle prices. For collateral enabled in the user's active category, the category liquidation bonus is exposed as the effective bonus; otherwise the reserve bonus is retained. The category price source is recorded but not yet used to override oracle price reads. Oracle base currency is preserved and values are labelled USD only when the base currency is the zero address. This is risk metadata, not a liquidation-profit calculation or execution eligibility proof.

## Remaining limitations
- Event-derived borrower discovery can miss accounts and must not be described as exhaustive.
- The deployed Base Pool ABI must still be checked against live RPC responses; this implementation follows the documented legacy five-field E-Mode return and legacy reserve configuration layout.
- E-Mode custom priceSource is recorded but not yet applied to asset price valuation.
- USD valuation does not imply a token amount has been valued; exact fixed-point arithmetic and reserve decimals must be used downstream.
- Close factor, debt-to-cover, protocol fee, swap quotes, gas, flash-loan premium, slippage and net-profit calculations remain outstanding.
- Health Factor below 1.2 is a monitoring candidate only. Eligibility must be rechecked immediately before any future transaction.
- No wallet signing, flash-loan execution or live transactions are included.
