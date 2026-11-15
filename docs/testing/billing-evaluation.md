# Billing evaluation

This evaluation covers the requested automatic-seat contract and the independent
AI credit gate. A provider pass, a database pass and a browser pass prove different
things. Record each separately; none substitutes for the others. Baseline findings
and actual prices are in [the billing audit](../plans/2026-11-04-automatic-seat-billing.md).

## Repeatable commands

`node scripts/eval-billing-ui.mjs NEW_ABSOLUTE_EVIDENCE_DIRECTORY` runs the
existing billing recovery, invoice, budget, privacy, region, organisation
creation, credit-offer, attention and App Store purchase-boundary journeys
sequentially in headless Chromium. Append suite names such as `recovery invoices
budget-admission` to rerun only failed or changed suites in a new evidence
directory. Native purchase recovery uses the Android bridge fixture; separate
App Store cases verify the deliberately hidden purchase controls. Neither is
an installed native-app test.
Designer recovery returns from manual configuration to the Create tab before
checking the persisted conversation. Budget editing is exercised on Usage;
new-message composers intentionally omit credit-cap inputs, as specified in
the [budget standard](../standards/tech-and-run-budgets.md).
Set this worktree's unused `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` pair and,
if needed, `CHROMIUM_PATH`. Prepare the admin's workspace dependencies first;
use Vite's dev server rather than building the admin bundle. The evidence
directory must be new and outside the checkout. A failed suite is retained
and later suites still run. These are rendered UI flows with synthetic HTTP
boundaries, not hosted signup, real UOA membership or payment verification.
The organisation-creation suite also dismisses setup and creates a second
organisation, using the phone's Channels doorway to reach its team switcher.
Both organisations must receive their own card prompt and authorised Checkout.
If startup reports missing schema exports, rebuild the current dependency with
`pnpm exec turbo run build --filter=@nessie/schemas --concurrency=1`; a running
Vite server alone does not establish that its workspace dependencies are current.
This manual command must never run in CI.

Run portable checks on Maxis. Use a dedicated PostgreSQL cluster and database,
with `DATABASE_URL` exported. Start the cluster, confirm `pg_isready` on its
explicit port, run the suite, then stop it within the same SSH session. A default
PostgreSQL port is not evidence that the test database is reachable.

With `DATABASE_URL` exported, run Nessie's funding checks through Turbo:
`pnpm exec turbo run test:billing-funding --filter=@nessie/worker` and
`pnpm exec turbo run test:provider-admission --filter=@nessie/runtime`.
The worker journey sends a refused Ledger request through the real inference
connector, then obtains a personal-subscription answer in the same process,
and proves disconnecting that subscription cannot fall back to Ledger. Provider
HTTP responses and the database are doubles in this journey. Separate admission
cases cover local inference, credential changes and mid-run budget isolation.

Exercise Ledger's side in an isolated Ledger checkout. Set `DATABASE_URL` and
`DIRECT_DATABASE_URL` to the same disposable Ledger PostgreSQL database, run
`pnpm --filter @ledger/api db:migrate` and `pnpm db:seed`, and run these
existing tests from its `api` directory:

```text
pnpm exec vitest run src/routes/deepwater-admission-recovery.integration.test.ts src/repositories/provider-dispatch-commercial.integration.test.ts --testTimeout=60000 --hookTimeout=60000
```

The gateway's HTTP 402 case requires zero provider calls after a credit
refusal. The dispatch cases check reservations before provider access,
one-time settlement and recovery of ambiguous requests. They use real Ledger
and PostgreSQL with controlled upstream and UOA responses. The timeout allows
the queue test to finish when PostgreSQL runs on a second machine.

```text
node scripts/eval-billing-authority.mjs UOA_WORKTREE NEW_OUTPUT_DIRECTORY unit
node scripts/eval-billing-authority.mjs UOA_WORKTREE NEW_OUTPUT_DIRECTORY integration
```

