# Automatic seat billing and signup payment verification

Status: verification and implementation in progress. This document is not a
payment-readiness sign-off. Live Stripe configuration must wait for the owner's
review of the completed sandbox setup and prices.

## Required customer behaviour

The owner confirmed these terms on 4 November 2026:

- Every human seat is paid, including the organisation creator. Registering the
  card starts the subscription and charges the creator's first month immediately.
- Renew monthly on the subscription anniversary, with calendar-month handling of
  short months. Do not align signup to the first day of the next UTC month.
- Invitations do not require purchased spare seats and do not themselves incur
  a charge. Acceptance adds a seat and immediately collects the proportional
  price for the rest of the current subscription period.
- Removing a member removes access and reduces the next renewal quantity. It
  does not refund money or create a credit for the remaining paid period. There
  is no pool of prepaid seats that a replacement person can consume.
- Signup must present the card-registration step and the actual seat price.
  Where payment prevents adding members, show an explicit explanation and an
  actionable payment doorway in the invitation flow.
- UOA operators can assign an organisation or team unlimited free seats, a
  custom seat price, or the standard seat price. Free seats do not imply free AI
  usage. Free AI usage is a separate, deliberate internal entitlement.
- Offer optional AI credit purchases of 5, 10, 20, 100 and 500 in the supported
  billing currency. Preserve the saved-card and explicit automatic-reload
  consent boundaries. Credit balances and consumption remain visible in Nessie.
- UOA remains the sole owner of commercial terms, membership, customers,
  subscriptions, credits and payment state. Nessie renders UOA's current
  display-ready terms and relays its authorised actions.

Seat prices and tax treatment must be read from the actual sandbox catalog and
reviewed with the owner. Nessie's English public home and terms translations
advertise EUR 3 per user per month (`web/src/i18n/locales/en-gb/home.json` and
`terms.json`); that is not proof of a configured Stripe Price. Do not migrate
these settings into the live Stripe account before review.

## Baseline evidence

Code inspected: Nessie `1dfce02dafbf221bda99b118fd26db2a5fa8efa3` and UOA
`49425434153810ba82486e836dc7e979a77f4784`. Checks run from isolated worktrees;
the primary Nessie checkout contains unrelated work and is not modified.

| Requirement | Baseline observation | Evidence |
| --- | --- | --- |
| Monthly signup anniversary | Checkout explicitly anchors to the next UTC month and disables proration | UOA `API/src/services/billing-stripe-checkout.service.ts` |
| Charge the first automatic seat immediately | Per-seat Checkout omits the licensed monthly Price; existing monthly seat collection uses closed UTC-month quotes | UOA `billing-stripe-checkout.service.ts`, `billing-monthly-subscription-quote.service.ts` |
| Charge additions through period end, no reduction on removal | Automatic prorated quotes sum actual membership intervals, stopping at removal | UOA `billing-seat-month-quote.service.ts` |
| Clear invitation payment refusal | UOA emits `SEAT_CAPACITY_EXCEEDED`; Nessie's generic roster rejection path does not preserve a seat-specific recovery action | UOA `API/src/middleware/error-handler.ts`; Nessie `api/src/routes/member-management-errors.ts`, `admin/src/components/features/settings/MemberInvitationDialog.tsx` |
| Requested credit denominations | Provisioner defines 10, 25, 50, 100, 1000 in USD/EUR/GBP | UOA `billing-stripe-catalog-provisioning-spec.ts` |
| Seat and usage exceptions | Tariffs separately represent the monthly charge and usage mode; `free` zeros both and requires no collection | UOA `billing-tariff-input.service.ts`, `billing-entitlement.service.ts` |
| Reusable card after one-time credit purchase | One-time Checkout supplies payment metadata but no `setup_future_usage`; automatic reload has a separate consent/setup path | UOA `billing-credit-top-up.service.ts`, `billing-credit-auto-top-up-setup.service.ts` |

Hosted UOA revision observed on 4 November: `uoa-auth-00357-r6v`, receiving
100% of service traffic. Stripe collection is enabled and references
`uoa-auth-stripe-secret-key:latest`. A direct test-mode Stripe API request using
that configured secret returned HTTP 401, `api_key_expired`. No secret contents
are recorded here. A browser/dashboard login does not replace this server key.

