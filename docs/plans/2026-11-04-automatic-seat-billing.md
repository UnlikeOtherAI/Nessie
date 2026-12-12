# Automatic seat billing and signup payment verification

Historical candidate evidence. The [15 November recovery audit](2026-11-15-billing-recovery.md)
and [payment admission requirements](../standards/payment-admission.md) supersede
its invitation timing and default-plan assumptions. This document does not
establish current deployment or acceptance.

Status: verification and implementation in progress. This document is not a
payment-readiness sign-off. Live Stripe configuration must wait for the owner's
review of the completed sandbox setup and prices.

The [six-round adversarial review](../reviews/2026-11-05-billing-adversarial-review.md)
records four reproduced defects, their fixes and the 5 November regression
results. Hosted readiness at 08:53 UTC still returned `api_key_expired`.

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
server's expired API key. The later database audit below identified the exact
required account binding: a replacement **test-mode** key for
`acct_1Sn2VfGY1l8e0vu2` belongs in the existing Secret Manager secret. The earlier
request for the separate named sandbox's key was corrected. Do not switch the
server to that separate account without an explicit data/cutover plan. No key
may be pasted into chat or source.

Before verification fixtures were created, the sandbox had **zero Products,
Prices, subscriptions and webhook endpoints** (complete lists, no further pages).
Stripe Tax reported `pending`, missing `head_office`, with no default tax behavior.
The live account `acct_1Sn2VfGY1l8e0vu2` was inspected read-only: seven Prices
across IdeasBox, SLA Support, Enterprise, Team, Starter and PO-Simulator, with
no Nessie or UOA-branded catalog entry. The CLI was returned to the sandbox.
No live-mode mutation has been made.

EUR 3 was therefore a provisional verification price based on Nessie's advertised
price. The subsequent UOA read found the stored EUR/GBP/USD tariffs below;
their activation and tax treatment still need review. The tagged verification
Products/Prices below are not the deployed UOA commercial catalog.

### Hosted UOA commercial records

Read-only Cloud Run execution `uoa-billing-audit-20261104-256th` completed on
4 November at 19:23 UTC using the deployed UOA image `49425434153810ba82486e836dc7e979a77f4784`.
Its database transaction explicitly set and verified `transaction_read_only=on`.
It used the existing secret binding inside the runtime; no DSN was exported or
printed, and no commercial record was changed.

- UOA has one Stripe account binding: **test mode of `acct_1Sn2VfGY1l8e0vu2`**.
  Ten customer projections reference it across the estate. This is distinct
  from the empty named sandbox authenticated on the Mac.
- Nessie's stored standard automatic/prorated, prepaid-usage tariffs are
  `standard-eur` **EUR 2.99**, `standard-gbp` **GBP 2.99**, and `standard-usd`
  **USD 3.99** per seat per month, all version 1 with Stripe collection.
- None of those tariffs is the default or has an organisation/team assignment.
  Nessie's default remains `at-cost` version 1: zero flat monthly amount,
  PAYG usage and `collectionMode=NONE`. It does not collect customer payments.
- Nessie has no Stripe subscription projections or seat subscriptions. Its
  own purchased-seat enforcement therefore cannot explain the previous failed
  invitation. The actual invitation failure still requires reproduction; this
  does not rule out other UOA membership policies.
- Active top-up policies exist in USD, EUR and GBP. Each offers 10, 25, 50, 100
  and 1000, confirming the mismatch with the requested 5, 10, 20, 100 and 500.
  The EUR/GBP offer's zero stored microcredits denotes live FX conversion at
  checkout, not zero credits delivered to the customer.

The original account's test-mode remote catalog remains unverified until its
valid API credential is available. Inspecting that account in **live** mode did
not inspect its historical test-mode objects.

