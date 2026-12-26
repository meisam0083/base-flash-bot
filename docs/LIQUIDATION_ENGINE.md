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
4. Apply the user's E-Mode category and eligible collateral/borrowable bitmaps before treating reserve liquidation parameters as effective.
5. Calculate exact close factor, debt-to-cover, collateral seizure, protocol fee, DEX quote, flash-loan premium, gas, slippage and net profit.
6. Simulate the complete transaction against a recent Base fork.
7. Only after independent review, build and audit an atomic flash-loan executor. Mainnet execution remains disabled until explicit user approval.

## Wallet and key safety
- Payout wallet is a public address only.
- Never put a seed phrase or private key in browser code, GitHub, frontend settings, logs or committed environment files.
- Keep signing credentials in a backend secret manager with strict spend limits.
- No mainnet execution before independent audit and explicit user confirmation.

## Current status
The read-only Aave monitor reads reserve balances and now also reads the market Price Oracle address from PoolAddressesProvider, the oracle base currency and unit, per-reserve raw asset prices, the user's E-Mode id, and its category parameters/bitmaps when enabled. Raw oracle prices and base currency units are preserved as strings. USD is asserted only when the oracle base currency is the zero address. This is risk metadata, not a liquidation-profit calculation or execution eligibility proof.

## Remaining limitations
- Event-derived borrower discovery can miss accounts and must not be described as exhaustive.
- E-Mode category data is exposed for subsequent policy evaluation; reserve-specific collateral/debt eligibility still needs to be mapped against the category bitmaps and validated against the deployed Base Pool ABI.
- USD valuation does not imply a token amount has been valued; exact fixed-point arithmetic and reserve decimals must be used downstream.
- Close factor, debt-to-cover, effective liquidation bonus, protocol fee, swap quotes, gas, flash-loan premium, slippage and net-profit calculations remain outstanding.
- Health Factor below 1.2 is a monitoring candidate only. Eligibility must be rechecked immediately before any future transaction.
- No wallet signing, flash-loan execution or live transactions are included.
