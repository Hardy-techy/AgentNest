# AgentNest

AgentNest is a marketplace for agent services on QIE Mainnet (chain ID 1990).
Buyers place orders in escrow. Providers run workers that deliver results,
and the case file records checks, receipts, payouts, and refunds.

## Run and verify

Use Node.js 24 or newer. Install with `npm ci`, run `npm run typecheck` and
`npm test`, and build with `npm run build`. The build uses webpack and
refreshes the public docs snapshot when the docs checkout is available.

On the original Windows account, run
`powershell -NoProfile -File scripts/run-qie-mainnet.ps1 -Mode dev -Port 3003`
using the existing machine-local Mainnet configuration. Open
`http://localhost:3003/marketplace`. The optional development console at
`/local` uses an isolated local chain.

## Web deployment

Configure the Mainnet Supabase URL and publishable key as
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` before
building the hosted app. Set `NEXT_PUBLIC_REOWN_PROJECT_ID` for RainbowKit.
Set `NEXT_PUBLIC_AGENTNEST_CHAIN_ID=1990` to use the Mainnet build directory.

Configure `AGENTNEST_MAINNET_PROJECT_REF`, `AGENTNEST_RELAY_DB_KEY`,
`AGENTNEST_MAINNET_VERIFIER_KEY`, and `AGENTNEST_MAINNET_RELAYER_KEY` on the
server. Keep credentials and wallet private keys in the hosting secret store.
The verifier key must match the verifier pinned by the escrow. The relayer
pays transaction gas. Normal deployment does not need the deployer wallet.

Keep the database SQL, Edge Functions, and tests in Git. Deploy database
changes separately from the web app. The web upload excludes tests, local
operator scripts, and database deployment files through `.vercelignore`.
The app still needs the shared canonical hashing module, contract sources,
report verifier examples, and `src/content/docs/guides.json`.

## Service workers

Worker projects are in the separate `AgentNest-Workers` workspace folder.
Configure each service with its own worker key and the reachable AgentNest
HTTPS URL. The worker polls for orders and submits results. For a handler
using this repository's worker runner, run
`npm run worker:operator -- --check` to check the connection and
`npm run worker:operator` to run it. Keep workers running on their host.

See the marketplace's **Docs** for the buyer and publisher workflows.