The authenticated CLI is on the Mac at `/Users/dictator/.local/bin/stripe`.
Ordinary SSH encountered Keychain exit 36. With the owner's explicit sudo
authorization, running the CLI in the logged-in user's launch session succeeded.
`stripe whoami` and authenticated API reads verified account
`acct_1Sn2VoGer0cNi5R2`, `Unlike Other Agency sandbox`, in test mode.
Credentials remain in the Mac's Keychain. This fixes CLI access, not the hosted
server's expired API key. A replacement sandbox key was requested in the existing
Secret Manager secret; it must not be pasted into chat or source.

Before verification fixtures were created, the sandbox had **zero Products,
Prices, subscriptions and webhook endpoints** (complete lists, no further pages).
Stripe Tax reported `pending`, missing `head_office`, with no default tax behavior.
The live account `acct_1Sn2VfGY1l8e0vu2` was inspected read-only: seven Prices
across IdeasBox, SLA Support, Enterprise, Team, Starter and PO-Simulator, with
no Nessie or UOA-branded catalog entry. The CLI was returned to the sandbox.
No live-mode mutation has been made.

EUR 3 is therefore a provisional verification price based on Nessie's advertised
price, not an existing approved Stripe tariff. USD/GBP seat prices and final tax
treatment remain unresolved. The tagged verification Products/Prices below are
not the deployed UOA commercial catalog.

### Stripe provider verification

The opt-in `scripts/verify-stripe-seat-lifecycle.mjs` uses the Mac's authenticated
CLI, verifies account and test mode before each request, and pins UOA's API
version `2026-06-24.dahlia`. It creates its own tagged test clock, customer,
Product, Price and subscription. It does not connect to UOA or Nessie and does
not send an invitation or grant membership. Failed fixtures are retained.

The first run at Nessie `445fa139e9` used Stripe's default flexible billing mode:
creator EUR 3 and a halfway addition EUR 1.50 were paid, including an idempotent
replay with the same invoice. Removing the added seat with `proration_behavior=none`
created no invoice, but replacing it on 21 February produced a **zero** invoice
instead of EUR 0.75. Invoice `in_1UY9XfGer0cNi5R2Ce8UKSj4` contains a EUR 1.50
credit and EUR 1.50 debit. Subscription `sub_1UY9X6Ger0cNi5R2bxf58Xko` and clock
`clock_1UY9WwGer0cNi5R2YweClgwX` preserve the counterexample. Do not rely on the
default billing mode to implement the no-reusable-seat requirement.

An explicit classic-mode run at `460bdf2d87` verified creator EUR 3, halfway
addition EUR 1.50, replacement EUR 0.75, no invoice on removal and EUR 3 renewal,
with the January 31 anniversary becoming February 28 then March 31. That run
stopped at the decline fixture: the generic decline card refuses attachment.
The harness now uses Stripe's documented `tok_chargeCustomerFail`, which can
attach before declining payment. Full recovery and minimum-charge results are
recorded only after the corrected run completes.