A second read-only execution, `uoa-billing-audit-20261104-75r8q`, completed at
19:30 UTC. It confirmed the authoritative tariff history has just one Nessie
event: service default `at-cost`, effective August 2026, with no contract service
terms. There are no active fixed-seat subscriptions across UOA. Both temporary
diagnostic jobs were removed after successful completion; their findings and
sanitized local evidence are retained. The serving UOA revision and its
configuration were not changed.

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

The corrected complete run at Nessie `a6a6f4196b82274a2b54782e1a301263b981d7cf`
passed on the Mac, using classic mode and the same API version. Run
`nessie-seat-verification-c8900963-f141-4f41-ac6d-8aedbfd20ba6` owns clock
`clock_1UY9h3Ger0cNi5R2BHK13RMx`, customer `cus_VZIHKIXLrXEmhQ`, Price
`price_1UY9h7Ger0cNi5R2iMPk9iRy` and subscription
`sub_1UY9hCGer0cNi5R2nLMmFZ1E`.

| Simulated action | Observed result |
| --- | --- |
| Creator starts on January 31 | EUR 3 paid immediately; period ends February 28 |
| Add one person February 14 | EUR 1.50 paid; replay returns the same invoice |
| Remove, replace, remove and rejoin February 21 | Each new addition paid EUR 0.75; removals produced no invoice |
| February 28 renewal | One remaining seat paid EUR 3; next anniversary March 31 |
| March 16 addition with a declining saved card | EUR 1.50 invoice stayed open; quantity remained one with a pending update |
| Restore working card and pay the same invoice | EUR 1.50 paid; pending update cleared and quantity became two |
| Remove again, then add March 30 | EUR 0.09 invoice, EUR 0 collected, EUR 0.09 debit carried forward |
| Remove before March 31 renewal | EUR 3.09 paid: one EUR 3 seat plus the carried EUR 0.09; balance returned to zero |

The final customer has eight invoices; every associated charge has zero refunded
amount. Classic mode rounds debit and credit lines separately: the one-day case
was EUR 0.19 minus EUR 0.10, not a separately rounded EUR 0.10 increment.
A deliberately wrong expected account was also refused before fixture creation.
The no-argument invocation refuses to run, syntax validation passes, and the
repository Markdown structure check passes. No application UI has changed.

After the hosted audit found EUR 2.99, the complete probe was rerun at that
exact stored amount from Nessie `575badcbd6`. It passed: EUR 2.99 initial and
renewal charges, EUR 1.49 halfway addition/recovery, EUR 0.75 replacement and
rejoin, and EUR 0.09 carried to a EUR 3.08 renewal with no refund and zero ending
balance. These cent values follow Stripe's separate debit/credit line rounding.
Run `nessie-seat-verification-e9983c78-b5ed-4018-85cc-4d694341eae4` owns clock
`clock_1UY9pyGer0cNi5R2ya8oEIfa`, Price `price_1UY9q1Ger0cNi5R228pc0V5g`,
customer `cus_VZIQXFoYUIpRfQ` and subscription `sub_1UY9q7Ger0cNi5R20H20QkUk`.
This is a copy of the amount in the isolated named sandbox, not a migration
or activation of UOA's original account binding. The later currency matrix below
extends this evidence to GBP and USD.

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

## Expanded evaluation on 4 November

### Provider results

The Mac CLI matrix verified the stored EUR 2.99, GBP 2.99 and USD 3.99 amounts
against the named sandbox. Each customer has nine invoices, zero refunds and
zero ending balance. Each run covered creator payment, prorated addition,
removal, replacement, rejoin, renewal, declined addition, payment recovery,
sub-minimum carry, declined renewal and recovery of that same renewal invoice.
EUR/GBP carried 9 minor units into a 308-minor-unit renewal; USD carried 13 into
a 412-minor-unit renewal. These are provider primitives, not activated UOA terms.

The first cancellation call succeeded at Stripe but the CLI printed a warning
about an unnecessary DELETE idempotency key, breaking JSON parsing. The failed
reports remain intact. Transport revision `68b5691fe4` removed that key;
`4a14b35bd4` added a scoped resume command that checked the original tags and
clock, then proved cancellation and no further invoice on the same fixtures.
All three cancellation segments passed; none was substituted with a fresh
customer to hide the interrupted run.