The runner discovers UOA's `billing-*.test.ts` unit or integration cases. Each
database file uses UOA's isolated-schema fixtures and real migrations. Reports
include the source revision, dirty-tree flag, test inventory, individual outcomes
and skip counts. External service doubles are still doubles: these tests verify
UOA persistence and decisions, not real card collection or paid-provider egress.
Prepare UOA's generated Prisma client and build its `billing-statement-protocol`
and `slug` workspace packages before running the evaluator; a missing package
build is a collection failure, not a skipped or passing billing case. Offset
timezone evaluations verify their session timezone on every dedicated pooled
client; do not assume a default UTC database covers those boundaries.

Use the authenticated Mac Stripe CLI for actual provider requests:

```text
node scripts/verify-stripe-seat-lifecycle.mjs acct_EXPECTED --create-test-data classic 299 eur
node scripts/verify-stripe-seat-lifecycle.mjs acct_EXPECTED --create-test-data classic 299 gbp
node scripts/verify-stripe-seat-lifecycle.mjs acct_EXPECTED --create-test-data classic 399 usd
node scripts/verify-stripe-billing-matrix.mjs acct_EXPECTED --create-test-data NEW_OUTPUT_DIRECTORY
node scripts/verify-stripe-calendar-renewal.mjs acct_EXPECTED --create-test-data
node scripts/verify-stripe-authentication-recovery.mjs acct_EXPECTED --create-test-data
node scripts/verify-stripe-checkout-browser.mjs acct_EXPECTED --create-test-data NEW_ABSOLUTE_DIRECTORY
node scripts/verify-stripe-checkout-browser.mjs acct_EXPECTED --create-test-data NEW_ABSOLUTE_DIRECTORY --decline-first
node scripts/verify-stripe-checkout-browser.mjs acct_EXPECTED --create-test-data NEW_ABSOLUTE_DIRECTORY --authenticate
node scripts/verify-stripe-top-up-matrix.mjs acct_EXPECTED --create-test-data NEW_ABSOLUTE_DIRECTORY
```

Set `NESSIE_BILLING_EVAL_OUTPUT` to a new ignored JSONL file. Every request checks
the exact account and test mode. Each run creates tagged, isolated customers,
Prices and clocks and retains them for inspection. It does not alter product
defaults, existing customers or live settings. `flexible` is a negative control:
it previously failed the requirement to charge a replacement after removal.
The calendar eval follows 15 paid periods from January 2028 through March 2029:
leap and ordinary February, 30-day months, UTC time of day and year rollover.
The authentication eval uses Stripe's documented always-authenticate payment
method. It verifies unpaid initial/additional seats, recovery with a changed
card, pending-update expiry and renewal of only the paid quantity. It does not
claim that a person completed the browser authentication challenge.

The Checkout browser eval uses headless Playwright on the machine with the
authenticated Stripe CLI (`CHROMIUM_PATH` selects its installed browser).
It makes a tagged EUR 5 provider-only purchase with Stripe's published test
card, checks the future-payment notice, and verifies the paid PaymentIntent,
exact customer, attached card and one successful charge. `--decline-first`
first proves zero collection and an unpaid open Checkout, then changes the
card in that same page. It creates no UOA credits or automatic-reload consent.
The `--authenticate` scenario uses Stripe's documented test-bank challenge
and proves the charge has an authenticated 3-D Secure result. The matrix
makes 15 sequential purchases: 5, 10, 20, 100 and 500 in EUR, GBP and USD.
Each purchase retains its own provider IDs and evidence. The matrix stops at
the first failure, and its summary records how many cases actually completed.
Neither a completed Checkout nor a matrix pass proves published UOA offers.
The proposed card-retention parameter is not proof of a deployed Nessie flow.
Append `--inspect` to stop before card entry. A failed open session can be
continued with `--resume-test-data PRIOR_MANIFEST NEW_ABSOLUTE_DIRECTORY`;
the script verifies the original customer and Checkout tags before using it.
Artifacts omit payment client secrets and retain earlier failures. Do not
bypass a browser security challenge or run this eval in CI.

