# Base Liquidation Engine — implementation specification

## Product goal
Turn Base Flash Bot from a token-price spread demo into a Base lending-liquidation monitor and, only after validation, an atomic flash-loan liquidator. The design is inspired by the public workflow described by Rasadbin: continuously discover eligible collateralized loans, estimate liquidation proceeds, fund repayment with a flash loan, repay the flash loan in the same transaction, and route the remaining profit to the configured wallet.

## Important distinction
This repository currently contains a read-only DEX scanner and profit calculator. It does NOT yet discover borrower positions, execute liquidations, request flash loans, or transfer profits. This document records the actual next implementation target; it is not a claim that those features are live.

## Base market scope
Start with lending protocols that have verifiable deployed markets on Base:
- Aave V3: enumerate supported reserves and borrower positions; use on-chain account data / liquidation rules. A position is eligible only when its current health factor is below 1 at execution time.
- Morpho: add only after selecting the exact Base deployment and supported market contracts; query market/position state and apply that market's liquidation rules.
Do not infer protocol support from a brand name. Each integration must be pinned to verified chain ID, contract addresses, ABI/version, oracle source and deployment documentation.

## Pipeline
1. **Indexer / discovery** — backend worker reads Base RPC and a protocol-specific indexed data source. Maintain a candidate set; refresh candidates on relevant lending, repayment, collateral, oracle and liquidation events.
2. **Live validation** — immediately before execution, read the position and oracle values from chain. Reject stale, unhealthy-data, paused, unsupported or no-longer-liquidatable positions.
3. **Profit simulation** — calculate collateral seized using the protocol's exact liquidation bonus, close factor and debt-to-cover rules. Quote the actual sale route and subtract flash-loan premium, DEX fees, price impact, Base gas, builder/relay costs and safety margin. Reject unless minimum profit in the configured payout token remains positive.
4. **Fork simulation** — simulate the complete transaction against a recent Base fork. Verify approvals, callback, liquidation, collateral swap, flash-loan repayment and payout. Record gas and revert reason.
5. **Atomic executor** — audited receiver contract requests the flash loan, performs liquidation and swap, repays principal plus premium, then transfers only the residual profit to the owner wallet. Any failed check reverts the entire transaction.
6. **Private transaction delivery** — use a supported Base private transaction / builder route only after verifying availability and terms. Private submission reduces public-mempool exposure; it does not guarantee inclusion or profit.
7. **Operations** — persistent worker, health checks, structured logs, alerts, nonce management, RPC failover, pause switch, per-transaction caps and emergency stop.

## Fees and profitability
"Zero cost" cannot be assumed. Aave V3 flashLoanSimple has a premium; Aave flashLoan can waive the premium only for approved FLASH_BORROWER addresses. Network gas, DEX fees, slippage/price impact and possible private-relay costs still apply. Read the live premium and market parameters on-chain; never hardcode a fee as zero. A transaction that reverts before inclusion normally does not consume gas, but an included reverted transaction can consume gas.

## Wallet and key safety
- The payout wallet is an address only; it is not a private key.
- Never put a seed phrase or private key in browser code, GitHub, frontend settings, logs or committed environment files.
- Keep signing credentials in the backend secret manager / environment, with a dedicated low-risk executor wallet and strict spend/allowance limits.
- Initially run in read-only mode, then fork simulation, then explicit manual transaction approval. Autonomous mainnet execution stays disabled until contracts, integrations and security tests are independently reviewed.

## Required acceptance tests
- Correctly finds eligible and ineligible Aave positions using on-chain health factor.
- Re-checks eligibility in the transaction; stale candidates cannot execute.
- Computes liquidation amount and collateral using the exact protocol rules.
- Rejects candidates whose net profit is zero or negative after all costs.
- Fork test proves flash-loan callback, liquidation, swap, repayment and payout occur atomically.
- Any failed step reverts without leaving debt or partial token exposure.
- Owner-only controls, reentrancy protection, token allowlists, slippage/deadline limits, rescue policy and pause switch are tested.
- No mainnet execution until independent audit and user confirmation.

## Current status
The repository now has a read-only Aave event indexer and an initial reserve-position reader. It reads the user's reserve bitmap, aToken balance, stable and variable debt balances, token decimals, reserve flags and reserve-level liquidation bonus. Amounts are retained as exact decimal and raw integer strings. This remains discovery metadata only; it is not a profitability calculation or execution eligibility proof. No wallet signing or live transactions are included.


## Current read-only discovery limitations
- The historical candidate set is still reconstructed from Pool events starting at the configured AAVE_START_BLOCK. The indexer must finish catching up, and Pool-only logs can miss edge cases such as aToken transfers to a new owner. Do not describe the candidate list as a guaranteed complete list of all active borrowers.
- Reserve balances are read from the aToken and debt-token contracts. The current reader reports both stable and variable debt token balances, but the account Health Factor from Pool remains the authoritative aggregate risk indicator.
- The displayed reserve liquidation bonus is the reserve configuration value. A user's E-Mode category can override liquidation parameters; the effective E-Mode bonus and category-specific collateral/debt rules are not yet applied. The reader explicitly marks the effective bonus as unverified.
- Per-asset USD valuation through the market oracle, exact liquidation close-factor/debt-to-cover computation, protocol fees, swap quotes, gas and net-profit calculations remain outstanding.
- A candidate with Health Factor below 1.2 is a monitoring candidate only. It is not necessarily liquidatable, and eligibility must be rechecked immediately before any future transaction.