The calendar eval at Nessie `09a6d6d014` passed 15 paid periods from January 31,
2028 at 23:59 UTC through March 31, 2029: leap February, ordinary February,
30-day months and year rollover. Every invoice was EUR 2.99, total EUR 44.85,
with zero ending balance. Its customer is `cus_VZJjWincfLnwcV` and clock
`clock_1UYB5bGer0cNi5R2Tz9F2vWM`.

The authentication eval at `1ce6ab7a37` passed on customer
`cus_VZKAAmY2gsapSk`. An authentication-required initial payment remained unpaid
and the subscription incomplete. Changing the card recovered the same EUR 2.99
invoice, including an idempotent replay. An additional seat requiring
authentication stayed pending with quantity one and EUR 0 collected. When its
23-hour pending update expired, Stripe voided that unpaid invoice and retained
one seat. The next renewal collected EUR 2.99 only. This proves refusal,
changed-card recovery and expiry, not completion of a browser 3DS challenge.

### Database and application results

Maxis's disk was overloaded during the broad run: queue depth reached 17–28,
package installation progressed at roughly one package per minute, and database
fixtures timed out. Portable checks therefore ran locally on Minis, using an
owned PostgreSQL 17 container on loopback port 59433 with Europe/London as its
default timezone. Each integration file applies the real migrations into its
own schema. No native application was built.

- UOA `ff7622a4`: all 58 billing integration files ran, with **227 passed,
  3 failed, zero skipped**. Failures exposed UTC-month discovery and invoice
  retry lease mismatches. The failed report is retained.
- UOA `6a0b0d89`: all 134 billing unit files passed, **778 tests, zero skipped**.
  Five prior actor-test failures came from an outdated fixture reaching the
  real assurance authority. The corrected fixture also verifies refusal when
  that authority is unavailable or the organisation requires SSO.
- UOA `88cf9ce0`: the complete corrected run passed **778 unit tests in 134
  files and 246 database tests in 59 files, zero skipped**. Month discovery,
  exact invoice retry leases and per-worker queue ordering now pass alongside
  the wallet and budget timezone regressions. Provider boundaries in these
  suites are doubles; they do not establish hosted payment readiness.
- UOA `a46e25b0` adds eight organisation/team commercial-exception cases;
  its focused entitlement file passed all 15 tests. Standard, waived and
  custom seat prices preserve paid AI usage; an explicit FREE tariff zeros
  both. Paid seats with free AI are not represented by that existing mode.
- Real database probes showed incorrect wallet boundaries and budget hold totals
  under offset timezones. `6a0b0d89` fixes these UTC comparisons; the focused
  wallet and credit-budget cases pass for UTC, London, New York and Kathmandu.
- Nessie `5847770628`: funding/provider-admission gates passed **41 + 27 + 5
  cases** through Turbo. The new journey exercises the actual inference
  connector with provider/database doubles: a refused Ledger request does not
  block a subsequent personal subscription, and disconnecting that subscription
  does not silently fall back to Ledger. Some cases overlap between the gates.
- Nessie worker typecheck, focused test lint, Markdown structure and all seven
  translation catalogs passed. UOA API typecheck and focused lint passed.

The broader Maxis baseline also failed: 760 passed and seven assertions failed,
with one collection failure. It is not counted as a passing check. The complete
local reruns above are the successful unit and database evidence. Failed
baseline reports remain available beside the corrected results.

### Headless browser evaluation

All nine existing billing journeys have passing local runs against Vite and
synthetic API boundaries. The product UI is unchanged by this audit. Evidence
is retained outside the worktrees under `Documents/Codex/2026-11-04/nessie-billing-audit`.

