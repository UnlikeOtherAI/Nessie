# Site Agent Toolbox: regional monthly pricing per site agent plus inference

Status: implementation plan, 17 October 2026. The inactive Stripe test catalog
below has been configured. No UOA tariff or live catalog item has been configured,
subscription created, payment taken, or production entitlement enabled by this
document. The regional unit prices and one-installation/one-agent lifecycle are
fixed by the product brief, as are one 14-day trial per team/site and first-paid
charge proration to the team billing date;
the billing implementation below is proposed. Existing code was inspected at this branch's base.

## Commercial unit and scope

Charge **per site agent per month**, plus separately metered inference, at the
fixed price for the UOA-approved billing region:

| Currency | Monthly price per site agent | UOA minor units |
| --- | --- | --- |
| EUR | €29.99 | `2999` |
| GBP | £29.99 | `2999` |
| USD | US$34.99 | `3499` |

These are independent approved prices, never exchange-rate conversions. UOA
selects the approved regional offer from the organisation's billing region;
Nessie does not infer currency from locale, IP address or browser preference.
Unsupported regions cannot purchase until UOA publishes approved terms. Each
site agent is an additional per-installation subscription/line: **prorate its
first paid charge from trial end (or immediate paid activation if ineligible)
to the selected team's existing monthly
invoice date, then renew on that same team date every month**. Do not start an
independent installation anniversary, charge a full month for the partial first
period, or move the team's existing billing date. UOA owns the exact anchor,
period boundaries, region-change treatment and proration calculation. Start
service after UOA confirms trial or paid activation. The subscription trial
lasts 14 days; inference is separately billed throughout and has no free allowance.

| Dimension | Launch rule |
| --- | --- |
| Product | Site Agent Toolbox is a paid feature of existing `nessie`; provisional offer key `site-agent-toolbox` |
| Organisation | Each UOA organisation remains its own tenant |
| Team | Selected UOA team is the ownership/data/payer boundary, not the subscription unit |
| People | Permitted existing team members may use the installation; no per-seat multiplier |
| Installation | Each installation creates exactly one site agent and represents one separately billed unit |
| Agents | Two installations mean two agents and two subscriptions/units, even in the same team or on the same domain; a team entitlement never unlocks all of them |
| Lifecycle | Deleting an installation deletes its agent; an agent cannot be orphaned or reassigned to a regular-agent role |
| Service tools | Installation-bound service tools are never selectable by regular agents; enforce this in tool discovery, configuration writes and dispatch |
| Inference | Separately UOA-rated usage, with zero credits included in the monthly fee |
| Other subscriptions | Do not replace or reprice them; UOA must support purchasing a site-agent unit without an unintended second mandatory base fee |

Each installation is **one additional UOA subscription unit/line, quantity one**,
with resource-specific entitlement and cancellation. Recurring paid lines appear
on the **same selected-team monthly invoice**, not merely on separate invoices
with coincident dates. UOA may implement units as individually managed items in
the team's Stripe subscription or its own authoritative consolidation lifecycle;
Nessie must not assume one Stripe subscription per installation. A scalar team
quantity is insufficient without an authoritative allocation to installations.
Shared Stripe invoice failure requires UOA to define per-resource access; Nessie
never infers cancellation of all agents from one failed initial purchase.

### Stripe catalog staging

The existing Unlike Other Agency Stripe account (`acct_1Sn2VfGY1l8e0vu2`)
contains this inactive **test-mode** product and three inactive licensed monthly
prices. Inactive catalog rows cannot be bought until UOA deliberately activates
and binds them to an installation-scoped offer.

| Item | Stripe test ID | Amount |
| --- | --- | --- |
| Product | `prod_VSQad7IjEqwHHN` | One site agent installation; inference separate |
| EUR monthly price | `price_1URVjcGY1l8e0vu2By8wNRJg` | €29.99 |
| GBP monthly price | `price_1URVjdGY1l8e0vu20sb1k862` | £29.99 |
| USD monthly price | `price_1URVjeGY1l8e0vu2oVHamiMk` | US$34.99 |

