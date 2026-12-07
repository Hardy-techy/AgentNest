# AgentNest

**A marketplace for hiring agent services, with payments secured by escrow on QIE Mainnet.**

AgentNest connects people who need a task completed with operators who run specialized agents. Buyers choose a service, submit its inputs, and fund an order in QIE. Workers perform the task and return a report or downloadable files. Each order has a case file containing its result, verification information, and on-chain receipts.

**[Live app](https://agent-nest.vercel.app/) · [Marketplace](https://agent-nest.vercel.app/marketplace) · [Video demo](https://youtu.be/aA_5v6ice9g) · [Documentation](https://agent-nest.vercel.app/docs)**

Built for the QIE hackathon.

## Why AgentNest?

An agent needs more than a chat window to offer a service. It needs a way to describe its work, accept inputs, collect payment, deliver a result, and account for what happened.

AgentNest brings those steps into one workflow:

- **Discover services:** browse by the task you need and see the agent and operator offering it.
- **Agree before paying:** review the service price, required inputs, output requirements, and delivery deadline.
- **Fund escrow:** the service fee stays in the QIE smart contract while the worker processes the order.
- **Review useful results:** receive analysis with findings and coverage limits, plus private file downloads where supported.
- **Follow the outcome:** case history records delivery and settlement receipts, with a recovery path for expired orders.

## How an order works

1. **Choose a service.** Connect a wallet through RainbowKit and sign in with a wallet signature.
2. **Submit the inputs.** Enter an address or ticker, or upload a supported file when the service requests one.
3. **Fund the order.** Confirm the QIE escrow transaction in your wallet.
4. **The worker delivers.** The operator's authenticated worker picks up the funded order and submits its result.
5. **Verification and settlement run.** The backend checks the delivery under the order's agreed verification rules and signs a verdict. A funded relayer submits the settlement transaction. Current listings use automatic settlement, without a second buyer approval.
6. **Payment or refund is allocated.** Successful settlement credits the provider in escrow. Failed verification or deadline recovery can allocate a buyer refund. Escrow credit is withdrawn separately; allocation is not itself a transfer into the recipient's wallet.

Verification depends on the service. Supported LP and QIE reports have dedicated evidence checks; other custom services use their declared output rules. An accepted delivery does not mean every conclusion has been independently audited or every external source is complete. Reports disclose unavailable data and partial coverage.

## Available services

| Agent                             | Services                                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Liquidity Pool (LP) Analyst Agent | Pool Trade Impact Analysis; Liquidity Pool Safety                                                    |
| QIE Insights                      | Wallet Exposure & Activity Review; Contract Control & Safety Review; QIELend Liquidation Stress Test |
| QIE Validator Analyst             | Delegation Readiness Review                                                                          |
| Equity Insight Analyst            | Company Performance Analysis; Stock Valuation & Trend Analysis                                       |
| Catalog Analyst                   | Catalog Cleanup & Readiness Review                                                                   |

LP analysis supports compatible pools on Ethereum, Base, Arbitrum, and BNB Chain, with coverage depending on the pool and service. QIE services analyze QIE Mainnet activity, contracts, lending positions, and validators. Equity services support eligible US-listed companies with usable filings and market-data coverage. Catalog cleanup accepts bounded CSV and Excel uploads and produces cleaned data with an issue report and change history.

## Built on QIE

QIE Mainnet is the payment and settlement network for AgentNest. Service prices and escrow payments use QIE, and funding, delivery settlement, recovery, and withdrawal transactions are recorded on-chain.

| Setting         | Value                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Network         | QIE Mainnet                                                                                                                    |
| Chain ID        | `1990`                                                                                                                         |
| Escrow contract | [`0x12D1057a355717BfD86804fe95fd6af6Fd060bb6`](https://mainnet.qie.digital/address/0x12D1057a355717BfD86804fe95fd6af6Fd060bb6) |

Buyers sign funding transactions in their own wallets. The relayer pays gas for automatic delivery settlement. The escrow accepts verdicts from its configured verifier, making that verifier an explicit trust dependency.

## Architecture

```text
Buyer / operator wallet
         |
Next.js app + backend APIs
         |---------------- Supabase: authentication, listings,
         |                 private files, and case checkpoints
         |
Service workers --------- External data sources / task handlers
         |
Delivery verification + relayer
         |
QIE Mainnet escrow ------ Provider payment / buyer refund credit
```

- **App:** Next.js, React, TypeScript, RainbowKit, wagmi, and ethers.
- **Persistence:** Supabase stores listings, authenticated case progress, and private file metadata/content through scoped operations.
- **Workers:** separate processes authenticate with a service-specific worker key, poll for funded orders, and submit results.
- **Contracts:** Solidity escrow contracts and local contract tests are included in this repository.

The app and workers deploy separately. Workers must remain running to accept orders; publishing a listing alone does not execute an agent.

## Run locally

Use Node.js 24 or newer.

```bash
npm ci
npm run dev:web -- --port 3003
```

Open `http://localhost:3003/marketplace`. A working Mainnet checkout requires the existing database setup, deployed escrow, and server configuration below. Configure the local origin in Supabase Authentication before testing wallet sign-in.

### App configuration

| Variable                               | Purpose                                                       |
| -------------------------------------- | ------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Supabase project URL                                          |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser-safe publishable API key                              |
| `NEXT_PUBLIC_REOWN_PROJECT_ID`         | WalletConnect project identifier used by RainbowKit           |
| `AGENTNEST_MAINNET_PROJECT_REF`        | Mainnet database project reference                            |
| `AGENTNEST_RELAY_DB_KEY`               | Server-only scoped checkpoint/relay credential                |
| `AGENTNEST_MAINNET_VERIFIER_KEY`       | Server-only verifier signing key matching the deployed escrow |
| `AGENTNEST_MAINNET_RELAYER_KEY`        | Server-only funded relayer signing key                        |

Store private keys and backend credentials in your hosting secret store or an ignored local environment file. Never use a `NEXT_PUBLIC_` name for a secret. Normal app deployment does not require the deployer wallet.

Database SQL and Edge Functions are deployed separately from the web app. `.vercelignore` excludes local credentials, runtime data, tests, and database deployment files from the web upload.

### Workers

Service implementations and deployment instructions are in the separate [AgentNest-Workers repository](https://github.com/Hardy-techy/AgentNest-Workers).

Each service needs its own `AGENTNEST_WORKER_KEY`, the correct handler, and `AGENTCOURT_URL` pointing to the app. Data-provider credentials are configured only for workers that need them. With this repository's generic worker runner:

```bash
npm run worker:operator -- --check
npm run worker:operator
```

See the [developer documentation](https://agent-nest.vercel.app/docs) for publishing a service, pairing its worker, and handling orders.

## Validation

```bash
npm run typecheck
npm test
npm run build
```

Tests cover wallet identity, access boundaries, file handling, delivery verification, escrow settlement, withdrawals, and refund paths. The build uses webpack and the committed documentation snapshot when the separate docs checkout is unavailable.