| Journey | Passing Nessie revision | Scope |
| --- | --- | --- |
| Privacy, region, organisation creation, credit offers, attention | `68a6774ca5` | Existing rendered customer flows and refusal states |
| Invoices | `672905c2d8` | Desktop/mobile, light/dark, payment/refund/credit-note display and mock PDF transport |
| App Store purchase boundaries | `672905c2d8` | Purchases hidden where required; bridge fixtures, not an installed app |
| Budgets | `9d287787e6` | Manager/member scope, held-run retry, saved exact credit limit, composer without a cap control |
| Payment recovery and responsive layouts | `82c4119af2` | Failed/cancelled/authentication-required purchase recovery, preserved Designer conversation, Czech/German at 320/390/768/1280 pixels |

The first runs retained failures from stale fixtures: iOS deliberately hides
purchase controls, manual Designer configuration hides its conversation until
the Create tab is selected, and required credit-limit labels include an
asterisk. The budget standard deliberately removed composer credit caps.
Corrected assertions follow these current flows. An invoice heading timed out
on its first cold route load; its diagnostic rerun passed without a product
change. That does not establish hosted performance. Representative payment
recovery, held-run and partial-refund screenshots were visually inspected.
These passes do not establish real hosted signup, invitation acceptance,
Stripe card collection or legal PDF contents.

### Additional expiry and card-retention checks

New database probes found that the final credit key and automatic-reload
disable guards admitted a key expired ten minutes earlier in New York, while
rejecting one still valid for ten minutes in Kathmandu. Cancellation expiry
also shifted with the session timezone. UOA `f98739cb` adds a migration that
scopes those four financial guards to UTC. All **60 focused database cases**
pass across UTC, London, New York and Kathmandu, including the already-correct
payment-action guard's expiry after lock contention. The full PostgreSQL run
at that revision passed **296 cases in 61 files**, with no skips. No existing
financial records were rewritten.

Nessie `d1d9adde71` completed a real headless Stripe Checkout on the Mac in the
named sandbox. Customer `cus_VZKvKg8CsRK2M3` paid EUR 5 once; PaymentIntent
`pi_3UYCIfGer0cNi5R20USCM2cu` succeeded and card
`pm_1UYCIeGer0cNi5R2cezjEMvb` remained attached to that same customer. The visible
Checkout disclosed future payments. This is a provider fixture, with no UOA
credit grant or automatic-reload consent. Its initial browser-loader failure
and the subsequent same-session recovery are retained.

UOA `7c13f4d5` applies that card-retention parameter to new Nessie credit
Checkouts. The 25 focused Checkout/funding tests, API typecheck and full
**787-case unit run across 134 files** pass, with no skips.
Other products keep their existing policy; saved-card retention does not
activate automatic reload. This change remains on the task branch and does
not establish the separate signup subscription or hosted onboarding flow.

### Credit purchases, recovery and invoices

On the Mac, Nessie `5b26110001` continued the original declined Checkout for
customer `cus_VZL3ScL2VC2bM9`. Stripe retained the contact email as read-only
when the browser reopened it. Two rejected attempts collected zero; correcting
the card on the same Checkout paid PaymentIntent `pi_3UYCNTGer0cNi5R21ixdWjN7`
once for EUR 5. The earlier failed evaluations remain beside the passing one.

Nessie `23085b1f2f` completed the test bank's 3-D Secure challenge in the
browser. PaymentIntent `pi_3UYCW6Ger0cNi5R20reybpZX` first required action
with zero received. Its single successful EUR 5 charge then carried Stripe's
authenticated result. This proves the one-time purchase challenge, not SCA
completion for hosted subscription onboarding.

All **15 real Checkout purchases** passed at the same revision: 5, 10, 20,
100 and 500 each in EUR, GBP and USD. Each had its own test customer, one
successful charge for the selected amount, no refund, and an attached card.
The matrix used inline evaluation Prices, not the deployed UOA catalog.

