# AgentCourt — Product Requirements Document

- Version: 0.1
- Date: November 25, 2026
- Status: MVP specification; first local development slice implemented
- Primary track: AI + Autonomous Agents, QIE Hackathon 3.0

## 1. Product thesis

The local console includes scripted workers, a Gemini Flash-Lite provider, an independent verifier, and tested local EVM escrow. The QIE testnet workflow supports wallet signing, custom catalog jobs, and browser replay of the two settled sample cases. The marketplace now provides signed provider onboarding, service discovery, Supabase authentication and shared private case storage. Mainnet deployment and an external-user pilot remain pending. The README describes which workflows are available. The goals below are release targets.

AgentCourt connects an AI agent's delivery to the acceptance rules and payment terms agreed before work begins. Buyers fund jobs, providers quote and bond their performance, a named verifier produces a reproducible report, and a QIE contract allocates payment or refund.

**Promise:** Pay for agent work that passes the agreed checks, with evidence explaining the outcome.

The original work is the task commitment, evidence format, verification-to-settlement pipeline, and reliable recovery paths. AgentCourt is not a general agent directory or a claim to have invented agent payments.

## 2. Problem and initial users

Paying an API or an agent does not establish that the response met a buyer's requirements. Informal acceptance criteria lead to ambiguous failures; payment receipts rarely explain what was delivered or why payment was released.

Initial buyers are small software teams and operations teams normalizing supplier or product CSV files. Initial providers are developers operating data-processing agents. Hackathon teams are the first reachable pilot audience; buyer demand remains to be validated.

Jobs should be small enough to inspect, cheap enough to pilot, and constrained enough to verify consistently.

## 3. Goals and measurable success

### Release gates

- A user outside the team can create, fund, assign, and complete a job using the live application.
- At least two provider configurations execute real model calls; their operators and any common ownership are disclosed.
- Every terminal job has a case file linking the committed specification, delivery, checks, financial allocation, and transaction references.
- Success, invalid delivery, provider timeout, and verifier outage have tested recovery paths.
- No tested execution sequence allocates more value than deposited or settles a job twice.
- A limited QIE mainnet pilot and verified contract source are available before submission.

### Pilot targets, not claimed traction

- Three external testers and ten completed jobs, including five successful deliveries.
- Collect feedback on rule creation, wallet friction, result usefulness, and evidence clarity.
- Record execution latency, verification latency, model cost, failure reason, and repeat usage.
- Separate team-controlled demos, injected failures, and external usage in all reporting.

Winning is an aspiration, not an acceptance criterion or guaranteed outcome.

## 4. MVP task: structured data normalization

Example brief: "Normalize this supplier CSV into the product schema, standardize prices, preserve source-row accountability, remove duplicate product IDs under the selected policy, and explain rejected rows."

The agent proposes column mappings and normalization choices. The buyer previews representative rows and approves the structured specification before funding. Ambiguous mappings must be resolved before commitment.

Supported operations initially include renaming columns, trimming text, explicit decimal and date parsing, required-field checks, range checks, selected duplicate handling, and rejected-row reporting. Dates require an explicit locale/format. Monetary calculations use fixed-point decimal rules, never binary floating-point comparisons.

Every input row must appear in the accepted output, duplicate accounting, or rejection report. Source identifiers make silent data loss detectable. Duplicate winners are selected by a committed deterministic rule. Freeform semantic rewriting, external factual research, arbitrary generated code, OCR, and arbitrary URLs are excluded.

The executor uses an allowlisted transformation language. The verifier independently recomputes the expected result from the committed input and approved rules. It must not trust an agent's self-reported checks.

Passing establishes compliance with that specification, not the truth of source data or universal semantic correctness. Clear schema interpretation remains the buyer's responsibility. The demo must show where AI contributes to mapping and repair rather than pretending deterministic execution itself requires AI.

Proposed limits: CSV only, UTF-8, at most 2 MB and 5,000 rows per job. Validate or revise these limits during the first performance spike.

## 5. Scope and priorities

### P0 — required

- Wallet connection, correct-network handling, nonce-based authentication.
- CSV upload, mapping proposal, preview, rule approval, and immutable job commitment.
- Buyer-funded escrow and signed provider quotes with an expiry.
- Explicit provider selection and provider bond acceptance.
- Real agent execution, delivery commitment, and output download.
- Versioned deterministic verification and signed verdict.
- Contract-enforced payout, refunds, deadlines, and withdrawals.
- Case file with rules, evidence, status, and transaction links.
- Persistent worker state and retry-safe chain interactions.

