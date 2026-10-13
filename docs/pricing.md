# Nessie pricing and access policy

Last policy update: 2026-10-13.

This is the source of truth for Nessie's commercial rules and the product
restrictions they drive. Keep it current in the same change as any affected
tariff, trial, storage, seat, payment-recovery or customer-facing behaviour.
The [customer-billing standard](standards/customer-billing.md) owns the
technical authority boundary. This document records the required policy;
the delivery table below distinguishes that policy from shipped behaviour.

## Authority and scope

- UOA owns prices, tariff assignment, subscriptions, payment consent, invoices,
  payment outcomes, trial terms, seat capacity and commercial deadlines. It
  also remains the sole authority for identities, organisations, teams and
  invitations. Nessie must not create a second commercial or identity store.
- Nessie owns product restrictions, history visibility, storage measurement,
  upload admission, and its notification and Personal Assistant surfaces.
  Resolve those decisions from current UOA facts, not a tariff name, a positive
  seat price, a cached manager statement or an unsuccessful network request.
- Storage capacity and its free allowance belong to the **company**, meaning
  one UOA organisation, shared across all its teams. An aggregate allowance
  never grants access to another team's content.
- Owners and administrators are the recipients of company billing warnings.
  Regular members do not receive payment failures, amounts or recovery
  deadlines. They can see the functional restriction affecting their work.
- The hosted commercial policy does not silently turn an unbound, no-IdP
  local installation into a customer subscription.

## Standard prices

Prices are monthly, in the company's billing currency. These are fixed
catalogue prices, not prices recalculated from exchange rates at each payment.

| Item | EUR | GBP | USD | Quantity |
| --- | ---: | ---: | ---: | --- |
| Human seat | €2.99 | £2.99 | US$3.99 | Each eligible human per month |
| Storage | €9.99 | £8.49 | US$10.99 | Each whole 1 TB block per month |