Separately, UOA `fa458d65` passed **15 PostgreSQL purchase cases** on Minis.
Each exercised offer selection, Checkout creation, zero grant before payment,
refusal of an amount short by one minor unit, and duplicate delivery of the
correct payment. Every case produced exactly one credit entry, one invoice
source in the purchase currency, and the expected balance increase without
changing existing reload consent. Actor, provider and FX inputs were fixtures;
these were not deliveries from the real Stripe Checkouts above.

UOA's invoice fixture at `7c13f4d5` also emitted an A4 PDF through its real
renderer. The page visibly showed a USD 5.00 prepaid credit purchase, 4.17
subtotal, 0.83 included tax, 5.00 paid and 0.00 outstanding. It distinguishes
the 31 August payment date from the 1 September issue date. The issuer, buyer
and tax policy were synthetic. This verifies the rendered fixture and its
arithmetic, not the hosted tax setup or a particular jurisdiction's compliance.

The staging Nessie database was inspected inside a verified read-only
transaction through root SSH. No existing financial dates or records were
rewritten. Simulated time advances use owned Stripe clocks and isolated SQL
fixtures. Neither serving UOA configuration nor live Stripe settings changed.

The repeatable hosted audit also ran against UOA revision
`uoa-auth-00359-fv6`, image `5c52adcf`, in execution
`uoa-nessie-readiness-20261104-2231-88ts5`. Its read-only snapshot still
found zero Nessie subscriptions and zero seat contracts. The server's
original test-account credential still returned `api_key_expired`, the
default still did not collect paid seats, and all three currencies lacked
requested denominations. Audit execution succeeded; hosted readiness was
explicitly **blocked**.

## Implementation boundaries

### Commercial terms to review before live configuration

| Term | Candidate / current evidence |
| --- | --- |
| Standard seats stored in UOA | EUR 2.99 / GBP 2.99 / USD 3.99 per active human per month; currently neither default nor assigned |
| Public advertised seat price | EUR 3; needs alignment with the selected stored tariff |
| Initial charge | Every member, including the creator, charged when the paid subscription starts |
| Addition and rejoin | Immediate prorated invoice for each new acceptance; no reusable balance of seats |
| Removal | Immediate access removal; lower renewal quantity; no refund or credit |
| Tiny prorations | Stripe carries amounts below its charge minimum to a later invoice; exact behavior is included in the probe |
| AI purchases | Requested 5, 10, 20, 100 and 500 in the selected billing currency; not yet provisioned in UOA |
| Free/custom seats | UOA operator assignment at organisation/team scope; usage remains paid unless separately waived |
| Taxes | Sandbox tax setup is pending and Price tax behavior is unspecified; the tests exclude tax |

The hosted service still runs the baseline rules. The candidate branches add monthly
licensed seats, a saved card at Checkout, an ordered membership-payment queue,
independent seat and usage terms, and the new manual top-up catalog. Publication
in the hosted account requires a working test key and a deployed UOA revision.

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

## Candidate results on 5 November

- In the named Stripe sandbox, UOA `c30cf34f` created a real EUR Checkout.
  The owner entered a test card, paid EUR 2.99 and saved the card. Accepting
  a mid-cycle membership charged EUR 1.64. Removing the member left one
  licensed seat for renewal and issued no credit. The two paid invoices were
  both persisted twice through the UOA projector and produced two cash records.
  This journey supplied a fixture actor and wrote UOA membership through Prisma.
- UOA reconciled 27 real invoice observations across EUR, GBP and USD against
  PostgreSQL. The small-charge cases deferred EUR/GBP 0.09 and USD 0.13. The
  later renewals collected EUR/GBP 3.08 and USD 4.12 respectively. Replay
  preserved one record per cash invoice.
- On Maxis, UOA `cb9b6896` passed all 794 billing unit cases. Its focused
  PostgreSQL journey applied the membership triggers, an overlapping scheduler
  claim, a decline, recovery, removal and rejoin. The production tenant role
  could inspect its own unpaid scope through the restricted function and could
  not read the underlying collection table. All 12 focused cases passed.
