# Site Agent Toolbox: regional monthly pricing per site agent plus inference

Status: implementation plan, 17 October 2026. No tariff has been configured,
subscription created, payment taken, or production entitlement enabled by this
document. The regional unit prices and one-installation/one-agent lifecycle are
fixed by the product brief; the billing implementation below is proposed. Existing code was inspected at this branch's base.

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
Unsupported regions cannot purchase until UOA publishes approved terms. Use a
monthly subscription anniversary, not a 30-day timer or an annual commitment.
UOA owns period boundaries, region-change treatment and any proration. Start
service after UOA confirms activation; no free trial or included credits are
proposed.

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

Propose **one UOA subscription per installation, quantity one**, for explicit
cancellation and payment-failure isolation. UOA may consolidate invoice documents,
but each unit retains independent entitlement and cancellation. A future quantity
model is acceptable only with an authoritative allocation to each installation;
a scalar team quantity cannot decide which agent remains enabled after reduction.
Nessie never computes invoice totals or uses installation counts as financial
settlement evidence.

Operational limits cover concurrent runs, request bursts, storage, upload size
and tool timeouts. Reuse existing safeguards, measure new resource consumption,
and publish any additional limits before launch. These safeguards do not create
extra pricing multipliers beyond the explicitly purchased site-agent units.

Tax presentation remains a commercial-owner/UOA launch decision for all three
fixed prices: specify whether applicable tax is included and make the offer and
Checkout agree. Never silently substitute another unit price. UOA supplies tax,
unit quantities and final totals; this plan asserts no legal tax treatment.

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
UOA subject, exact team/project/run and root scope through retries. Personal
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
| First setup | Create one installation and exactly one disabled site agent atomically/idempotently. Show the regional UOA unit price, installation, team, usage and tax terms before Subscribe; a draft incurs no subscription |
| Checkout | Re-read the installation-bound UOA offer; relay its exact frozen action with quantity one. Reject browser prices, arbitrary quantities, foreign resources and return URLs |
| Checkout return | Refresh that exact installation's entitlement; only UOA `active` enables it. Pending remains pending; another active agent or a credit purchase is no activation evidence |
| Existing subscription | Reuse only the same installation's subscription. A second installation requires its own purchase; concurrent retries for one installation cannot create duplicate units or agents |
| Inference funding | Separate credit funding from each unit purchase. Team/project/run caps remain UOA-owned and account for concurrent outstanding holds |
| Renewal | UOA renews each subscribed unit exactly once and produces actual charge documents; Nessie has no monthly collector |
| Failed payment | Follow UOA's entitlement/grace decision for the affected resource. Hold that agent's new work; a paid sibling remains usable unless UOA independently refuses its own entitlement or shared funds |
| Credits exhausted | Shared funding shortage uses `CREDITS_EXHAUSTED` and existing recovery controls; each affected paid attempt is independently refused. Monthly fees do not replenish credits |
| Cancel subscription | Preview and confirm only this installation's unit, with UOA tokens and idempotency. Keep its agent usable until UOA's effective end date; cancel does not itself delete configuration |
| Period ends | Disable that unit's new work, preserving its installation/agent for read, export, deletion or resubscription; other units are untouched |
| Delete installation | Delete its owned agent as part of the durable deletion workflow below; also retire that unit and prevent further renewals. No ordinary-agent conversion or orphaned agent survives |
| Resubscribe | An existing nondeleted installation reuses its agent with fresh UOA authorization. Reinstall after deletion gets a new installation ID and exactly one new agent; no old checkout or entitlement is reused |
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
Retain only the minimum content-free operation/resource tombstone and immutable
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
   offer in UOA's test environment. Confirm renewal timing, failed-payment grace
   and end-of-period cancellation there. No live purchase is part of this plan.
2. **Ship producer contracts first.** Add per-installation subscriptions, retirement, feature-access and standing-job
   authorization in UOA with signed exact-scope checks, revocation, replay and
   idempotency tests. Publish any canonical DTO change. Confirm existing live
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
   Nessie tests only validate and render those authoritative models.
6. **Verify customer flows headlessly.** Extend `test:e2e:billing-recovery` and
   `test:e2e:billing-invoices` with Toolbox entry/return and 390/1280 px visual
   proof across all supported locales; test first setup, two separately paid agents in one team,
   ordinary member, pending payment, failure of one unit, deletion, cancellation and resubscription.
   Add a focused Toolbox journey where existing fixtures cannot own its setup.
   Browser/UI suites stay out of CI.
7. **Release deliberately.** Pass required scoped CI checks; roll out to an
   internal allowlisted team, then a consenting pilot. An explicitly approved
   real transaction must prove UOA activation, the approved regional recurring unit amount, invoice,
   one metered run and cancellation date before public paid signup. Record this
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
operational limits, renewal/grace terms, and the upstream standing-authorization
and per-installation subscription/retirement contracts. Per-site-agent charging,
one installation owning exactly one agent, deletion of that agent on installation
deletion, the three fixed regional prices, and exclusion of service tools from
regular agents are requirements, not open packaging decisions. No part permits
local financial authority.