All were created and read back with the Stripe CLI on 17 October 2026. The
connected live restricted key refused Products Write, so no live product or
price was created. UOA's current resource add-on path creates its Stripe Product
and Price through `ensureRecurringAddonStripeCatalog` during a guarded checkout;
SMS numbers use this path today. Site agents should use that same UOA-owned
catalog creator after UOA supports canonical-site trial claims, three regional
offers and team-invoice alignment. The inactive CLI test objects are staging
evidence, not catalog bindings to reuse automatically. UOA must read back and
validate the live objects before activation.
Tax behavior remains unspecified pending UOA's approved tax display decision.

Operational limits cover concurrent runs, request bursts, storage, upload size
and tool timeouts. Reuse existing safeguards, measure new resource consumption,
and publish any additional limits before launch. These safeguards do not create
extra pricing multipliers beyond the explicitly purchased site-agent units.

Tax presentation remains a commercial-owner/UOA launch decision for all three
fixed prices: specify whether applicable tax is included and make the offer and
Checkout agree. Never silently substitute another unit price. UOA supplies tax,
unit quantities and final totals; this plan asserts no legal tax treatment.

## One 14-day trial per team and site

The first eligible installation gets 14 days of the site-agent subscription
without its recurring fee. **Inference remains charged separately during trial**
under the same funding and budget admission; show this before trial activation.
No installation, agent, cancellation, reinstall, user or checkout change resets
the trial. After expiry, trial-ineligible installations enter paid purchase.

UOA owns a durable trial grant keyed by the exact `(UOA team, canonical site)`
identity, not installation ID, agent ID, domain spelling, account or subscription.
Atomically claim eligibility once when UOA activates the trial, persist immutable
start/end, and make repeated/concurrent requests return that same grant rather
than start another clock. The same site cannot run a second free trial on another
installation; the first grant is allocated to one installation. Cancelling or
removing that installation forfeits its remaining trial, and reinstall requires
paid activation. Retain the minimal content-free eligibility record after
installation/agent deletion; UOA owns this commercial history. Different verified
sites in the same team may each receive their first trial; another team is a
separate explicit eligibility key, with UOA abuse controls beyond that rule.

Nessie resolves and verifies a stable site identity server-side before requesting
eligibility. Prefer an authenticated service-native site/store/account ID; bind
verified origins to that ID. Normalize URL host case, IDNA, default ports and
trailing dots; paths/fragments never create a site. Verified custom domains,
`www` aliases, redirects and domain changes for the same underlying site retain
the same identity. Do not collapse every subdomain to a registrable domain:
shared-host tenants can be different sites. Where no native identity exists,
require verified site ownership and a durable canonical-site/alias registry with
server-approved alias linking. Never trust a caller-selected canonical ID or
redirect alone as proof of ownership. Unknown aliases stay ineligible/pending
verification rather than receiving another trial. Record remaining abuse risk
for unrelated newly registered domains; no URL heuristic proves business identity.

UOA producer additions: canonical resource registration and alias reconciliation,
atomic eligibility/claim, resource-bound trial state and timestamps, immutable
consumed eligibility/tombstone, cancellation/retirement revocation, and a durable
trial-end transition to prorated paid billing. Trial grant does not imply paid
consent: obtain UOA-hosted payment authorization and disclose the future unit
price, separate inference, trial end and first-charge/renewal terms before any
automatic collection. Without valid consent/payment readiness, expire and hold
the agent at trial end; do not create an unapproved charge. Any corrected site
identity must reconcile consumed grants without restoring eligibility.

## Initial proration and common renewal date

UOA resolves the selected team's authoritative current monthly billing cycle,
including the first boundary after the trial ends and time zone/calendar policy. Register the new
installation as one additional unit under that team's billing relationship.
The paid partial period begins at the immutable trial end, never the trial start. The
checkout quote must separately show the initial prorated charge, its covered
service dates, the fixed full monthly unit price, and the next renewal date.
Nessie renders UOA's exact money and dates; it neither divides by 30 nor uses
local device time to calculate a fraction. Multiple units purchased on different
days/trial-end dates have different first-paid-period charges and the same subsequent renewal date.