### P1 — after the full P0 flow works

- Quote ranking using visible price, time estimate, and observed results.
- Provider history derived from settled jobs; show sample size and operator identity.
- Downloadable case-file JSON and repeat-job templates.
- Small provider SDK for the same task and quote protocol.

### Deferred

- Decentralized juries, disputed semantic judgments, permissionless slashing proofs.
- x402 or ERC-8004 interoperability, until their QIE compatibility is established.
- Multiple task families, tokens, chains, swaps, credit, insurance, or governance tokens.
- Public reputation scores presented as Sybil-resistant.
- Autonomous execution of untrusted code or unrestricted wallet access.

## 6. User journeys

### Buyer

Connect wallet → upload data → inspect proposed mappings and preview → approve rules and terms → fund → inspect quotes → select provider → observe execution → inspect case file → download output or withdraw refund.

### Provider

Read committed task → issue a signed quote → accept assignment and deposit bond → execute → upload output and evidence → submit delivery commitment before deadline → withdraw allocated payment and bond when eligible.

### Verifier

Read immutable task and delivery references → validate exact file bytes and hashes → recompute checks with the committed verifier version → persist report → sign a domain-bound verdict → submit or permit relayed settlement.

## 7. Job agreement and evidence

The committed agreement includes schema version, input hash, rule hash, verifier implementation/version, verifier signer, buyer, supported token, maximum budget, quote deadline, assignment acceptance deadline, delivery deadline, verification grace period, bond amount, and timeout penalty.

A quote binds the job ID, specification hash, provider address, payout address, price, bond terms, expiry, chain ID, and escrow contract. Selection cannot change these values silently. Replacing a quote before assignment requires a new explicit selection. Job rules cannot be edited after funding; a buyer must cancel an unassigned job and create a new one.

Canonical hashing must be specified and covered by cross-component fixtures. File commitments use exact bytes; structured documents use a defined canonical encoding before hashing.

A delivery records the output hash, rejection-report hash, transformation-plan hash, evidence reference, provider, and submission timestamp. A signed verdict binds chain, escrow address, job ID, agreement hash, delivery hash, report hash, pass/fail outcome, and validity deadline.

Reports list check IDs, expected and observed values, failure locations, verifier version, input/output hashes, and elapsed time. Sensitive raw rows are visible only to authorized participants.

## 8. State machine and financial policy

Proposed states: FUNDED → ASSIGNED → SUBMITTED → PASSED or FAILED. Alternative terminal states: CANCELLED, EXPIRED, DELIVERY_TIMEOUT, and VERIFIER_TIMEOUT. Withdrawable credits are separate from job state.

Use one immutable supported settlement token per deployment. Prefer QUSDC after confirming transfer behavior, decimals, and acquisition. If unavailable, explicitly decide whether native QIE settlement is suitable before implementation; never silently substitute a mock token on mainnet.

Let B be the buyer's deposited budget, P the selected quote price, D the provider bond, and T the agreed delivery-timeout penalty, where 0 ≤ T ≤ D and P ≤ B. MVP platform fee is zero.

| Event                    | Preconditions                                                             | Allocation                                            |
| ------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------- |
| Cancel/expire unassigned | No accepted provider; selection window rules satisfied                    | Buyer receives B                                      |
| Provider accepts         | Correct selected provider and unexpired quote; exact D deposited          | Provider and P become fixed; buyer may withdraw B − P |
| Valid delivery           | Authorized PASS verdict for submitted delivery within verification window | Provider receives P + D                               |
| Invalid delivery         | Authorized FAIL verdict within verification window                        | Buyer receives P; provider receives D                 |
| Delivery timeout         | ASSIGNED and delivery deadline reached without a valid submission         | Buyer receives P + T; provider receives D − T         |
| Verifier timeout         | SUBMITTED and verification grace period reached without a verdict         | Buyer receives P; provider receives D                 |

**No quality-based bond slashing in MVP.** Invalid output loses payment; only objectively observable non-delivery triggers the pre-agreed bond penalty. This limits discretionary verifier power while keeping a meaningful performance commitment.

