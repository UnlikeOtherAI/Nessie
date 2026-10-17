# Site Agent Toolbox: £29.99 per month plus inference

Status: implementation plan, 17 October 2026. No tariff has been configured,
subscription created, payment taken, or production entitlement enabled by this
document. The £29.99 price is fixed by the product brief; the packaging below is
the proposed implementation. Existing code was inspected at this branch's base.

## Commercial unit and scope

Charge **GBP £29.99 per calendar month of subscription service per selected UOA
team**, plus separately metered inference. Use a monthly subscription anniversary,
not a 30-day timer or an annual commitment. UOA owns period boundaries and any
proration. Start service after UOA confirms activation; no free trial or included
credit allowance is proposed. Represent the recurring amount in UOA as GBP minor
units `2999`, interval `month`, team scope, quantity one.

| Dimension | Proposed launch rule |
| --- | --- |
| Product | Site Agent Toolbox is a paid feature of the existing `nessie` billing product; its UOA offer key is provisionally `site-agent-toolbox` |
| Organisation | Each UOA organisation remains its own tenant; no shared merchant or partner tenant |
| Team | One subscription unlocks exactly one selected UOA team; a second team needs its own subscription |
| People | Existing active team members may use permitted Toolbox features; no per-seat charge from this offer |
| Sites | Multiple verified site installations in that team are included; adding a domain, staging site or installation does not create another subscription |
| Agents | Multiple site agents in that team are included; creating an agent does not multiply the monthly fee |
| Inference | Separate UOA-rated credit consumption; £29.99 includes zero inference credits |
| Other Nessie subscriptions | This offer must not silently replace or reprice them. UOA must make the Toolbox offer independently purchasable without an unintended second mandatory base fee |

Do not advertise an unqualified unlimited hosting promise. Operational limits
cover concurrent runs, request bursts, storage, upload size and tool timeouts;
they are product safeguards, not additional subscription quantities. Reuse the
existing team storage limits, agent run backstops and request throttles. Measure
the new site's resource consumption before setting any additional limit, publish
the resulting limits before launch, and show a retry/limit explanation rather
than an automatic plan upgrade. Do not invent site or agent count limits merely
to create future pricing tiers.

Tax presentation is a launch decision for the commercial owner and UOA: decide
whether the advertised £29.99 includes applicable tax, and make the offer and
Checkout agree. Never silently substitute another recurring price. This plan does
not assert a legal tax treatment. UOA supplies currency, tax and final totals;
Nessie does not convert a USD offer to GBP. Launch GBP first; other billing regions
remain unavailable until UOA provides approved terms with clear price copy.

## Inference decision

Retain the documented UOA default **provider cost × 1.30**, applied exactly once
in UOA, rather than introducing at-cost pass-through. This matches the existing
[billing correctness contract](2026-10-04-token-billing-correctness.md), avoids a
second rating path and preserves the existing commercial contribution toward
metering, payment and service operation. This is a tariff recommendation grounded
in the repository contract, not a verified statement of today's live UOA account
configuration. Confirm the effective tariff before offering paid signup.

Customer wording is “£29.99/month per team, plus inference usage” with the
UOA-authored credit offer and usage terms available before purchase. Do not claim
“at cost”. Provider costs, raw tokens and markup stay out of customer DTOs and
downloads under [customer billing](../standards/customer-billing.md). UOA's fixed
credit denomination is not a GBP conversion rule. Any GBP credit purchase price
and rounding come from UOA, not browser or Nessie arithmetic.

Every actual hosted provider attempt follows Ledger's existing reservation and
receipt path. Failed requests with confirmed usage can consume credits; unknown
usage is unresolved, never zero. Preserve immutable `RunBillingOrigin`, original
UOA subject, exact team/project/run and root scope through retries. Personal
subscriptions, BYOK and local inference follow their existing non-hosted-charge
rules where the product permits those modes; they still require the Toolbox
subscription. No cloud fallback may silently create paid work.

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

The recurring-addons DTO is a customer view, not a demonstrated machine admission
contract. There is no Site Agent Toolbox implementation or offer in the inspected
source. Its product-specific gate and a UOA background entitlement contract must
be implemented. Do not assume that an `EmbedListing.planRef` proposal in the
[embedded-agent plan](2026-10-05-embedded-agents/billing-and-metering.md) already
provides it. Do not edit vendored protocol definitions locally: extend them in
UOA, publish, then import byte-for-byte with the upstream integrity gate.

## Authoritative entitlement boundary

Keep `product=nessie`; introduce one opaque UOA feature reference for Toolbox.
UOA owns the offer-to-feature mapping and effective subscription state. Nessie
stores the site installation's team reference, configuration and operational
pause reason only. It stores no subscription, Price, payment status, entitlement
expiry, balance or durable copy of the UOA entitlement response.

Propose a new UOA-owned versioned API (names below are proposals, not existing
routes): `POST /billing/v1/feature-access/check`. Request fields are `product`,
`organisation_id`, `team_id`, `feature_key` and, for execution, immutable `run_id`
and `operation` (`configure`, `invoke` or `resume`). UOA validates product-bound
credentials and the authenticated actor or job delegation; a body `user_id` alone
is never authority. Return the same product/org/team/feature, a typed decision
(`allowed`, `inactive`, `pending`, `unavailable`), an opaque decision ID and a
bounded validity interval. No tariff, Stripe ID, raw invoice data or payer
profile is needed. Use `Cache-Control: no-store` for customer relays.

UOA must define the authorization and replay contract before the consumer ships:

1. Interactive configuration uses the existing endpoint-bound actor assertion
   pattern and rechecks current membership in the selected team.
