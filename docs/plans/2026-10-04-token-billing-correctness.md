# Token billing correctness across Nessie, Water, Ledger and UOA

## Scope and authority

This repair follows the 2026-10-04 source review. Ledger owns provider usage,
provider cost and receipt completeness. UOA owns commercial terms, credits,
statements, subscriptions and Stripe settlement. Nessie, Water and Deep Test retain
operational observations and relay UOA-authored customer billing. A 30% markup
means `provider cost × 1.30`, applied once in UOA with exact decimal arithmetic.
Personal subscriptions, BYOK and offline execution do not acquire hosted charges.

Unknown usage or cost is an unresolved liability, never an invented zero. Failed
requests may still have confirmed billable usage. Every actual provider attempt
needs durable identity and attribution independent of caller retry identity.
Immutable financial history must remain auditable; corrections use explicit
lineage and adjustments rather than rewriting charged records.

UOA issues and serves legal invoices through one API consumed by Nessie,
Deepwater and Deep Test. A legal invoice contains actual charges, rather than
an explanation of how the work used models or credits. Every successful prepaid
purchase, including each automatic recharge, gets its own invoice. Monthly
history lists those actual charge invoices; it does not combine purchases into
a synthetic invoice or charge prepaid consumption again. Opening and closing
pool balances and usage appear in a separate credits-only breakdown.

## Acceptance register

The requirements below are tracked across the five repository integration branches.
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
| C1 | UOA / Nessie / Water / Deep Test | Every customer DTO, screen and download shows credits, customer charges and seats; raw tokens, provider cost, markup and multipliers remain private. Operators configure an exact percentage; 30% consumes credits at 1.30 times raw cost in UOA only. |
| C2 | UOA / Ledger | Prepaid team/organisation pools reserve a provable maximum before every paid attempt and settle exact receipt cost once. Insufficient funds or unknown bounds prevent provider dispatch; unresolved attempts retain reservations. |
| B1 | UOA / Ledger | Customer limits are actual credit budgets over organisation, team, product-native project and captured run scope. Enforced ancestor limits atomically include spent credits and concurrent outstanding holds before paid dispatch, for prepaid and pay-as-you-go execution alike. Unknown coverage or bounds cannot become zero or permit overspending. |
| B2 | Nessie / Water / Deep Test | Replace customer token-limit controls with authoritative credit-budget controls and status. Capture project/run and original UOA scope before dispatch; do not convert token estimates to credits or infer billing scope from ambient UI state. Technical execution caps and provider pricing remain private operator controls. |
| B3 | UOA / Ledger | Idempotent immutable receipt settlement records actual rated credits, including activity before a policy is created. Policy edits, deletion, expiry, process restart and retries cannot reset spend or release unresolved holds. Warnings remain nonblocking; degraded execution must still fit enforced ancestor budgets. |
| S1 | UOA | Flat monthly or per-seat subscriptions apply to a team or organisation independently of prepaid usage. Per-seat tariffs select automatic/fixed seats and full-month/prorated charging; new automatic plans default to proration. |
| S2 | UOA | Automatic seats follow unique human membership intervals. Fixed subscriptions bill purchased capacity and enforce active/pending capacity in every membership/invitation writer, including concurrent and automatic grants. Exact interval arithmetic, month boundaries, capacity revisions and immutable corrections are covered by database regressions. |
| I1 | UOA | Immutable monthly cycle snapshots expose credits-only balances and usage/seat details in a separate breakdown. Legal invoices contain actual charges only. Raw provider dimensions remain in private evidence. Open previews and unresolved liabilities cannot become final invoices; late corrections retain explicit lineage. |
| I2 | Nessie / Water / Deep Test | A reachable Billing cycles page lists months and permits authorized invoice and detailed breakdown downloads from UOA. Exact scope/manager permissions are rechecked; no local commercial math, arbitrary download proxy or other-team disclosure. Desktop/mobile headless tests inspect the downloaded document contents. |
| I3 | UOA / Nessie / Water / Deep Test | The shared UOA invoice list/detail/download API exposes actual persisted charge invoices by month. Each successful manual top-up or automatic recharge payment produces one legal invoice; duplicate delivery/restart cannot produce another, and failed payment cannot produce a paid invoice. Two distinct recharge payments yield two invoices. Prepaid consumption is never invoiced again. |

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

## Monthly billing extension progress