- Nessie `448ae0dfd1` passed 120 API SSO contract cases through Turbo on Maxis.
  On desktop and phone, new owners reached card registration from organisation
  creation, recovered a refused region update and retried an unavailable
  statement. The invitation journey at `0f56409ae5` preserved the entered
  invite and showed a recovery action for both capacity and payment refusals.
  These browser journeys used controlled API responses.
- Rechecking hosted UOA `5c52adcf` at 00:15 UTC in Cloud Run execution
  `uoa-nessie-readiness-20261104-2231-4xqkd` found the same expired
  original-account key, zero Nessie subscriptions and no published regional
  licensed prices or complete manual offer sets. Existing customers in that
  account preclude substituting the named sandbox.
- All 15 UOA credit purchases passed in the named sandbox. The real Checkouts
  covered 5, 10, 20, 100 and 500 in each currency. Each payment saved a card
  and produced an invoice and one wallet entry. Automatic reload stayed off.
  EUR and GBP used live Stripe FX quotes. Replaying the original failed USD 5
  event into a reconstructed pending purchase granted 5,000 credits once.
  Resuming an interrupted EUR 5 Checkout used its original row and session.
- Applying the catalog provisioner twice in the named sandbox produced three
  monthly licensed prices. EUR 2.99 is `price_1UYEz0Ger0cNi5R2zSdZ5Ct1`,
  GBP 2.99 is `price_1UYEz6Ger0cNi5R2c1UZ1r3k` and USD 3.99 is
  `price_1UYEytGer0cNi5R2hnkXs2EK`. Each has unspecified tax behaviour.
- Twelve PostgreSQL cases verified standard, custom and zero-price seats with
  paid or waived usage at both operator assignment scopes. The effective
  tariff month governs Checkout and invitation admission. Two concurrent
  acceptances raised the seat quantity from two to three and three to four.
  The operator cases set terms before opening a Stripe contract. UOA pins
  an active subscription to its agreed price and rejects an overlapping
  team contract under an active organisation contract. The owner still needs
  to choose which seat price applies to a person in both scopes before that
  combined case can be billed.
- Ledger `ba65de9` passed all 29 commercial dispatch and gateway admission
  cases on Maxis against a migrated, seeded PostgreSQL 16 database on Minis.
  Its HTTP 402 credit refusal made zero provider calls. Other cases covered
  pre-dispatch reservation, exact-once settlement and ambiguous acknowledgments.
  Upstream providers and UOA responses were controlled. The first run lacked
  service seeds. A five-second timeout interrupted the cross-host queue test
  on the second run. All cases passed together on a fresh seeded database with
  a 60-second timeout.
- UOA `7972e194` passed all 803 billing unit tests and all 325 PostgreSQL
  cases (138 unit files, 64 integration files, zero skipped). Maxis ran the
  suites against the isolated PostgreSQL 17 database on Minis. The previous
  database run had eight failures. The fixes preserve historical free tariffs
  with reserved prepaid funds and compare database timestamps using the
  database clock. All 32 cases in the three affected suites also passed alone.
- UOA `40b380b0` exercised the signup and invitation services against Stripe.
  The founder created the organisation and default team, chose Europe and
  paid EUR 2.99. UOA refused invitations both before choosing a region and
  before registering a card. Neither refusal created an invitation or an
  email. After payment UOA issued one invitation into a test mail sink.
  Two acceptances queued one EUR 1.64 charge. UOA withheld the member's
  Nessie access until collection, then granted the team. Removing the member
  revoked access before the scheduler reduced the renewal quantity to one.
  Both paid invoices reconciled to PostgreSQL. The billing actor and email
  delivery were fixtures. Hosted sign-in and mail delivery remain to verify.
- The original invitation incident has no identified cause. Staging had no
  active Nessie seat subscription that could have run out of purchased seats.

## Acceptance evidence still required on the hosted service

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