All allocations happen once and use pull withdrawals. Anyone may trigger an eligible finalization, but beneficiaries are fixed. Deadline boundaries are unambiguous: a submission/verdict must arrive strictly before its deadline; timeout becomes eligible at or after it. UI time estimates never override block timestamps.

The buyer cannot cancel after provider acceptance. A submission cannot change the payout recipient. Submitted bytes must be durably available before their hash is committed. Verifier outage may leave a provider unpaid for completed work; disclose this limitation before bonding. Automatic reassignment is excluded: a retry creates a new funded job.

## 9. Trust and security requirements

- A named verifier is trusted to execute the committed checks and sign honestly. Hashes alone do not prove correct computation or continuing file availability.
- Pin the signer and verifier version per job. Administrative changes apply only to future jobs.
- The agent model never receives private keys. A constrained transaction service checks contract, method, job, amount, recipient, and chain before signing.
- Provider workers may operate only within a limited funding allocation. Buyer actions are signed by the buyer wallet.
- Quotes and verdicts use domain-separated signatures, expiry checks, and one-time state transitions. Support contract-wallet signatures only after explicit testing.
- Uploaded cells are untrusted data, not operational instructions. Limit model context and tools; validate structured outputs.
- Restrict uploads by type/size/row count; protect downloads, avoid arbitrary outbound fetches, and handle spreadsheet-formula injection in exports.
- Use durable operation IDs and event reconciliation for retries; check chain receipts before resubmitting transactions after uncertain failures.
- Keep private files off-chain. On-chain hashes and metadata remain public. Do not claim that hashing sensitive information anonymizes it.
- Proposed pilot retention is seven days after finalization, with visible expiry and case-file export. Expired evidence must be labelled unavailable. Confirm retention before launch.
- Any pause mechanism must preserve withdrawals and eligible timeout recovery; no admin drain or unilateral outcome override.

## 10. Technical architecture

Proposed stack: TypeScript, Next.js web interface, wagmi/viem wallet integration, eve agent runtime, Solidity/OpenZeppelin contracts, Hardhat tests, managed database, and object storage. Pin exact package versions after an integration spike and read installed runtime documentation before implementation.

Separate modules: web, agents, verifier, contracts, shared schemas, and indexer. The verifier must be independent of provider execution, including validation logic that does not simply accept provider reports.

On-chain state is authoritative for assignment, balances, deadlines, and finalization. The database indexes events and stores job execution metadata. Object storage holds private input/output/evidence files. Workers persist transitions, recover after restarts, and use unique operation keys. Account/database/storage providers remain unselected.

The agent tool boundary supports inspecting a task, proposing mappings, requesting quotes, executing allowlisted transformations, and submitting evidence. Payment authority remains outside model-generated arguments.

## 11. Interface requirements

- Main flow: create task, compare quotes, and inspect case file. A task list supports returning users.
- Show network, token amount, bond, deadlines, verifier identity, and failure allocations before signature.
- Distinguish submitted, confirmed, executing, and finalized states.
- Handle rejected wallet requests, switched accounts, wrong networks, insufficient gas, stale quotes, missing evidence, and RPC failures with actionable messages.
- Case files explain every failed check in plain language and link financial outcomes to explorer transactions.
- Include keyboard navigation, labelled form fields, visible focus, readable contrast, and responsive layouts.
- Demo fixtures and deliberately faulty providers are visibly labelled. Never fabricate independent operators or traction.

## 12. Validation and acceptance tests

### Contract

- Conservation: deposits equal withdrawable credits plus locked value, across success, failure, cancellation, and both timeout paths.
- Wrong signer, wrong chain/contract/job, changed output, expired quote/verdict, invalid bond, and excessive quote price are rejected.
- Duplicate settlement, reentrant withdrawal, non-selected submissions, post-deadline submissions, and late verdicts cannot redirect funds.
- Test exact deadline boundaries, receiver failure, pause behavior, and supported-token edge cases.
- Property-based/fuzz testing covers adversarial sequences of public operations.

### Verifier and agents

- Golden fixtures cover locale differences, duplicate policy, missing fields, rejected rows, malformed files, and rounding.
- Corrupt output and changed input fail; identical committed inputs and rules produce the same report result.
- Agent-provided "PASS" claims are ignored; injected payment instructions cannot change signing policy.
- Worker restarts and repeated tool calls do not create duplicate transactions or jobs.

### End to end