The seat prices implement the requested approximately three-euro/three-pound
and four-dollar positioning with `.99` endings. The storage prices apply the
same `.99`/`.49` retail convention to the requested €10 rate and regional
equivalents. The regional storage choices used the
[ECB's 12 October 2026 reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.ff.html)
as an indicative comparison (EUR 1 = USD 1.1181 / GBP 0.84478), not a payment
conversion promise. Tax calculation follows the existing UOA/Stripe checkout
configuration; do not invent new tax treatment from these figures.

Automatic seats count eligible humans, not agents. A company agreement counts
the same person once across teams. Preserve effective-dated membership,
proration and invoice evidence. Fixed purchased-seat agreements remain
supported, with admission constrained by their capacity. A zero seat price
does not itself mean the company has only free-tier access.

Inference, SMS and other paid third-party services remain separately charged.
Standard usage retains the UOA standard rating policy; its existing default
markup is 30%. The private tariff below is an explicit exception, not a
change to all standard customers. A change to published usage markup must
also update this document.

Use new immutable UOA tariff versions and Stripe Prices when amounts change.
Do not rewrite an existing invoice, silently migrate an accepted subscription,
or change credit denominations/top-up consent to achieve a retail price ending.
Seats retain UOA's membership-interval rating and amount-based invoice lines;
they do not require a second licensed Stripe seat item. Storage uses its own
licensed monthly Stripe Prices with the purchased block quantity.

Regional seat currency is separate from prepaid usage valuation. Nessie's
prepaid inference continues to use USD provider-cost and credit evidence even
when its seats are paid in EUR or GBP. Show those amounts in their actual
currencies; do not add them together or relabel USD usage as regional money.
This does not change existing balances, top-up offers or accepted terms.
An uncovered cross-currency usage liability needs reconciliation, not an
invented exchange rate. New terms must record both currencies explicitly.

Selecting a published standard seat plan accepts a prospective company seat
agreement; it does not rewrite previous usage terms or receipts. A company's
first funded usage agreement can begin on acceptance when there is no accepted
or metered prior liability. Existing usage changes retain their evidenced next
UTC-month boundary. Show the actual usage activation date and funding
eligibility; an interim uncollected default must not grant free inference.
Independently valid paid or at-cost funding retains its own eligibility.

## Private friends-and-family tariff

An operator may explicitly assign a private at-cost agreement to selected
companies, including a person's single-person company. It has no seat or
platform fee. Third-party services are charged at attributable provider cost,
with **zero markup**: inference, phone-number rental, SMS and other paid
services must all honour the assignment. Any attributable paid storage cost
must use recorded cost evidence, not the standard retail rate or an invented
zero. Missing cost evidence is an unresolved quote, not permission to charge
the public tariff.

Private storage uses an immutable company-specific record of the attributable
provider cost, its coverage period and source evidence. Collect in the actual
provider-evidence currency, shown and accepted in the storage mandate, even if
the seat agreement uses another currency. Do not invent an exchange rate,
allocate a shared hosting bill without evidence, or apply retail `.99` endings
to at-cost amounts. Round once to the supported payment minor unit. Missing or
expired evidence holds new charges and renewals for reconciliation; it is not
a customer payment failure. End or explicitly replace an existing retail
storage agreement before activating private storage pricing.

Private tariffs are absent from public plan lists and customer-selectable
upgrade actions. Relationships are never inferred from names or email domains.
Granting one person private pricing must not silently grant an unrelated
shared company the same agreement. Per-person fee exceptions inside another
company are not part of this company-assignment policy.

## Trials

Company trials have an operator-configurable duration, with a default of one
calendar month. Record an explicit start and end; handle end-of-month dates
without turning a month into an undocumented fixed number of days.
Calculate the default month in UTC and show the exact end to the operator;
an explicit end overrides that default.

The trial waives seat/platform fees and supplies the corresponding product
access. It grants **no free inference credits** and does not waive phone
numbers, SMS, paid storage or other chargeable third-party services. The only
included storage is the free allowance below. There is no included first TB.

At expiry, a company without an independently accepted, active subscription
returns to the free tier. An accepted paid agreement can continue access.
Starting a trial is not consent to an undisclosed paid renewal.
UOA's existing blanket `free` usage-rating mode is not this trial or Nessie's
free product tier: that mode makes metered usage free as well.

## Free tier and chat history

Existing members can continue communicating without a seat subscription.
Only the most recent **14 days** of chat history are available. Older messages
remain stored and become available again when the company has the appropriate
subscription or trial entitlement; they are **hidden, not deleted**.

Enforce the history boundary on the server for feeds, direct reads, previews,
search, exports and agent context/recall. Linked attachments must not bypass a
hidden chat's boundary. Restoring history never bypasses ordinary team,
conversation or document permissions. A chat notice explains the limit and
how subscription restores older history. Hidden history still counts as
stored content.

No new people gain team access without the necessary product entitlement and
available seats. An invitation can reach its recipient, but a recipient who
cannot yet be admitted gets a waiting screen explaining that the team needs
more seats. Rechecking after seats are available resumes the same invitation;
do not invalidate it or require a duplicate invitation to recover. UOA owns
the invitation and final membership grant, including hosted acceptance paths.

## Storage and automatic expansion

- The free allowance is **100 MB per company**. Decimal units apply:
  100 MB = 100,000,000 bytes; 1 TB = 1,000,000,000,000 bytes.
- Paid storage is sold in whole **1 TB blocks**, independently of seats.
  One block provides 1 TB total capacity, two provide 2 TB. The 100 MB
  allowance is replaced by purchased capacity, not added to each block.
- Charge from the first paid block; the earlier suggestion of an included
  first TB is superseded. Buying storage alone does not unlock paid seats or
  longer chat history.
- When usage would exceed capacity, automatically add the required number of
  blocks and charge using a specifically authorised storage-expansion payment
  mandate. An AI-credit auto-top-up mandate is not storage-payment consent.
  Without a payment method/mandate, explain the cap and offer storage setup;
  never manufacture consent or attempt an unauthorised charge.
- Concurrent uploads, repeated jobs and callback retries must converge on one
  capacity expansion and charge. Do not add a block for every failed retry.
  Automatic expansion does not imply automatic reduction or refunds when
  someone later deletes data.
- The first block purchase establishes an independent monthly storage
  subscription. Its billing period starts when Stripe creates the initial
  invoice; settling that invoice later does not move the renewal date.
  Show the actual period and renewal date. Later blocks retain that date and are
  prorated and invoiced immediately for the rest of the current cycle. Storage
  setup shows the recurring block price, current-cycle charge and automatic
  expansion terms; UOA retains the accepted terms. Existing subscriptions must
  not be silently moved to a new renewal schedule.

Uploads, generated files and thumbnails update usage and check admission
**immediately**, using the single FileService boundary and transactional byte
accounting. Do not rescan all files or sum the whole history of storage events
on every request.

Run the additional **database-content calculation once a day**. Count all
persisted customer content: chat/messages, document bodies and versions,
other saved/generated content and their owned durable records. Maintain an
explicit schema/ownership inventory so a new content table cannot silently
escape accounting or be attributed to another company. Use a documented,
versioned logical byte measure for database rows, not fluctuating physical
Postgres pages, WAL, indexes or shared infrastructure overhead. Count each
stored blob once and include retained hidden history.

The effective usage combines the latest complete database snapshot with the
current immediately accounted file bytes. Store its measurement time. A daily
scan can itself trigger block expansion. Jobs must survive restarts and work
across instances without double counting, stale snapshot overwrite or duplicate
charges. A failed scan never becomes a zero-usage snapshot.

At an enforced storage cap, show a clear storage-full message on upload and
document surfaces, with the appropriate administrator action. Keep reading
and text communication available. Paid expansion failure follows the grace
policy below; after its deadline, uploads stop even if current usage is below
the ordinary free allowance.

## Payment failure and recovery

The three categories have separate consequences. Failure of an optional
credit purchase or one phone-number payment does not downgrade the whole
company's seat subscription.

| Failure | Notice and grace | Consequence if unresolved |
| --- | --- | --- |
| Seat or storage subscription/automatic storage charge | Owners/admins get an alert and a message from their own Personal Assistant; 24 weekday hours | Company enters restricted free-tier access: no new people, no uploads; existing members keep communicating with 14-day history |
| AI-credit purchase/top-up | Explain exhausted credit on the affected agent/chat when credits actually run out | Pause only work funded through our exhausted inference-credit account; no company-wide downgrade |
| Phone-number recurring payment | Seven calendar days and at least three warning stages, including email | Cancel the unpaid number's subscription and release that exact provider number after fresh payment/notification checks |

### Seat and storage deadline

The deadline is **24 weekday hours** after the original confirmed payment
failure. Pause the clock throughout Saturday and Sunday in the company's
configured IANA billing timezone, with an explicit UTC default if no timezone
is set. Friday evening therefore reaches Monday evening. These are all
weekday hours, not eight-hour office shifts; do not silently add a public
holiday calendar. Cover daylight-saving transitions and weekend-start failures.

Payment retries, page refreshes and repeated webhooks do not restart grace.
Several unresolved qualifying failures cannot extend an earlier deadline.
An automatic payment that needs additional card authentication also needs
administrator recovery and starts the same grace policy. A later decline for
that invoice must not restart its clock. An attributable final seat invoice
after subscription cancellation remains a seat debt, even when Stripe calls
it a standalone invoice. Inference-only invoices retain their separate policy.
During grace retain the relevant product access and pending capacity. After
expiry restrict new admissions/uploads, preserve data and current memberships,
and continue text communication with the free history window.

Only confirmed UOA payment/standing restores access and clears recovery work;
a browser return from checkout is not payment proof. A UOA outage is not a
confirmed failure, a free-tier assignment or permission to destroy content.
If access cannot be verified and a bounded in-memory receipt has expired,
recent 14-day reading and text communication remain available. Older history
and new uploads/admissions are temporarily unavailable until authority returns;
explain the verification problem rather than claiming an unpaid subscription.

Keep Stripe's automatic collection. Its initial incomplete subscription can
expire before the weekday grace ends. That expiry does not reset or shorten
our grace or prove payment. Recover a terminal unpaid first attempt under the
same logical purchase and original incident, after checking that no live or
paid attempt exists. A replacement establishes its own invoice period; the
pending access under the expired attempt is grace, not another subscription
charge. Do not reset an active subscription's billing anchor merely because
payment arrived later. See [Stripe's subscription lifecycle](https://docs.stripe.com/billing/subscriptions/overview)
and [billing renewal dates](https://docs.stripe.com/billing/subscriptions/billing-cycle).

Warnings go **only to current owners/admins**, using UOA's authoritative
membership. Deduplicate by incident, recipient and stage. Include the actual
deadline and an authorised recovery doorway. Delivery must work even when
paid inference credits are exhausted; do not require a billable model call
to construct a payment notification. Revoked admins must not receive later
warnings. Ordinary members see only the restriction needed to explain their
current action.

### Exhausted inference credits

The affected agent/chat says: “Your organisation has run out of credits.
Please top up so we can continue responding.” A regular member can see that
operational notice without receiving private payment-failure detail. Present
top-up controls only to a billing manager; otherwise direct the member to an
administrator. A failed checkout with remaining credits does not stop work.

Independently funded personal subscriptions and local providers retain their
own eligibility. Paid tools still require their own funding. Never bypass
paid execution admission merely because a company has a trial or at-cost plan.

### Phone-number recovery

Warn at the original failure, three days later, and six days later (a final
24-hour warning). Use the owners/admins' alert and Personal Assistant surfaces
and include email delivery in the warning sequence. Record successful
transport acceptance, retry failed deliveries, and do not release a number
without the required warning stages, including email, having been sent.
If the final warning arrives late, allow at least 24 hours after its accepted
delivery as well as the original seven-day minimum. Sending three delayed
warnings together must never permit immediate cancellation.

At seven days, reread authoritative payment state immediately before
cancellation/release. A successful payment retires pending reminders and
release work. Provider release must be idempotent and recover safely after
a lost acknowledgement; canceling a Stripe item alone is not evidence that
Twilio released the number. Do not cancel another paid number or unrelated
seat/storage services because one add-on is unpaid.

Twilio charges recurring rental while a number is held, including during
account suspension. The seven-day customer grace is our policy and does not
make our provider costs disappear. Twilio documents a limited post-release
restoration window; do not promise a customer that a released number can
always be recovered. See [Twilio number lifecycle guidance](https://www.twilio.com/docs/phone-numbers/best-practices)
and [suspended-account billing](https://help.twilio.com/articles/223183088-Do-I-still-get-charged-for-phone-numbers-when-my-project-is-suspended-).

## Homes and doorways

- UOA Billing owns operator tariffs, private company assignments, trial terms,
  storage mandates and payment-recovery facts.
- Nessie's existing Credits and billing surface owns the customer plan,
  purchased capacity and recovery actions; organisation management leads to
  seat management. Use UOA-authored prices and actions there.
- Chat shows its history limit and affected agents' exhausted-credit notice.
- Invitation acceptance and team entry show the seat waiting state.
- Uploads and Documents show storage admission failures where they occur.
- Owners/admins reach recovery from the alert bell and their own Personal
  Assistant messages; phone warnings also arrive by email.

## Delivery and verification

This policy is not a statement that all controls are already deployed.
Inspection on 2026-10-13 found:

| Area | Verified baseline | Outstanding delivery |
| --- | --- | --- |
| Seats | UOA supports per-seat prices, automatic/fixed quantities and proration; Nessie renders them. The three standard regional tariff versions below were created and read back in UOA | Connect explicit product standing and customer subscription setup; separate regional seat currency from the existing USD credit valuation before enabling EUR/GBP terms |
| Live Nessie tariff | UOA admin showed “At cost (no payment)”, zero monthly fee, no assignments and zero subscriptions listed | Do not mistake that default for collecting seat or usage payments |
| Stripe mode/catalogue | UOA's configured credential resolves to the Mac CLI's account in **test mode**; the three specified storage Prices were created and read back in that test account | Bind the tested catalogue through UOA; live collection needs a deliberate rollout, not a global mode change during product development |
| Trials | Existing Stripe `trialing` projection starts billable seat evidence; blanket free rating waives usage | Explicit configurable fee waiver, expiry and cost-preserving trial contract |
| History/admission | Team and invitation authority is already UOA-backed | Shared server history boundary, recoverable seat waiting flow and visible notices |
| Storage | File byte ledger and hard quotas exist | Immediate counters plus daily complete DB measurement, block commerce/mandate and automatic expansion |
| Recovery | Credit refusal notices and per-caller billing attention exist | Durable admin-wide notifications/PA, weekday grace and phone warnings/email/release |
| Private pricing | UOA has at-cost tariffs | Verify every paid service, particularly phone pricing, honours the private company assignment |

An unreleased Nessie implementation checkpoint at `f5e88582e` has passed the
focused commercial-access Turbo gate on Maxis against PostgreSQL in Fedora:
12 tests passed, none skipped, both after upgrading the checkpoint database
and after applying all 551 migrations to a fresh dedicated database. This
covers the implemented meter and initial history/receipt tests, not every
end-to-end policy above. Remaining flows, package checks and headless browser
verification are tracked in [commercial access verification](testing/commercial-access.md).

Test storage catalogue: account `acct_1Sn2VfGY1l8e0vu2`, product
`prod_VQw4xRwxEY9C2r`; monthly licensed Prices are
`price_1UQ4CeGY1l8e0vu2SbC1rJQo` (EUR 999 minor units),
`price_1UQ4CgGY1l8e0vu2uKPS2yzh` (GBP 849), and
`price_1UQ4CiGY1l8e0vu2dDg7U3Ld` (USD 1099). Their lookup keys are
`uoa_nessie_storage_{eur,gbp,usd}_tb_month_v1`. These are test resources only;
creating them did not subscribe or charge any customer or enable collection.

UOA standard seat tariffs created on 2026-10-13: `standard-eur` v1
(`cmv6n8owh0fr9s601vg5u5wth`), `standard-gbp` v1
(`cmv6n999w0frys601fpi9qqwu`), and `standard-usd` v1
(`cmv6n9spc0fs8s601mc8y1qg4`). Each uses the seat price above, automatic
active-seat quantity, proration, Stripe collection and prepaid usage with
the existing 30% standard markup. They remain unassigned; the service default
was not changed. Creating tariff terms does not activate a customer payment.
Code inspection found that prepaid credit rating currently rejects a non-USD
tariff currency. EUR/GBP seat setup must resolve that coupling without
redenominating credits or silently interpreting USD provider costs as another
currency. Keep these terms unassigned until the complete billing path passes;
use a new immutable version if its stored terms need to change.

Before marking complete, verify seat deduplication, trial boundaries, private
tariff invisibility, zero-markup provider quotes, immediate upload concurrency,
daily DB coverage and restart recovery, idempotent expansion/payment,
Friday-to-Monday grace, payment-before-deadline races, admin-only delivery,
all three phone warning stages, failed email delivery, no premature release,
14-day history through every read/context path, subscription restoration and
team isolation. Run focused server tests and relevant headless Playwright
journeys, including ordinary-member views. Record actual results here when
the policy ships. A spec, API schema or UI notice alone is not completion.