Stripe's documented minimum-charge handling is a commercial constraint to
review: a very small proration can be invoiced immediately but carried as an
amount owed to the next invoice, rather than charged immediately. The verification
includes this case; an invoice marked `paid` alone is not proof of card collection.
See [customer invoice balance](https://docs.stripe.com/billing/customer/balance)
and [billing modes](https://docs.stripe.com/billing/subscriptions/billing-mode/compare).

### Baseline checks completed

UOA revision `49425434153810ba82486e836dc7e979a77f4784`, Windows Maxis,
dedicated worktree `D:\Worktrees\UnlikeOtherAuthenticator\billing-seat-onboarding-20261104`:

- 78 unit tests passed across seat quoting, tariff validation, Stripe Checkout,
  subscriptions, catalog provisioning, credit funding actions/webhooks,
  entitlements and the seat-capacity HTTP error.
- 18 PostgreSQL tests passed across `billing-seat-admission`,
  `billing-stripe-seat-activation`, `billing-stripe-checkout-capacity`,
  `billing-credit-region-top-up` and `billing-credit-funding-actions`.
  The last two use the explicit `BILLING_FUNDING_DATABASE_TESTS=true` gate.
- PostgreSQL used a separate task-owned cluster on loopback port 59432 and
  isolated schemas, with `DATABASE_URL` set. Tests ran with one worker.
  The first attempt failed because Windows ended the database process with its
  SSH session; rerunning database startup, tests and shutdown in the same SSH
  session passed all five files. The task-owned server is stopped.

These 96 tests verify the existing implementation, including its old commercial
rules. They are not proof of the requested application behavior. The separate
provider tests above do not prove signup, invitations, credit funding or Checkout.
No browser payment journey has passed: a necessary dashboard credential check
was attempted, but the browser connection failed before credential controls were
reached and computer use was stopped again. No key or dashboard setting changed.

## Implementation boundaries

### Commercial terms to review before live configuration

| Term | Candidate / current evidence |
| --- | --- |
| EUR standard seat | EUR 3 per active human per subscription month; used only in isolated tests so far |
| USD and GBP standard seats | No Nessie Prices exist in either inspected account; amounts need selection |
| Initial charge | Every member, including the creator, charged when the paid subscription starts |
| Addition and rejoin | Immediate prorated invoice for each new acceptance; no reusable balance of seats |
| Removal | Immediate access removal; lower renewal quantity; no refund or credit |
| Tiny prorations | Stripe carries amounts below its charge minimum to a later invoice; exact behavior is included in the probe |
| AI purchases | Requested 5, 10, 20, 100 and 500 in the selected billing currency; not yet provisioned in UOA |
| Free/custom seats | UOA operator assignment at organisation/team scope; usage remains paid unless separately waived |
| Taxes | Sandbox tax setup is pending and Price tax behavior is unspecified; the tests exclude tax |

Successful provider charges do not establish that these terms are configured in
UOA. The production code still implements the baseline rules above. In
particular, moving the billing anchor and adding a Price without changing
subscription projection, membership delivery and legacy collection would not
implement this contract safely.

Do not change just Checkout's anchor: the usage exporter, seat evidence,
invoice-close logic and historical quotes currently require UTC calendar
months. A new seat collection contract must preserve existing immutable tariff
versions and financial history, prevent duplicate legacy seat collection, and
reconcile retries and out-of-order webhooks through durable UOA-owned evidence.
Card/credit setup must be reachable from signup and invitations and recover
after cancelled Checkout, declined payment, authentication challenges, reload
and delayed webhook delivery.

### Delivery dependencies

1. Verify the exact sandbox account, current catalog, tariffs, subscriptions and
   webhook destinations. Repair the hosted test API credential through its
   existing secret store; a CLI OAuth login is not a server API key.
2. Define prospective automatic-seat collection in UOA with immutable terms,
   anniversary periods and durable membership-change delivery. Preserve old
   financial evidence and prevent the old monthly seat collector from billing
   the same seats again. Additions need idempotent immediate proration;
   removals need a quantity reduction without a credit. A declined charge or
   authentication challenge must have an explicit recovery state.
3. Publish the UOA-owned onboarding and invitation payment states/actions in the
   existing protocol. Nessie must render these from the selected team's
   authority and reuse its billing surface. Do not add local seat balances,
   tariff calculations or a parallel membership store.
4. Configure Nessie's requested top-up offers without rewriting other
   products' offers or existing automatic-reload consent. Card reuse must
   preserve the separate opt-in for automatic credit reloads.
5. Exercise the complete sandbox journeys below, review exact commercial terms
   with the owner, then prepare the separately approved live setup.

No functional billing changes have been implemented or deployed by this audit.

## Acceptance evidence still required

- Read the complete sandbox catalog and record selected account, mode, actual
  Price identifiers, currency, unit price, recurrence and tax configuration.
- Create a fresh test organisation through the supported signup flow. Verify
  immediate creator charge, saved card and monthly anniversary.
- Accept an invitation mid-period, verify exactly one prorated charge, and
  replay the completion without a second charge.
- Remove the member; prove immediate loss of access, no refund/credit and the
  lower next renewal. Exercise a replacement member and a rejoin explicitly.
- Check simultaneous acceptances, failed payments, required authentication,
  cancelled Checkout and delayed/replayed webhooks.
- Verify free seats with paid credits, custom seat pricing, and explicitly
  free usage at both supported assignment scopes. Check organisation/team
  precedence and cross-team isolation.
- Purchase each requested credit denomination in the billing currency. Verify
  only confirmed payment adds the UOA balance and produces the correct invoice.
- Exercise the real Nessie signup, invitation, billing and usage doorways.
  Unit tests and direct Stripe requests alone do not prove these user flows.

No item above is complete merely because its underlying API or unit test exists.