UOA's `billing-requested-top-ups.persistence.test.ts` checks the same 15
denominations with real PostgreSQL and controlled Stripe/FX/actor inputs.
It verifies balances and invoice sources before payment, after a refused
short payment, and after duplicate delivery of the successful payment.
To inspect the actual synthetic invoice PDF, set `BILLING_COLLECTION_PROOF_DIR`
to a new absolute evidence directory and run UOA's existing
`billing-credit-payment-invoice.persistence.test.ts` with the evaluation
database. Inspect the generated `prepaid-payment-invoice.pdf`, rather than
using the browser suite's mock download bytes as invoice-content evidence.

If the transport failed after `renewal_recovered`, keep that JSONL and resume the
same tagged customer with `resume-stripe-cancellation-eval.mjs acct_EXPECTED
--resume-test-data PRIOR_JSONL`. Use a new output file. The resumed report proves
the cancellation segment only and links to the original run; it never rewrites
a failure as a pass. The script checks customer/subscription tags and their clock
before canceling or advancing anything.

## Real Checkout and database reconciliation

From UOA's `API` directory, point `DATABASE_URL` at an isolated loopback
PostgreSQL database named `billing_audit` or `billing_eval` (the name may
contain a prefix or suffix). Use the authenticated sandbox CLI and a local
headless Chromium. Build the billing statement protocol and `@unlikeotherai/slug`
and generate Prisma first. These opt-in commands create or read test-mode
provider objects. The seat journey generates its own short-lived invitation
signing secret inside the test process.

```text
pnpm exec tsx tests/manual/stripe-seat-catalog.ts acct_EXPECTED --create-test-data [EXISTING_REVIEW_SCHEMA]
pnpm exec tsx tests/manual/stripe-seat-checkout.ts acct_EXPECTED --create-test-data [--declined-renewal]
pnpm exec tsx tests/manual/stripe-seat-receipts.ts acct_EXPECTED in_FIRST in_SECOND
pnpm exec tsx tests/manual/stripe-credit-checkout.ts acct_EXPECTED --create-test-data USD EUR GBP
pnpm exec tsx tests/manual/stripe-credit-checkout.ts acct_EXPECTED --resume-test-checkout TEST_SCHEMA PURCHASE_ID
pnpm exec tsx tests/manual/stripe-credit-receipt.ts acct_EXPECTED evt_PAID_USD_FIXTURE
```

The seat journey creates the organisation and default team through UOA, tries
an invitation before choosing a region and again before registering a card,
and pays the founder's first invoice through Stripe Checkout. It advances a
test clock, issues an invitation into a test mail sink, accepts it twice, and
reads the invitee's product access before payment, after payment and after
removal. It compares UOA's two cash records with Stripe and checks the
remaining renewal quantity. With `--declined-renewal`, it replaces the test
payment method with Stripe's declined-card token and advances the subscription
through renewal. It then simulates a provider outage before the removal write,
advances the scheduler clock by 24 hours and retries the original database row.
The subscription must remain past due with one seat, the original unpaid
invoice, no removal credit and only its two earlier paid cash records.
The seat receipt replay takes invoice IDs from one
sandbox subscription at a time. Credit Checkout provisions the sandbox's
shared credit product and prices, reads the payment event, compares its
PaymentIntent with the original Checkout, and checks the wallet and invoice
before and after duplicate delivery. It retains a failed database schema for
inspection. The USD receipt replay reconstructs an isolated pending purchase
from its tagged test customer and original price and makes only provider
reads. These commands use a fixture actor. Hosted SSO, public webhook delivery
and the deployed secret are separate checks.

## Required scenarios and evidence