For example, a team invoiced on the 10th has an agent trial end on the 24th: its first paid
charge covers the 24th through the next 10th, and subsequent full monthly charges
are on the 10th. This is a date example, not a numerical quote. UOA fixes service
commencement and obtains any changed quote consent before payment; checkout
latency or delayed authentication must not charge for an unavailable interval.
A checkout that crosses its anchor or quote expiry must refresh safely rather
than collecting the old quote and also a new full-period charge.

Stripe supports anchors and initial proration, but hosted subscription Checkout
cannot combine a trial with a billing-cycle anchor. Its Subscriptions API supports
combining `trial_end` and an anchor, so UOA must own that lifecycle or schedule
an equivalent post-trial item activation. This is not implementable by merely
adding flags to Nessie's existing hosted Checkout relay. UOA must also produce
the same team invoice with separate installation lines; anchor alignment alone
does not provide consolidation. [Stripe billing-cycle documentation, checked 17 October 2026](https://docs.stripe.com/billing/subscriptions/billing-cycle)

**Producer gaps:** recurring-addons V1 exposes only current period start/end,
monthly price and opaque action bodies. It has no authoritative team-cycle
reference/version, installation-specific initial-charge quote, covered interval,
quote expiry or next-renewal promise. The existing `seat_timing=prorated` fields
in base subscription/cycle DTOs are seat semantics and do not fill this gap.
Extend the proposed per-installation offer/action contract with UOA-authored
trial eligibility/start/end, initial-paid-charge and renewal presentation plus
an opaque versioned quote binding and immutable canonical-site reference.
UOA must resolve/lock or revalidate the team cycle at confirmation, create the
Stripe billing unit with trial end and first-paid proration aligned to that
boundary (using its supported server-side lifecycle),
and settle the initial charge exactly once through its existing payment lifecycle.
The browser must not supply an anchor, proration mode, rate or date override.

The checkout must preserve the full recurring unit price while distinguishing
it from the lower initial charge. UOA must define a no-existing-team-cycle path:
establish and disclose the team's first monthly anchor before purchase, rather
than silently creating a per-agent anniversary. An organisation invoice date or
another team's date is not an acceptable substitute. A later authorized team
anchor change must update affected units coherently in UOA with explicit charge
adjustments; Nessie cannot reset their anchors on retry, region change or resume.
An unpaid initial paid invoice leaves that installation held after trial; renewal failures
follow the same unit-specific entitlement policy without shifting its anchor.
End-of-period cancellation ends at the common team boundary, including during
the initial partial period; installation deletion still ends use immediately and
uses UOA's retirement/refund decision. Resubscription after expiry is freshly
prorated to the team's current boundary, without charging a paid interval twice.

## Inference decision

Retain the documented UOA default **provider cost × 1.30**, applied exactly once
in UOA, rather than introducing at-cost pass-through. This matches the existing
[billing correctness contract](2026-10-04-token-billing-correctness.md), avoids a
second rating path and preserves the existing commercial contribution toward
metering, payment and service operation. This is a tariff recommendation grounded
in the repository contract, not a verified statement of today's live UOA account
configuration. Confirm the effective tariff before offering paid signup.

Customer wording is “{UOA regional price}/month per site agent, plus inference usage” with the
UOA-authored credit offer and usage terms available before purchase. Do not claim
“at cost”. Provider costs, raw tokens and markup stay out of customer DTOs and
downloads under [customer billing](../standards/customer-billing.md). UOA's fixed
credit denomination is not a regional conversion rule. Any regional credit purchase price
and rounding come from UOA, not browser or Nessie arithmetic.

Every actual hosted provider attempt follows Ledger's existing reservation and
receipt path. Failed requests with confirmed usage can consume credits; unknown
usage is unresolved, never zero. Preserve immutable `RunBillingOrigin`, original
UOA subject, exact team/project/run and root scope through retries.
Inference must remain on UOA's existing credit path during the agent-fee trial;
do not attach it as usage to a trialing Stripe subscription. Stripe's metered
subscription trial excludes usage accrued during that trial from the later
charge ([Stripe usage pricing](https://docs.stripe.com/billing/subscriptions/usage-based/pricing-models)),
which would accidentally make inference free. Personal
subscriptions, BYOK and local inference follow their existing non-hosted-charge
rules where the product permits those modes; they still require the Toolbox
subscription for that installation. No cloud fallback may silently create paid work.

The launch Toolbox must not silently enable other charged services under the
word “inference”. Search, research, OCR, paid browser hosting and external tools
need their existing separate terms and explicit availability; no new bundled
credit charge is invented here. Site transport itself has no inference charge.

## Existing seams and actual gaps

| Existing source | Reuse / constraint |
| --- | --- |
| `api/src/services/uoa-billing-client.ts` | `createUoaBillingClient` binds the `nessie` product and exact UOA subject; dedicated billing app key and fresh signed actor assertion |
| `api/src/services/billing-team.ts` | `resolveBillingTeam` rejects team drift; membership/identity authority remains UOA |
| `api/src/services/uoa-billing-capability.ts` | `getUoaBillingCapability` derives billing-manager permission from UOA, never local owner/admin inference |
| `api/src/services/uoa-billing-funding.ts` | `getUoaBillingRecurringAddons`, `createUoaBillingRecurringAddonCheckout`, cancellation preview and confirmation already relay frozen UOA actions |
| `api/src/routes/billing.ts` | Existing recurring-addons read, offer subscribe and subscription cancellation routes |
| `packages/billing-statement-protocol/src/recurring-addon-types.ts` | Monthly exact-money offers, team scope, `inactive/pending/active/unavailable` entitlement, member projection and cancellation contract already exist |
| `admin/src/components/features/billing/UoaBillingRecurringAddonsPanel.tsx` | Existing offer/subscription surface; reuse instead of a Toolbox-only payment manager |
| `admin/src/facades/billing/useBillingReturnRefresh.ts` | Refresh on hosted return; return is not proof of payment |
| `api/src/services/uoa-billing-invoices.ts`, `uoa-billing-cycles.ts` | UOA-authored invoices, cycles and fixed download routes |
| `packages/runtime/src/ledger-identity.ts`, `ledger.ts`, `run-billing-origin.ts` | Existing delegated paid-call identity, operational usage and immutable financial origin; do not use operational usage to calculate a customer bill |

The inspected recurring-addons V1 consumer contract does **not** support this
per-unit lifecycle: each offer has a single `subscription`, checkout accepts only
`BillingSubjectRequest & { offer_id }`, and cancellation selects only
`subscription_id`. There is no installation reference, quantity, allocated unit
list, or per-installation entitlement. Fixed seat quantity in the unrelated base
subscription checkout is not site-agent quantity support. The contract can carry
exact currency money, but this does not prove all three live offers exist.

Required UOA producer change: publish a versioned per-installation recurring
add-on projection and actions. Bind `native_resource_type=site_agent_installation`
and an immutable product-native `native_resource_id` to the exact product/org/team;
UOA validates registration from the product and owns the subscription binding.
Expose a collection of independently entitled units under an offer, each with its
own frozen subscribe/cancel action and UOA-authored unit price/quantity/total.
For the proposed launch model quantity is one per resource and cannot be edited
by the browser. Idempotency is scoped to that immutable resource: retries return
the same purchase, while two different installations produce distinct purchases.
Cancellation and deletion select the resource as well as UOA's subscription
selector so one unit cannot cancel its sibling. UOA must retain retired resource
identity against delayed checkout/webhooks and prohibit resurrection.

These changes and machine entitlement admission are not present in the inspected
consumer. Do not assume the [embedded-agent plan](2026-10-05-embedded-agents/billing-and-metering.md)
implements them. Extend schemas in UOA, publish, then import byte-for-byte through
the upstream integrity gate; never patch vendored public definitions locally.

## Authoritative entitlement boundary

Keep `product=nessie`; introduce one opaque UOA feature reference for Toolbox.
UOA owns the offer-to-feature mapping and effective subscription state. Nessie
stores the installation's immutable native ID, team and owned agent reference,
configuration, deletion workflow and operational pause reason only. It stores no subscription, Price, payment status, entitlement
expiry, balance or durable copy of the UOA entitlement response.

Propose a new UOA-owned versioned API (names below are proposals, not existing
routes): `POST /billing/v1/feature-access/check`. Request fields are `product`,
`organisation_id`, `team_id`, `feature_key`, `native_resource_id` and, for execution, immutable `run_id`
and `operation` (`configure`, `invoke` or `resume`). UOA validates product-bound
credentials and the authenticated actor or job delegation; a body `user_id` alone
is never authority. Return the same product/org/team/feature/resource, a typed decision
(`allowed`, `inactive`, `pending`, `unavailable`), an opaque decision ID and a
bounded validity interval. No tariff, Stripe ID, raw invoice data or payer
profile is needed. Use `Cache-Control: no-store` for customer relays.

UOA must define the authorization and replay contract before the consumer ships:

1. Interactive configuration uses the existing endpoint-bound actor assertion
   pattern and rechecks current membership in the selected team.
2. Site requests resolve an authenticated installation to its immutable team
   and owned agent server-side. A browser cannot pick another installation's or
   team's entitlement or payer, even when a sibling agent is paid. An
   anonymous site visitor never becomes the billed identity.
3. Unattended runs use a narrowly scoped UOA-issued standing job authorization
   granted by the consenting payer-authorized member, bounded to product, team,
   installation and allowed operations, with revocation and renewal semantics.
   This is an explicit upstream dependency; an expired interactive token or a
   product app key alone cannot act as a perpetual human authorization.
4. The API gates enabling/publishing a site agent and every new invocation; the
   worker checks again before starting or resuming queued work. Shared runtime
   admission checks before each new inference dispatch or externally effective
   tool action, including local/BYOK paths, so expiry cannot be bypassed by a
   long-lived session. Prefer fresh decision reads for mutations/dispatch; any
   presentation cache is in memory only, keyed by exact scope and credential
   epoch, and never used to authorize work.
5. Paid dispatch still independently requires Ledger/UOA funds, budgets and
   current delegation. Subscription access does not authorize spending. Do not
   add another paid-call reservation or double-charge the same attempt.
6. Service tools require the immutable installation-owned agent binding at
   discovery and dispatch. Regular-agent builders, APIs, cloning/import paths and
   direct tool calls reject them, even for a paid team or an organisation admin.
   Installation entitlement grants no general-purpose service-tool permission.

Timeout, malformed response or unavailable UOA prevents new gated work with a
retryable operational hold, never a claim that the card failed. A definite
inactive decision pauses new work until entitlement is restored. Already
dispatched work records its result/receipt safely; do not abandon settlement or
erase a queued job to recover. Recheck before its next effect. Reuse durable
queue recovery and idempotency so recovery does not resend a side effect.
Until standing authorization is ready, launch only interactive authenticated
usage; unattended/public site-agent execution is a blocked release capability.

## Customer journey and lifecycle

Home: the team's Toolbox installation setup/detail surface. Its Subscribe or Manage billing
action opens the existing Credits and billing surface in the same selected team.
Credits and billing is the commercial home; Billing cycles and Invoices remain
its document doorways. A blocked site-agent action has an in-context recovery
notice. Use the navigation framework and preserve the originating screen on
return. Do not create another Stripe settings page or add raw telemetry.

| Situation | Behavior |
| --- | --- |
| First setup | Create one installation and exactly one site agent atomically/idempotently; keep it disabled until UOA confirms trial or paid access. Show the regional UOA unit price, installation, team, initial prorated charge and covered dates, next team renewal, usage and tax terms plus trial eligibility/end and separately billed inference before Start trial/Subscribe; a draft incurs no subscription |
| Checkout | Re-read the installation-bound UOA offer; relay its exact frozen action with quantity one. Reject browser prices, arbitrary quantities, foreign resources and return URLs |
| Checkout return | Refresh that exact installation's entitlement; only UOA's resource-specific allowed trial/paid decision enables it. Pending remains pending; another active agent or a credit purchase is no activation evidence |
| Existing subscription | Reuse only the same installation's subscription. A second installation requires its own purchase; concurrent retries for one installation cannot create duplicate units or agents |
| Inference funding | Separate credit funding from each unit purchase. Team/project/run caps remain UOA-owned and account for concurrent outstanding holds |
| Renewal | UOA charges no subscription fee for the 14-day trial, prorates trial end to the team boundary, then renews each unit exactly once on the selected team's monthly invoice date on the same team invoice with separate lines; Nessie has no monthly collector |
| Failed payment | Follow UOA's entitlement/grace decision for the affected resource. Hold that agent's new work; a paid sibling remains usable unless UOA independently refuses its own entitlement or shared funds |
| Credits exhausted | Shared funding shortage uses `CREDITS_EXHAUSTED` and existing recovery controls; each affected paid attempt is independently refused. Monthly fees do not replenish credits |
| Cancel subscription | Preview and confirm only this installation's unit, with UOA tokens and idempotency. Keep its agent usable until UOA's effective end date; cancel does not itself delete configuration |
| Period ends | Disable that unit's new work, preserving its installation/agent for read, export, deletion or resubscription; other units are untouched |
| Delete installation | Delete its owned agent as part of the durable deletion workflow below; also retire that unit and prevent further renewals. No ordinary-agent conversion or orphaned agent survives |
| Resubscribe | An existing nondeleted installation reuses its agent with fresh UOA authorization. Reinstall after deletion gets a new installation ID and exactly one new agent but retains consumed team/site trial eligibility; no old checkout or entitlement is reused |
| Documents | UOA identifies each charged unit and its approved regional price/quantity. Actual credit purchases remain separate; prepaid inference consumption is never invoiced twice |

Deletion is distinct from cancelling at period end. The deletion confirmation
must show UOA's unit-specific cancellation preview and explain that removal ends
use immediately while UOA determines any refund/remaining paid-period treatment.
Require current deletion authority and billing-manager authorization for retiring
a paid unit; a member without that authority can request deletion but cannot
leave an active renewing subscription behind an invisible agent.

Use a durable, idempotent deletion operation: mark the installation as deleting
and fence all new agent effects; obtain UOA's resource retirement/cancellation
acknowledgement; then transactionally delete the installation and its owned agent
through the normal content-deletion policy. UOA refusal/unavailability leaves an
explicit deletion-pending operation for retry, not a successful deletion claim.
Retain only the minimum content-free operation/resource tombstone, UOA-owned consumed trial eligibility and immutable
financial origins needed to finish reconciliation. A lost acknowledgement,
process crash, or delayed payment success must converge to retired/nonrenewing
state without recreating an agent, duplicate cancellation or hidden charges.
The producer must handle checkout-in-flight retirement too; this is a launch
gate. Never hand-delete pending financial recovery work to get unstuck.

Cancellation or deletion must not affect another installation, the whole Nessie
relationship, credit funding or other teams. Ordinary members receive the
privacy-safe resource entitlement view and no manager payment details.

## Delivery sequence and acceptance

1. **Confirm terms in UOA.** Inspect the effective tariff, EUR/GBP/USD regional offers, offer
   independence from base subscriptions and tax display. Configure the approved
   offer in UOA's test environment. Confirm initial proration, alignment to the selected team's invoice date, failed-payment grace and end-of-period cancellation there. No live purchase is part of this plan.
2. **Ship producer contracts first.** Add per-installation subscription lines, canonical-site trial grants, retirement, feature-access and standing-job
   authorization in UOA with signed exact-scope checks, revocation, replay and
   idempotency tests, plus authoritative team-cycle and initial-charge quote fields.
   Publish any canonical DTO change. Confirm existing live
   consumers remain compatible before switching Nessie.
3. **Wire one consumer gate.** Implement the shared runtime entitlement client,
   server-resolved installation scope, API and worker admission, and typed
   recoverable holds. Link the existing billing surface from Toolbox. Keep new
   paid activation unavailable until the producer contract is deployed.
4. **Verify synthetic flows.** Extend API billing tests for all three exact regional monthly unit
   prices, unsupported/changed region, two units in one team, forged quantity,
   sibling/foreign-team substitution, duplicate checkout, pending return,
   unit-specific cancellation and failed renewal. Add API/runtime/worker tests
   for unavailable UOA, expiry between enqueue and dispatch, revocation, two
   teams sharing an organisation, signed installation ownership, local/BYOK
   admission and resume without duplicate provider/tool effects. Prove every
   installation creates exactly one agent, deletion removes it, crashes retry
   retirement safely, late checkout cannot resurrect it, and regular agents
   cannot select/import/clone/invoke service tools through any API or UI path.
5. **Verify money upstream.** UOA/Ledger tests prove cost × 1.30 once, cache and
   retry usage, unresolved receipts, budget reservations, duplicate webhooks,
   restart, invoice uniqueness, prepaid non-duplication and all three regional tax/rounding rules.
   Add exact proration/anchor regressions for EUR/GBP/USD, partial versus full
   first periods, two installations added on different days, same-day boundary,
   28/29/30/31-day months, leap years, timezone/DST presentation, expired quotes,
   checkout crossing the anchor, SCA/payment delay, duplicate acceptance/webhooks,
   initial payment failure, deletion while pending, cancellation in the partial
   period, resubscribe without overlapping charges, and team-anchor changes.
   Test trial eligibility races, exact 14-day expiry, cancellation/reinstall,
   deletion/recreation, different members, origin aliases/custom domains/domain
   changes, native-site ID substitution, shared-host subdomain separation and
   canonical-site merges without renewed eligibility. Prove inference is billed
   during trial, no recurring fee is charged before expiry, no consent means no
   automatic charge, duplicate trial-end jobs do not double bill, and paid lines
   appear on one team invoice. Test trial end exactly on the anchor, just before
   it, and after it; never invoice the trial interval as paid service.
   Test concurrent first purchases when a team has no cycle: one authoritative
   anchor, no per-agent dates. Verify later invoices show separate resource lines
   with unchanged unit prices and aligned dates; a different team's cycle is
   rejected. Pin expected producer amounts using its actual calendar and currency
   rules, not a Nessie copy of commercial math. Nessie tests validate and render
   these models and reject stale quote/foreign-cycle bindings.
6. **Verify customer flows headlessly.** Extend `test:e2e:billing-recovery` and
   `test:e2e:billing-invoices` with Toolbox entry/return and 390/1280 px visual
   proof across all supported locales; test first setup, two separately paid agents in one team,
   ordinary member, eligible trial, used trial after reinstall, separate trial inference, initial prorated charge versus full renewal, common team date,
   pending payment, failure of one unit, deletion, cancellation and resubscription.
   Add a focused Toolbox journey where existing fixtures cannot own its setup.
   Browser/UI suites stay out of CI.
7. **Release deliberately.** Pass required scoped CI checks; roll out to an
   internal allowlisted team, then a consenting pilot. An explicitly approved
   real transaction must prove UOA activation, the approved regional unit price, correct first prorated charge,
   aligned renewal date, invoice, one metered run and cancellation date before public paid signup. Record this
   separately from fixture proof. Rollback disables new activation and new
   gated work without deleting subscriptions or financial evidence; existing
   customer obligations remain for UOA/support to resolve.

Use the existing `test:billing-statement` Turbo gate for `@nessie/api`, and
`test:run-billing-origin` for runtime/worker where changed. Add a focused
`test:site-agent-entitlement` gate for the new cross-component contract. Export an
exclusive migrated `DATABASE_URL` and required hosted test encryption settings;
run with bounded concurrency on Maxis/Fedora after checking load. Follow
[testing](../standards/testing.md), including component scope and local headless
UI checks. This documentation-only tranche requires no application compilation
or runtime test; those tests are release requirements for the future code.

Open launch decisions are tax-inclusive versus tax-exclusive presentation at the
fixed regional prices, verified UOA tariff configuration, published measured
operational limits, failed-payment grace, the no-existing-team-cycle setup, and
the upstream standing-authorization
and per-installation subscription/trial/retirement contracts. Per-site-agent charging,
one installation owning exactly one agent, deletion of that agent on installation
deletion, the three fixed regional prices, first-charge proration to the selected
team's existing monthly invoice date after a single 14-day team/site trial,
subsequent lines on the same team invoice, and exclusion of service tools from
regular agents are requirements, not open packaging decisions. No part permits
local financial authority.