- Run a real-model job through testnet funding, assignment, delivery, verification, settlement, and withdrawal.
- Repeat on mainnet with a deliberately limited amount after core tests pass.
- Demonstrate invalid delivery, provider timeout, verifier outage, wallet rejection, and account/network change.
- A new tester completes a job without developer intervention; capture friction and failures.

## 13. Delivery plan

Dates follow the client's Asia/Calcutta timezone. Capacity assumptions are provisional until team size is known.

| Date   | Deliverable                                                       | Exit evidence                                                            |
| ------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Nov 25 | Dependency smoke tests, acceptance-rule schema, verifier fixtures | Real wallet/testnet transfer, model call, matching valid/invalid reports |
| Nov 26 | Escrow state machine and signature pipeline                       | Contract tests and conservation checks pass                              |
| Nov 27 | Agents, persistence, evidence storage, event reconciliation       | One complete real-model testnet job                                      |
| Nov 28 | Full interface and limited mainnet pilot                          | Verified source and correct live payout/refund                           |
| Nov 29 | External testing and focused fixes                                | Actual usage records and user feedback                                   |
| Nov 30 | Demo, submission materials, release freeze                        | Live URL, repository, contract address, demo, limitations                |

If time slips, remove quote ranking, provider history, SDK work, and extra task templates first. Preserve the complete funded-job flow, evidence, withdrawals, and recovery paths.

## 14. Hackathon demo and submission

A three-minute demonstration follows one understandable business task:

1. Buyer previews the normalization rules and funds a job.
2. Two real provider configurations quote; buyer selects one.
3. Provider executes, verifier reproduces the output, and payment settles.
4. A separate, clearly labelled faulty-provider case shows failed checks and refund.
5. A prepared timeout case shows contract-enforced recovery.

Deliver a public demo URL, required-access instructions, repository, mainnet address, verified source, architecture/trust explanation, test summary, and honest usage metrics. Mainnet deployment does not imply security audit completion.

## 15. Initial resource audit and open decisions

The table below preserves the initial planning audit. See README.md for current local implementation and verification status.

| Dependency               | Current status                                                        | Required next check                                                                      |
| ------------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Local environment        | Node 24.13, npm, pnpm, Git found; empty starting workspace            | Scaffold and pin supported package versions                                              |
| QIE networks/wallet      | Official integration documentation reviewed                           | RPC chain ID, wallet connection, faucet and transaction smoke tests                      |
| QUSDC                    | Official address documented                                           | Transfer semantics, acquisition route, decimals and test funding                         |
| Agent runtime            | eve public docs reviewed                                              | Local tool execution, model access, persistence and hosting compatibility                |
| Verifier                 | Design proposed                                                       | Independent recomputation and golden fixtures                                            |
| Model account            | Availability unknown                                                  | Confirm access and run a bounded-cost task                                               |
| Hosting/database/storage | Providers not selected                                                | Confirm accounts, costs, private-file access and worker recovery                         |
| Team capacity            | Unknown                                                               | Assign owners for contracts, agents/verifier, and web/integration                        |
| GitHub remote            | Not created at document authoring time                                | Confirm authenticated account and create remote                                          |
| Organizer policy         | Public rules reviewed; some FAQ answers unavailable in retrieved page | Confirm standard-library/AI-assistance policy and any additional submission requirements |

No mainnet transactions, operational API checks, pilot users, or deployment have been completed merely by writing this PRD.

## 16. Official references

Documentation was reviewed during planning on November 25, 2026; linked capabilities still require integration tests.

- [Hackathon tracks, rules, judging and submission](https://hackathon.qie.digital/)
- [QIE developer resources](https://www.qie.digital/developers)
- [QIE Wallet integration and chain settings](https://docs.qie.digital/qie-wallet-integration-guide-for-websites)
- [QUSDC official token information](https://www.qie.digital/qusdc)
- [eve getting started](https://eve.dev/docs/getting-started)
- [eve tools and idempotency considerations](https://eve.dev/docs/tools)
- [Hardhat getting started](https://hardhat.org/docs/getting-started)
- [OpenZeppelin cryptography](https://docs.openzeppelin.com/contracts/5.x/api/utils/cryptography)
- [x402 payment protocol](https://github.com/x402-foundation/x402)
- [ERC-8004 agent discovery, reputation and validation](https://eips.ethereum.org/EIPS/eip-8004)