2. Site requests resolve an authenticated installation to its immutable team
   server-side. A browser cannot pick another team's entitlement or payer. An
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

Timeout, malformed response or unavailable UOA prevents new gated work with a
retryable operational hold, never a claim that the card failed. A definite
inactive decision pauses new work until entitlement is restored. Already
dispatched work records its result/receipt safely; do not abandon settlement or
erase a queued job to recover. Recheck before its next effect. Reuse durable
queue recovery and idempotency so recovery does not resend a side effect.
Until standing authorization is ready, launch only interactive authenticated
usage; unattended/public site-agent execution is a blocked release capability.

## Customer journey and lifecycle

Home: the team's Toolbox setup/detail surface. Its Subscribe or Manage billing
action opens the existing Credits and billing surface in the same selected team.
Credits and billing is the commercial home; Billing cycles and Invoices remain
its document doorways. A blocked site-agent action has an in-context recovery
notice. Use the navigation framework and preserve the originating screen on
return. Do not create another Stripe settings page or add raw telemetry.

| Situation | Behavior |
| --- | --- |
| First setup | Show the UOA-authored £29.99 monthly offer, team name, usage terms and tax presentation before the single Subscribe action; saving an inactive draft need not require payment |
| Checkout | Re-read UOA, validate its exact enabled frozen offer action and scope, then open its hosted URL using the existing authorization opener; never accept browser price, arbitrary body or return URL |
| Checkout return | Refresh exact-team recurring add-ons; activate only on UOA `active`. Pending stays pending with refresh/retry. Credit-purchase status is not evidence of add-on activation |
| Existing subscription | Reuse the existing active team entitlement; concurrent Subscribe requests must resolve to one subscription in UOA, with producer-side idempotency |
| Inference funding | Separate Add credits/automatic top-up actions from subscription purchase. Finite team/project/run credit caps use UOA budgets, including concurrent outstanding holds |
| Renewal | UOA charges once, owns period progression and any payment retries, and supplies the resulting invoice. Nessie schedules no monthly collection task |
| Failed payment | UOA decides whether its entitlement remains active during any grace period. Nessie follows the authoritative decision, never maps arbitrary Stripe status locally. A manager follows UOA's payment-management action; a member sees a permission-appropriate explanation |
| Credits exhausted | Use typed `CREDITS_EXHAUSTED` and `BillingRecoveryNotice`/`BillingFundingRequest`. Paying the monthly subscription does not replenish credits |
| Cancel | Use UOA preview then opaque-token/idempotency-key confirm for this add-on only. Show UOA's effective date; keep access through the paid period only while UOA allows it |
| Period ends | Stop admitting Toolbox work; preserve setup, conversation history and authorized read/export/delete paths. Do not delete agents, installations or outstanding receipts |
| Resubscribe | Reuse current saved configuration and a fresh UOA offer; no duplicate agent creation or automatic replay of historical failed side effects |
| Documents | Invoices show actual recurring charges and actual credit purchases separately. Prepaid inference consumption is not invoiced again. Only UOA decides legal documents, tax, refunds and credit notes |

Cancellation of Toolbox must not cancel the whole Nessie relationship, another
add-on, funding or unrelated team subscriptions. Any broader consequence must be
explicit in UOA's preview and separately authorized. Ordinary members receive
only the existing privacy-safe team entitlement view and no manager payment data.

## Delivery sequence and acceptance

1. **Confirm terms in UOA.** Inspect the effective tariff, GBP capability, offer
   independence from base subscriptions and tax display. Configure the approved
   offer in UOA's test environment. Confirm renewal timing, failed-payment grace
   and end-of-period cancellation there. No live purchase is part of this plan.
2. **Ship producer contracts first.** Add feature-access and standing-job
   authorization in UOA with signed exact-scope checks, revocation, replay and
   idempotency tests. Publish any canonical DTO change. Confirm existing live
   consumers remain compatible before switching Nessie.
3. **Wire one consumer gate.** Implement the shared runtime entitlement client,
   server-resolved installation scope, API and worker admission, and typed
   recoverable holds. Link the existing billing surface from Toolbox. Keep new
   paid activation unavailable until the producer contract is deployed.
4. **Verify synthetic flows.** Extend API billing tests for exact GBP/month/team
   offer, foreign-team substitution, member/manager privacy, duplicate subscribe,
   pending return, cancellation and failed renewal. Add API/runtime/worker tests
   for unavailable UOA, expiry between enqueue and dispatch, revocation, two
   teams sharing an organisation, signed installation ownership, local/BYOK
   admission and resume without duplicate provider/tool effects.
5. **Verify money upstream.** UOA/Ledger tests prove cost × 1.30 once, cache and
   retry usage, unresolved receipts, budget reservations, duplicate webhooks,
   restart, invoice uniqueness, prepaid non-duplication and GBP tax/rounding.
   Nessie tests only validate and render those authoritative models.
6. **Verify customer flows headlessly.** Extend `test:e2e:billing-recovery` and
   `test:e2e:billing-invoices` with Toolbox entry/return and 390/1280 px visual
   proof across all supported locales; test first setup, existing active team,
   ordinary member, pending payment, failure, cancellation and resubscription.
   Add a focused Toolbox journey where existing fixtures cannot own its setup.
   Browser/UI suites stay out of CI.
7. **Release deliberately.** Pass required scoped CI checks; roll out to an
   internal allowlisted team, then a consenting pilot. An explicitly approved
   real transaction must prove UOA activation, the GBP recurring amount, invoice,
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
fixed £29.99 price, verified UOA tariff configuration, published measured
operational limits, renewal/grace terms, and the upstream standing-authorization
contract. Team scope, included multiple sites/agents and separate inference
charging are the proposed packaging; none permits local financial authority.