Customer privacy foundations are integrated in Nessie, Water and Deep Test.
The integrated canonical package is 5.0.0 (statement protocols 5.0.0 and 6.0.0),
with billing cycles 3.0.0, exact credits 2.0.0 and credit budgets 1.0.0. The
customer contracts exclude raw provider usage and pricing. Organisation subscription
cycles and selected-team usage cycles are distinct, so a shared monthly fee is
never copied into every team. The contract explicitly distinguishes monthly
totals from per-seat unit prices, automatic from fixed seats, full-month from
prorated charging, and prepaid from pay-as-you-go usage. The three cycle pages
use this credits-only package and have passed focused navigation/download checks.
Their new credit-budget controls and final complete browser audit remain pending.
No incompatible producer cutover is ready.

UOA prepaid admission has eight PostgreSQL regressions, including real RSA
delegation verification, epoch/membership revocation, revocation between
admission steps, runtime-key revocation, exact cumulative credit rounding and
concurrent exhaustion. Twelve integrated PostgreSQL tests pass across prepaid
admission and authoritative seat evidence, including invitation races and
membership moves between teams and organisations. Exact seat quotes, observed
source activation, immutable cycle storage and the operator capacity doorway
are integrated. Actual subscription collection, final invoice production and
customer cycle pages remain in implementation.

Six additional PostgreSQL checks verify admission and the final privileged
seat-function schema configuration. The migration explicitly orders
`pg_catalog`, the trusted application schema and `pg_temp`, preventing a
temporary table from redirecting a security-definer seat write. Replacing a
function must preserve these settings.

Ledger's reservation/outbox foundation has focused database regressions,
including admission cancellation fencing and matching persisted receipt
lineage before a credit release. All eight focused recovery tests pass.
Provider-enforced text embedding bounds are integrated for OpenAI and supported
non-truncating Jina text models; their eight focused checks pass. Image,
multimodal, router and additive charges without a proven maximum remain held.
This is a tracked coverage gap, not completion of C2.

Finite renewal grants, Ledger's encrypted delivery outbox, Water's encrypted
restart carrier and cancellation revocation are integrated. Their focused
database suites pass 31 Ledger and 34 Water checks on separate disposable
databases. The repaired broader Ledger suite reports 1,616 passed, zero failed and one
skipped test. Those grant-authorized fixtures do not weaken production
financial admission. This result precedes the additional credit-budget work;
the final integrated suite must be retained again before delivery.

Nessie now preserves physical and delegation-root run admission metadata in
its immutable `RunBillingOrigin` row, captured in the queue transaction. All
698 runtime checks pass with the dedicated migrated PostgreSQL database,
including rollback, replay, queue retention and signed origin claims. Product
scope registration before paid dispatch remains a separate integration task.

UOA's actual invoice capture and durable payment/void reconciliation queue are
integrated. Twelve focused PostgreSQL checks cover original legal PDF identity,
immutable payment and void revisions, concurrent queue claims and scope access.
Twenty PostgreSQL checks additionally prove cycle credit evidence: settled
pay-as-you-go usage reports rated credits even without a wallet debit, while
prepaid consumption requires its terminal reservation and debit lineage.
Pending coverage does not become zero; opening/closing pool balances remain
pending until their boundary evidence is available. Multi-line allocation,
actual subscription collection, closed-month production and late adjustments
remain implementation requirements.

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

## Consumer verification

Nessie consumer repairs normalize cache-inclusive input, include cache writes in
run budgets, retain DeepSeek cache fields and flush terminal stream buffers.
Voice completion omits absent usage; browser and native reports persist their
original Ledger credential generation and UOA call identity. Both outboxes
retain failed reports durably. Revocation and origin-team authorization are
checked before replay. The Ledger side holds client-only voice observations.

Focused verification passed 31 voice database tests, 11 admin tests and 21
canonical protocol tests, API/admin typecheck and lint, worker build, a Swift
relay actor harness and headless voice UI checks. The integrated source commit
`d66b3509460892aeaa7f89873978a9dfcc8d456a` passed all required CI and desktop
checks, including every API and worker database test leg. These establish N1,
V1 and V2 for the implemented consumer paths. A physical device and real Google
call were not exercised; V3 still requires the decision below and trusted
provider receipt semantics.

