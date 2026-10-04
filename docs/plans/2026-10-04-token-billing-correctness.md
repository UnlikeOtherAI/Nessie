# Token billing correctness across Nessie, Water, Ledger and UOA

## Scope and authority

This repair follows the 2026-10-04 source review. Ledger owns provider usage,
provider cost and receipt completeness. UOA owns commercial terms, credits,
statements, subscriptions and Stripe settlement. Nessie and Water retain
operational observations and relay UOA-authored customer billing. A 30% markup
means `provider cost × 1.30`, applied once in UOA with exact decimal arithmetic.
Personal subscriptions, BYOK and offline execution do not acquire hosted charges.

Unknown usage or cost is an unresolved liability, never an invented zero. Failed
requests may still have confirmed billable usage. Every actual provider attempt
needs durable identity and attribution independent of caller retry identity.
Immutable financial history must remain auditable; corrections use explicit
lineage and adjustments rather than rewriting charged records.

## Acceptance register

All items below remain pending until implementation and evidence are recorded.
Each implementation includes its repository documentation and focused regression
tests. Database, browser, CI, merge, deployment and live-provider evidence are
reported separately.

| ID | Owning repository | Required behavior and regression |
| --- | --- | --- |
| U1 | UOA | Two teams sharing an organisation payer retain independent liabilities: $1 + $0.20 at 30% consumes 1,560 credits, never 260. Migrate settlement and capture lineage without deleting history. |
| U2 | UOA | Credits and Stripe settle one net usage liability, including top-up after prior Stripe export and later credit refunds. A lower net liability needs an explicit correction or frozen allocation; skipping a negative delta does not undo a charge. Recurring charges and add-ons retain their own terms. |
| U3 | UOA | Background settlement collects delayed and previous-month usage without depending on opening a credits page, and is restart safe. |
| U4 | UOA / Ledger | Missing paid usage/cost holds settlement and exposes incompleteness; intentional nonbillable controls remain distinguishable. Pending provider attempts are included in completeness. |
| U5 | UOA | Ambiguous Stripe acceptance and expired deduplication windows cannot cause blind duplicate exports. |
| U6 | UOA | Central 30% default and explicit effective commercial terms produce the same exact result across credits, Stripe and manual invoices, with no surprise retroactive re-rating. |
| L1 | Ledger | Paid responses lacking authoritative usage, malformed/error SSE, partial streams and clean EOF before completion cannot be recorded as successful zero usage. Confirmed partial usage is preserved. |
| L2 | Ledger | Anthropic normal input, cache reads and cache writes at each TTL retain separate raw counts and correct immutable rates. |
| L3 | Ledger | Cohere billing uses billed units and retains physical token observations separately. Reasoning already included in output is not added twice. |
| L4 | Ledger | Raw image/modality counts remain actual counts; costs use model-specific modality and cache rates rather than weighted invented tokens. |
| L5 | Ledger | Resolved model, runtime permission, unit, context, service and regional pricing dimensions are enforced. Unsupported or unresolved pricing cannot become free usage. |
| L6 | Ledger | Each upstream attempt survives retry, abort and process interruption; completed receipts and provider actual costs reconcile exactly once through auditable records. Pricing, identity, unit and billing time are frozen before dispatch. |
| L7 | Ledger / UOA | Cost multiplication stays decimal-safe. Legacy event fingerprints remain replayable; old snapshots without coverage cannot masquerade as complete. A response spanning a month boundary belongs to one consistent billing period. |
| V1 | Nessie / Ledger | Voice finish without usage acknowledges lifecycle correctly; usage reports survive retry, queue growth and native process restart. |
| V2 | Nessie / Ledger | Reports pin credential generation, original Ledger session and originating UOA context across rotation and team switching while respecting revocation. |
| V3 | Ledger | Voice reservation lifecycle and multimodal usage have explicit completeness and financial trust. Client observations alone are not provider billing authority; unresolved provider evidence cannot be presented as full billing proof. |
| N1 | Nessie | Cache-inclusive input is normalized consistently for budgets, cache writes count, DeepSeek cache fields survive, and terminal stream buffers/error observations are truthful. |
| W1 | Water | Hosted paid calls cannot succeed with missing usage; receipts preserve complete attribution and unresolved status through research paths. |
| W2 | Water | Embedding usage survives response parsing and batch allocation without estimated or duplicated tokens. Research/local observations preserve cache, reasoning and total dimensions without creating a second billing authority. |

## Verification and integration

Each repository uses an isolated integration branch and an isolated Sol branch.
The orchestrator reviews and integrates every scoped commit, audits this register,
then opens one final PR per repository. Required checks gate merging. Relevant
UI changes receive headless browser verification; persistence regressions use
isolated migrated databases. No repair silently charges or refunds historical
production accounts. Any proposed financial correction requires a concrete
reconciliation report before execution.

The earlier proposed decreasing-total watermark scenario is excluded: immutable
nonnegative Ledger totals under fixed terms cannot follow that scenario. This
does not remove the real need for versioned terms and external replay safety.

## Observed environment

Read-only checks on 2026-10-04 found UOA Cloud Run revision
`uoa-auth-00288-89m` serving 100% of production traffic with Stripe collection
enabled at a 60-minute interval. The five latest hourly export logs each reported
zero attempted exports. This confirms the enabled collector, not the presence
of active metered subscriptions or a financial discrepancy on a real account.
No production account, payment or tariff was changed by this check.

Local persistence verification uses a dedicated PostgreSQL 16 container with
separate disposable databases for all four repositories. These are not the
shared developer or production databases.