For an aggregate hosted check, run `scripts/billing-evals/uoa-staging-readiness.cjs`
inside the UOA runtime with its existing `DATABASE_ADMIN_URL` and
`STRIPE_SECRET_KEY` bindings and an explicit `BILLING_AUDIT_EXPECTED_TEST_ACCOUNT`.
The database transaction verifies read-only mode. The provider probe only reads
the current account, only for a test key with a matching database binding.
The JSON report includes tariff terms, active offers, counts and blockers;
it contains no key or user profiles. A successful process means the audit ran.
Inspect `configuration` and `blockers`; even an empty list does not verify a
hosted customer journey. The unscheduled Cloud Run job
`uoa-nessie-readiness-20261104-2231` runs this check on the existing staging
bindings and records its result under `NESSIE_BILLING_READINESS`.

| Area | Scenarios | Required evidence |
| --- | --- | --- |
| Onboarding | New organisation, creator charged, missing card, cancelled Checkout, reload, double submit | Supported signup entry point; exactly one subscription and initial invoice; membership/payment states agree |
| Periods | Signup anniversary, short February, leap year, UTC boundary, repeated renewal | Stripe period boundaries and immutable UOA cycle evidence; no old monthly collector duplicate |
| Invitation | Pending invitation, acceptance, repeat acceptance, expiry, concurrent acceptances, removed inviter | No charge for invitation alone; one payment per effective join; UOA membership and Stripe quantity agree |
| Removal | Mid-period removal, rejoin, replacement, owner continuity | Immediate access revocation; no refund, credit or reusable capacity; lower next renewal quantity |
| Failed payment | Initial decline, declined addition, renewal decline, 3DS, changed card, webhook delay | No unpaid admission; actionable recovery; same invoice on retry; explicit arrears state |
| Small amounts | Fractional prorations and amounts below Stripe's currency minimum | Invoice total, cash collected and customer balance separately; later collection exactly once |
| Operator terms | Free seats with paid usage, custom price, explicit free usage; team/org precedence | UOA effective terms and exact scope; no inferred usage exemption from a seat exemption |
| Top-ups | 5, 10, 20, 100, 500 in each configured currency; cancelled/failed/delayed/duplicate completion | Card charge, legal invoice, immutable payment evidence and one credit addition agree |
| Automatic reload | Saved card without consent, opted-in reload, insufficient funds, concurrent triggers, revised offer | No off-session credit purchase without consent; one attempt per trigger; consent terms retained |
| Credit admission | Zero balance, insufficient bound, exact balance, concurrent holds, actual cost below/above bound, timeout | Reserve before paid dispatch; no overspending; settle/release once; unknown cost retained for reconciliation |
| Funding lanes | Ledger credits empty, healthy personal subscription, local model, disconnected subscription | Paid provider not called after refusal; personal/local inference continues; no silent fallback to paid Ledger |
| Ordinary app use | Read messages/documents, manage settings, open billing, send a non-AI message with zero credits | No app-wide credit lock; only the paid operation is refused |
| Invoices | Seat and credit purchases, late receipts, refunds/adjustments, replay/out-of-order events | Correct currency and totals; stable legal document; corrections append rather than rewrite |
| Isolation | Sibling team, foreign org, ordinary member, revoked manager, stale actor epoch | No cross-scope disclosure or purchase; current authority checked at execution |
| Recovery | Worker interruption before/after payment, lost webhook, retry after timeout | Durable operation resumes without duplicate charge, grant, invoice or credit |

Each hosted journey must record the environment and deployed revision, test
organisation/team references, operation idempotency keys, provider object IDs,
before/after database assertions and the visible outcome. Keep secrets, card
client secrets and personal profile data out of reports. Use test clocks and
owned fixtures to move time; do not rewrite immutable financial history or
disable database integrity triggers. A failure remains evidence until the fix
recovers it through the supported interface.

The initial audit did not establish a passing hosted signup, invitation or
top-up journey. The hosted UOA credential was expired, and its existing original
Stripe test-account binding differs from the separate authenticated sandbox.
Do not silently rebind existing customers to that sandbox or label isolated
provider tests as application verification.
