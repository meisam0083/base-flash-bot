# Base Flash Bot

A Persian-first, mobile-friendly **Flash Loan arbitrage simulator** for Base.

## Current stage: simulation only

This first version is a transparent calculator. It does **not** connect to a wallet, request a private key, send transactions, borrow funds, or execute swaps. Prices are entered by the user; no fabricated live prices or profits are displayed.

### Run locally
Open `index.html` in a modern browser. No build step, API key, paid service, or Android Studio is required.

### What it does
- Estimate gross and net arbitrage profit from two manually entered quotes.
- Include combined borrowing/DEX fees, slippage allowance, and estimated gas cost.
- Show a clear profitable / unprofitable / incomplete result.
- Save simulation history locally in the current browser.
- Responsive Persian RTL dashboard.

### Important limitations
A positive calculator result is only a theoretical estimate, not an executable arbitrage opportunity. It does not account for all real-world risks such as changing pool state, MEV, failed transactions, route liquidity, token taxes, oracle/quote latency, or exact protocol repayment rules.

**Live execution is intentionally disabled.** Before any live mode is considered, the project needs verified Base contract addresses and ABIs, protocol-specific flash-loan callback/repayment integration, DEX router adapters, fork tests, security review, and explicit owner approval. Never paste a wallet private key into this web page or commit secrets to GitHub.

## Project structure
- `index.html` — dashboard
- `styles.css` — responsive RTL styling
- `app.js` — simulation and local history

## Roadmap
1. Transparent manual-quote simulator (current).
2. Read-only Base market data and route discovery with source timestamps.
3. Base mainnet fork tests and protocol adapter verification.
4. Independent security review.
5. Live execution only after separate explicit approval and secure server-side key management.

No income or daily profit is guaranteed.