Water's integrated repair preserves provider-measured embedding batches,
research/cache/reasoning/total dimensions and makes unavailable hosted paid
usage terminal. The full API suite passed 295 files and 2,938 tests on an isolated
migrated database, with two skipped tests. API/admin typecheck and lint, focused
protocol tests and headless pending-billing UI verification passed. W1 and W2
have local implementation proof; CI, deployment and live-provider verification
are distinct delivery stages.

UOA and Ledger financial integration remains under verification, including
month-effective tariffs, persisted concurrent credit/Stripe settlement,
provider actual-cost recovery and immutable receipt corrections. No historical
production charge, tariff, credit or invoice has been changed.

## Delayed research billing authority plan

Ledger compute now requires fresh UOA authority before each physical provider
attempt. A delayed Water job cannot satisfy that by re-signing stored identity:
identity is attribution, not a renewable financial authorization. The following
design is implemented in the integrated grant/carrier tranche; the broader
fixture regression gate and subsequent credit-budget enforcement must pass
before cutover.

1. At the original authenticated launch or planner turn, UOA verifies the fresh
   Ledger-audience delegation and the product-bound machine credential. It
   freezes the original subject, organisation, team, authentication epoch,
   originating product and invocation lineage, Ledger job and reserved Water
   UUID. No expired assertion or current user-row lookup may supply a missing
   original epoch. Issuance and retry are scoped and idempotent.
2. UOA issues a finite, job-scoped renewal capability for the fixed Water
   recipient and Ledger compute audience. Its secret is opaque, stored as a
   digest in UOA and encrypted in Water; neither a raw human refresh token nor
   an expired delegation is persisted in Ledger. The capability cannot widen
   the workspace, recipient, originating identity or allowed purpose.
3. Before every paid attempt, Water obtains fresh UOA authority under that
   capability. UOA checks the original epoch against current revocation,
   source and recipient policy, and current membership. Ledger compares the
   renewed authority with the original immutable job identity and checks the
   active job/turn again before dispatch. Its UOA credit reservation repeats
   current financial authority checks at the effect boundary.
4. Cancellation revokes the renewal capability and independently fences
   provider dispatch in Ledger; lost cancellation delivery cannot authorize
   another attempt. Expired, revoked and pre-migration jobs wait for explicit
   owner reauthorization. Restart retains encrypted authority and immutable
   lineage without copying UOA identity or membership into a product store.
5. Regression proof covers fresh launch, restart, renewal, cancellation races,
   epoch and membership revocation, wrong workspace/product/job, and absence of
   provider egress on every refused path. This is a machine-only lifecycle
   capability; customer billing pages continue to use current manager access.

## Voice metering decision

The current voice standard requires a direct device-to-Google socket. Sol's
provider-contract investigation found no trustworthy per-session receipt lookup
for that path. Client usage reports are observations, and cannot establish a
customer charge. Google's documented billing export is aggregate project/SKU
data; it cannot establish which shared-project customer incurred a session's
cost. Holding this liability is safe, but is not complete commercial metering.

The proposed repair routes the Google-compatible WebSocket through Ledger while
keeping Nessie's API a credential broker. Nessie obtains a short-lived,
single-session Ledger credential bound to the original UOA subject, organisation,
team and credential generation. Browser and native clients receive a Ledger
WebSocket URL. Ledger authenticates before connecting to Google, preserves the
constrained setup and resumption contract, enforces budget/revocation limits,
and relays media without storing or logging audio, transcripts or tool payloads.
Google credentials remain server-side.

Ledger records usage directly from Google's authenticated upstream connection.
Immutable receipts retain session/generation/turn identity, true modality/cache
counts and the frozen provider pricing snapshot. Exactly-once recording and
partial-stream coverage use the same durable attempt lifecycle as other paid
calls. Missing terminal usage remains unresolved, with bounded shutdown/drain
and reconciliation rather than invented zero. Per-turn receipt semantics must
be verified before charges are enabled; accumulated context legitimately bills
again on later turns.

This proposal changes the explicit device-to-Google architecture in
[`voice-calling.md`](../standards/voice-calling.md). Implementation of that change
depends on the user's decision. Independent settlement and consumer repairs
continue in parallel.

Provider references: [Live billing](https://ai.google.dev/gemini-api/docs/live-api/best-practices#pricing-and-billing),
[Live protocol](https://ai.google.dev/api/live),
[Cloud Billing export](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery).
