# Customer billing stays in UOA

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

Standing Clients arrivals keep `actorType=agent` and no effective user. Their
server-authored `actionContext.billingOrigin` captures the actual channel grant
issuer and, for UOA, that issuer's subject and credential epoch in the exact
selected team. It supplies paid attribution only and lends no human tool
identity. Queue admission rechecks the current issuer, manager and mail monitor;
Ledger's online delegation validates the captured subject/team/epoch at paid
dispatch. New queue admissions capture the immutable run financial origin
transactionally. Historical origins and terminal failed jobs are never rewritten
or assigned invented payers. A fresh arrival or the existing conversation Resume
action can start newly authorized owed work while retaining the earlier failure.

- The billing boundary is one implementation, `@nessie/team-admin/uoa-billing`
  (the actor-signed client, `resolveBillingTeam`, the refusals and the SMS
  billing). The API's billing routes use it, and so does the outreach worker,
  for one thing only: reserving a person's own batch text with
  `personSmsPrepaidAuthority`, on the authority their Send captured and the
  worker re-admits. The actor it signs carries that captured session's `tv`
  epoch, so UOA's online revocation check refuses a person who signed out or
  lost the team since; the worker holds the same `.env` secrets as the API and
  no other. The API's `uoa-billing-client.ts`, `uoa-billing-errors.ts` and
  `uoa-sms-billing.ts` re-export it under their old names.
- Customer tariffs, statements, credits, top-ups, subscriptions, adjustments,
  and Stripe
  lifecycle remain authoritative in UOA. Ledger's raw reporting endpoint is
  UOA-only: Nessie must not hold a metering-reader key, call Ledger's legacy
  billing route, or expose a parallel raw-billing panel. Nessie's product-bound
  Ledger app key is only for its paid inference, DeepWater, Serper, and other
  metered execution calls; UOA independently reads Ledger and supplies the
  customer-facing service/team/user breakdown. The canonical UOA customer
  statement, Checkout, Portal, and
  cancellation preview/confirm use a different, Nessie-only
  `UOA_BILLING_APP_KEY_NESSIE` plus a fresh 45-second RS256 actor assertion
  signed by `UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE`. Both secrets are
  cryptographically validated on the Actions runner, then installed together by
  a dependency-free host script in the main-branch deployment workflow; neither
  may be reused by Ledger or a sibling product. The actor assertion carries the
  signed session's UOA `tv` epoch—not a value recovered from a mutable account
  link—for UOA's online credential-revocation check. Every request resolves the exact
  linked UOA user/org/team, rejects local team drift, and lets UOA
  independently recheck billing-manager membership. The public
  protocol is consumed from the MIT-licensed
  `@unlikeotherai/billing-statement-protocol` 5.9.0 package, vendored
  byte-for-byte from UOA commit
  `a134e2c39c1dd0d2884bf128fddcd29e9c49acdc` and protected by a root SHA-256
  verification gate. Vendored conformance tests retain upstream formatting and
  intentional rest omissions; local lint keeps their remaining correctness checks.
  API validation uses its exported JSON Schemas and the
  admin imports its exported view-model types; local editable copies are
  forbidden. Statement V1/V2 protocols 5.0/6.0, Credits V1 protocol 2.0,
  Cycles V2 protocol 3.0 and Invoice V1 protocol 1.0 retain their documented
  route schema versions. Private tariff
  identifiers, provider costs, markup, tokens, calls, and modality dimensions
  are absent from customer JSON and billing downloads. Nessie renders the
  customer plan, consumed credits, UOA-authored charges, line items and totals
  without rating, aggregation, or cancellation reasoning. The exact Ledger
  `metering-portfolio-v1` `group_by=user` snapshot remains a private pinned input.
  Frozen customer actions remain
  on the version-1 action contract. For actions the API re-fetches the statement,
  accepts only the
  frozen action-id/path pair, verifies its subject, and forwards UOA's
  server-produced body with the original displayed `billing_context`, plus the
  validated customer-selected `fixed_seat_quantity` for fixed per-seat Checkout.
  Display reads negotiate `x-uoa-billing-mode-protocol: 1.0.0`. The opaque context
  travels from the displayed action through the browser's allowed selection to
  its exact UOA mutation. A backend re-fetch validates availability but never
  supplies a replacement context. An old unbound click stays unbound. UOA owns
  live/sandbox routing and its team revision; Nessie exposes no mode selector.
  See the vendored [binding contract](../../packages/billing-statement-protocol/BILLING-MODE.md).
  The public monthly amount
  there is a unit price, never a locally multiplied invoice total. Browser-supplied action bodies and return URLs
  are forbidden. Cancellation relays only UOA's opaque short-lived preview
  token, UOA idempotency key, and selected UOA choice; UOA locks and revalidates
  team-wide direct access before confirming. Nessie stores no tariff, Stripe
  customer, subscription, invoice, Price, credit balance, top-up policy,
  payment consent, recurring add-on, statement, or cancellation state. Every
  active exact-team member may read the same UOA-owned team credit account.
  The display leads with remaining credits, then pending/added/used credits,
  customer charges, recent activity, and automatic top-up status. UOA
  fixes 1,000 credits to US$1 and returns display-ready values; Nessie never
  converts tokens, raw Ledger units, provider cost, or money into credits.
  Billing managers receive named-user/payment detail and frozen top-up,
  automatic-top-up, and recurring-add-on actions. Ordinary members receive a
  privacy-safe read-only projection with their own usage plus anonymous
  other-member and unattributed totals. Their pending-payment amount and
  funding policy are absent; automatic top-up exposes only UOA's payment-method
  status and directs detailed settings to billing managers. Every mutation
  re-fetches the UOA view,
  validates the exact frozen action, and preserves the original click's binding.
  `BILLING_CONTEXT_REQUIRED`, `BILLING_CONTEXT_STALE` (409) and
  `BILLING_CONTEXT_INVALID` (400) preserve the session, refresh the displayed
  billing models and explain that the person must review and click again.
  Money mutations never retry automatically or substitute a newly read token.
  Cancellation confirmation retains its existing opaque persisted intent.
  The focused `test:billing-mode` Turbo gate runs on API and team-admin with
  `DATABASE_URL` exported; its service/HTTP fakes do not claim database coverage.
  The local headless `@nessie/admin test:e2e:billing-mode` journey checks the real
  billing surfaces with synthetic UOA responses and no Stripe payment.
  `BILLING_MODE_PROOF_DIR` selects evidence outside the worktree; `--before`
  captures the base refusal copy at matching desktop/phone viewports.
  The credits projection may also carry UOA-authored attention kinds and a
  manager-request action. A credits read reconciles those kinds into the
  existing recipient alert bell using source event identity; Nessie stores no
  balance, card state, reason text, or other financial projection. An absent
  attention field is not an empty list and cannot clear existing rows. A
  per-recipient generation is reserved before each source read and checked in
  the reconciliation transaction, so a late older response cannot recreate
  resolved alerts. The cursor stores ordering metadata only; the network read
  holds no database lock, and a failed read leaves existing alerts intact. A
  funding request re-reads and relays UOA's exact enabled subject action, then
  delivers a generic alert only to the exact UOA recipient subjects that map to
  linked Nessie accounts with live membership in that same team. Nessie never
  infers billing authority from a local owner/admin role. If no authorized
  recipient maps to an active member, the request result says it was not
  delivered.
  The authenticated shell keeps that same team-, user-, token-version-, and
  locale-scoped credits query fresh every 60 seconds while the browser or native
  app is online and foregrounded; the refresh pauses when the surface is hidden,
  the app backgrounds, or the session is not linked. It stores no second copy of
  the projection and never blocks chat if the read fails. A failed capability
  check is retried on foreground and every 60 seconds until authorization can
  be established; successful capability reads are not polled on that interval.
  Billing-manager purchase choices use accessible radio cards that visibly
  show each offer's display-ready price and credits as one line, its
  description, and its availability reason. Before automatic top-up setup opens
  consent, each UOA-defined option is one visible sentence carrying its
  threshold, refill charge, refill credits and monthly cap, followed by one
  button; the only current-settings figure, "Charged this month", appears once
  automatic top-up is on.
  `/admin/billing` (Credits and billing) is the customer billing surface, and
  a person's own `/settings/usage` (Usage) is the same screen's member
  projection; both contain only these UOA-authored models.
  Both pages wait for the billing capability before rendering dependent panels.
  A failed capability read shows one billing-access error whose Retry rechecks
  that prerequisite. A normal page visit never reports a payment failure;
  payment-return checks run only after checkout or an explicit payment refresh.
  After access recovers, the balance, region and available actions load without
  reloading the page or starting a purchase.
  The headless `@nessie/admin test:e2e:billing-access` journey exercises both
  pages at desktop and phone widths, including a failed retry and recovery.
  `--before` captures the base outage state; `BILLING_ACCESS_PROOF_DIR` selects
  the evidence directory outside the worktree.
  `/admin/billing/cycles` opens from Credits and billing. Its cursor-paginated
  list and detail remain bound to the selected team. Only a verified current
  organisation billing manager may see the separate organisation subscription
  cycle. The API proxies only fixed canonical list/detail/download routes and
  checks the signed product/subject/scope on every request. PDF/CSV usage
  breakdowns download when available; pending
  documents are shown as pending. UOA-authored charges, paid/outstanding,
  credits and seat intervals render verbatim.
  `/admin/billing/invoices` is a distinct doorway from Credits and billing and
  Billing cycles. It lists UOA-authored actual charge invoices by charged month,
  not by legal issue month. A prepaid purchase or automatic recharge appears
  once for each accepted payment; pending legal documents remain visible with
  no fabricated number or tax. Detail shows only actual charge lines, paid
  amounts in the selected month separately from immutable whole-invoice totals,
  and the UOA legal PDF when issued. A credit note is a separate legal record;
  the original invoice remains historical. The API permits only the fixed
  InvoiceV1 list/detail/download paths, validates the strict public schema,
  binds product, subject and selected-team scope, and rechecks billing-manager
  authority after reading PDF bytes before delivering them.
  No customer money is calculated locally or spread across team cycles.
  Technical token/pricing telemetry remains private to the verified instance
  super-admin in Advanced › Telemetry and Advanced › Model pricing; ordinary
  organisation managers cannot read their API routes directly. The customer
  AI models profile editor omits provider price basis, and its org-admin API
  rejects writes and omits legacy stored cost source, unit, rate, currency and
  pricing date. Signed executor descriptors may retain an external coding
  agent's local USD turn cap for execution, but the customer machine review
  does not display it as a Nessie credit budget.
  Customer Usage and limits reads and edits UOA credit budgets through exact
  product-bound GET/PUT/DELETE relays. The API binds the selected UOA
  organisation and team, checks fresh billing-manager authority for shared
  budgets or the immutable run owner's current UOA authority for a finite
  enforced per-run cap, and verifies native project/run scopes before writes.
  It does not convert local tokens or
  estimated dollars into credits. Storage quotas stay separate product-owned
  byte limits; their editor changes only `storageLimitBytes`, preserving any
  private operational budget fields on the same legacy row.
  Customer controls offer only enforced caps, inheritance and uncapped scope
  settings. A budget saves as it changes in its own row — its rule when one is
  chosen, its cap when the field is left — each write carrying the version last
  read, so one changed meanwhile is refused, read again and said on the
  section's status line; a new budget keeps **Add budget**, a deletion its
  confirmation. A storage limit saves when its field is left. Existing
  warning-only policies do not alert or block, and existing fallback policies
  stop paid work at the cap; the row says so and choosing a rule replaces it.
  The held-run recovery list includes only
  runs whose surviving conversation the caller can already read, with that
  conversation's title and link so a retry can be tied to the work.
  A finite project cap first registers the selected team's immutable local
  `Project.createdAt` with UOA under the current billing manager. Paid Ledger
  header issuance registers the captured physical run and original root
  birth/owner tuples under the run's current original UOA subject before
  returning dispatch headers. A refused registration prevents that paid call;
  historical roots without captured proof do not acquire invented cap evidence.
  Every `run.execute` admission takes its execution project from the run's
  thread and channel, using the same channel project the immutable financial
  origin captures. An ambient session project or the agent's home project never
  supplies that scope. Selected-team admission uses the channel's canonical
  owning team: its project's explicit owner or deterministic ordinary anchor,
  and the explicit channel team for project-free Clients. A home's hidden
  placement team grants no selected-team authority. Queue admission preserves the original actor, selected
  team, UOA proof and billing authorizer; it only scopes execution routing to
  the conversation. Paid dispatch still refuses every mismatch against the
  captured physical origin. The existing Restart action admits a fresh linked
  run through this same boundary; it keeps the failed run and its immutable
  origin as evidence, rather than editing the original queue payload.
  The existing one-shot recovery for abandoned preclaim instruction reads uses
  the same original-authority and conversation-scope check before its raw queue
  replay. It keeps the original admitted cap and origin, never re-evaluates the
  agent's current default, and skips a mismatched retained source without
  blocking other recoverable work. Its eligibility remains limited to the
  existing unstarted pending runs; terminal failed runs remain historical.
  Project-free Clients runs carry a null project in that immutable origin;
  their selected team and original UOA owner still bound both the physical run
  and its root. They never acquire an ambient or fabricated project scope.
  Registration is distinct from the fresh UOA delegation Ledger verifies on
  each physical call.
  A current UOA member may choose an exact enforced cap for their own run in
  the ordinary conversation composer or direct executor launch. UOA permits
  that member only to create or tighten the captured owner run's cap; team,
  organisation, project, relaxation and deletion remain manager controls.
  A capped message pending behind an active run drains alone, preserving its
  original owner and cap instead of batching it under a later sender.
  A different member pressing Continue on an existing run does not become its
  billing owner: the continuation keeps the parked run's original actor and
  root budget. When a separately admitted physical run has another verified
  owner, its own selected cap applies to that physical run while the root
  ceiling and original root owner remain unchanged.
  The admitted `run.execute` queue row is
  stored as `budget_held` together with a preparation job in one database
  statement; queue pollers cannot claim it. Admission captures the immutable
  physical and original root run billing origins. The preparation job checks
  the current UOA authorizer and uses a fresh endpoint-bound assertion to
  register the physical scope and, when the owner matches, its original root;
  it installs the exact UOA `enforce`/`per_run` policy against the physical
  run. Another owner's root registration and policy are not rewritten. A
  readback of the same cap is
  required before the run becomes pending. A lost acknowledgement repeats the
  registration/read and releases only after the persisted policy matches.
  Revoked or unavailable authority leaves paid execution held. Members can
  see and reauthorise only their own held runs, and billing managers can
  manage held runs in their selected team, from Usage and limits. Retry
  replaces only the fresh UOA authorizer assertion, not the cap or origin.
  Machine-only tool-group campaigns admit their own real persisted UUID/birth
  and explicit finite CREDIT instruction as a named execution origin, without
  a fabricated Run or queue job. Their same-ID policy preparation, exact root
  inheritance and per-turn campaign attribution follow
  [campaign funding](../testing/tool-group-campaign-funding.md).
  A captured run billing origin is content-free financial evidence. Deleting
  its run or thread content must leave the immutable physical/root birth,
  original owner and cap authority available for reconciliation; the origin
  row itself cannot be deleted or rewritten.
  Uncapped launches, scheduled triggers, and worker starts keep their ordinary
  queue path; finite ancestor caps are still checked by UOA at paid dispatch.
  Legacy `/api/ledger/budget*` token/estimate controls and raw metering APIs are
  verified instance-super-admin routes, including direct API requests.
  Integrated-product APIs do not query or return local usage summaries.
  A consumer deployed before UOA starts serving these protocols fails
  statement reads closed until the producer rollout; it never interprets the
  earlier private shape as a public statement. Focused API checks run with
  `DATABASE_URL` set through
  `pnpm exec turbo run test:billing-statement --filter=@nessie/api --only`.
  A successful direct Nessie SSO exchange confirms `nessie` access through
  UOA's exact `/billing/v1/service-access/confirm` seam before Nessie issues its
  local session; the call is bound to the linked user/org/team and fails login
  closed unless UOA returns `204` with `no-store`. Connector, DeepWater, agent,
  and other indirect execution paths never create this direct-access evidence.

One display estimate is the deliberate, narrow exception to Nessie never
converting provider cost or money into credits. Simple agent setup shows what
a reference amount of credits buys on each model level — "10,000 credits ≈
2,400 replies or 100 longer tasks" — worked out on the server when it is read,
from the US dollar token prices Ledger publishes in the catalogue the model
picker already reads and one credits-per-US-dollar figure the instance
operator sets on Advanced › Default model levels, through the one pure
`estimateModelTierYield` (`@nessie/schemas`). It is rounded down to two
significant figures and labelled as an estimate for typical work at today's
prices. It is never a charge, a limit, a balance, a budget or a statement
line, and nothing stores it: no estimate, price or rate is persisted, and the
price list is held in a process for at most a minute. No price, rate or token
count reaches a customer response — people read only the estimate's two
integers and the reference amount (`EffectiveModelTiers`), and the conversion
is the operator's alone (`/api/inference/model-tiers/installation`,
`User.superAdmin`). An organisation's own model pricing profiles are not
consulted. The typed conversion duplicates one commercial term UOA owns —
1,000 credits to US$1 times the tariff's markup — so a UOA-authored rate
should replace it when UOA offers one. The rule and its routes are in
[model availability](inference-model-availability.md#simple-model-choices).

The Agent Designer carries a Ledger-classified credit refusal as the typed
`CREDITS_EXHAUSTED` reason. Its recovery notice uses the UOA billing capability
to send billing managers to Credits and billing; other members get the sentence
and one "Ask for credits" button (below), never a link to a page they cannot act
on. The Designer's `BUDGET_EXCEEDED` response remains a separate
operational budget state; a generic provider HTTP 402 is never treated as
customer credit exhaustion. New-agent creation keeps its manual Configure
doorway available when the Designer cannot reply.

Chat run failures carry the same typed reason in the existing
`orchestrationNotice` metadata. The assistant message renders the shared recovery
notice, using current UOA capabilities rather than local roles or a balance
comparison. An already accepted chat message is never resubmitted by this notice.

Clients SMS saves UOA's typed `BILLING_SMS_INSUFFICIENT_CREDITS` refusal on the
failed message. The localized reason and recovery action remain visible after
reopening the conversation. Historical `PREPAID_UNAVAILABLE` failures say only
that billing could not be confirmed and offer the support contact; they never
claim a confirmed credit shortage or suggest another purchase as the fix.
The first-message form retains its confirmed shortage with its saved draft.
Billing managers see Add credits. Regular members see the sentence and one
"Ask for credits" button, which relays UOA's current enabled funding-request
action in place (`BillingFundingRequest`): delivered, the button becomes "Your
billing manager has been told."; undelivered or failed, it says so and stays to
ask again. Without the action a member is told who adds credits, and no link
sends them to a credits page they cannot act on. Missing or disabled source
actions cannot create a request. The same request component serves the billing
page. Returning from
billing keeps the saved reply and never sends it automatically.
The reply composer saves its attempt key and text before dispatch, then saves a
definite refusal before enabling another send. With local draft storage available,
an immediate reload retains the words and the same attempt key. Storage failures
retain the existing in-memory-only behavior of `useDraft`.

The local `test:e2e:sms-credit-recovery` journey verifies both billing roles in
all seven languages at desktop and phone widths, including reload, source action
availability, billing return, draft retention and deliberate resend. Its billing
and provider boundaries are synthetic; it never charges a card or sends a text.

All hosted billing actions use the shared external authorization opener inside
their mutation. A shell opening failure therefore stays in the dialog's error
path. Opening Stripe, returning through its URL, or refreshing billing data is
never proof that a payment succeeded. The billing screen refreshes the exact
authorized scope after a checkout return or a native foreground return, with
five bounded checks and an explicit retry after failure. Retry reloads the
capability first; retiring a team stops the old refresh and navigation. Until
UOA supplies a terminal purchase projection, the notice confirms only that
billing data is current, never that credits were added.
For an exact purchase in `open`, `requires_action`, or `failed` state, its
source-validated continuation can reopen the same checkout only after an
explicit click. A `processing` purchase never reopens checkout; continuation
does not create a new purchase or submit an action again.

The recovery notice remembers only a registered internal destination for
30 minutes in the existing API/person/organisation/team storage namespace.
The billing screen offers a normal navigation link back to that work; it never
restarts a chat, tool or agent. No payment data or draft text enters this record.
The scoped return and opaque purchase reference are persisted by the admin's
lower-level billing-return state module; navigation alone validates saved paths
against registered screens, and billing facades consume the opaque reference
without depending on navigation.

The headless `test:e2e:billing-recovery` evaluation uses synthetic UOA responses
and an intercepted hosted page. It verifies capability recovery, bounded reads,
visible purchase/consent terms and phone layouts. This is not evidence of a real
Stripe charge or a physical-device payment journey.
The headless billing-attention evaluation also verifies the alert doorway from
chat, capability recovery, the 60-second refresh, and browser/native lifecycle
pauses. It uses synthetic HTTP boundaries and the browser clock.

Customer copy names credits, payments, cards, and billing managers. Internal
service acronyms stay in diagnostic and integration documentation only. Hosted
action failures share one translated error presenter, including native opening
failure, missing acknowledgement, and an older shell that needs updating.

A verified identity whose direct service access cannot be confirmed receives
`SERVICE_ACCESS_UNAVAILABLE` (503), distinct from invalid credentials. An
authoritative refusal receives `SERVICE_ACCESS_DENIED` (403). Both issue no
session; the shared web/native callback completion explains retry or contacting
the team administrator. The public invitation CTA matches the existing private
beta sign-in badge. Own AI subscriptions cover supported models; metered tools
can still consume credits, so public copy makes no blanket free-usage promise.

The member credits panel uses a single shrinkable grid track and wraps its
heading badge on phones. The headless attention evaluation checks the panel
content width as well as the viewport: a clipped shell must not hide overflow.

Billing and operational usage retain the shared full-width `PageBody` and
section labels. A narrow viewport wraps balance actions and statement amounts;
commercial-line explanations remain visible rather than becoming truncated row
subtitles. The plan uses `Card`. Customer statements retain only the current
public charges and people sections; older provider/token breakdown tabs stay removed.
Purchase return notices use the shared `Notice` tones: success requires the
exact purchase's `succeeded` state, an unresolved check or required intervention
is a warning, and processing remains informational. A refreshed balance alone
still cannot produce a success notice.

The billing recovery browser evaluation also checks credits, purchase and
automatic top-up dialogs, statements and customer credit budgets in
Czech and German at 320, 390, 768 and 1280 CSS pixels. Touch contexts check the
actual control or radio-label target, not just the viewport, and fail on page
content overflow. All payment boundaries remain synthetic.

A voided manual invoice appears as a separate Voided cycle with no current amount due; the originally finalized legal invoice remains in its historical cycle. Its retained subscription, usage, and credit lines are labeled as historical evidence, while the voided cycle shows UOA-authored zero current aggregates.

Billing cycle routes use their own registration module beside invoice and credit-budget routes. Both retain the existing authority, strict input validation and canonical service boundaries.

Cycle and invoice JSON reads negotiate the same selected presentation locale as
credits and statements. Locale is part of the read cache and paginated view scope;
a language change retires the preceding presentation. Financial snapshots and
issued document bytes are not rewritten or translated by Nessie. Both pages reuse
`PageBody`, including its shared gutters and narrow-screen sizing. The billing
client keeps its short-lived endpoint-bound actor signer in a separate service;
authentication, native scope evidence and expiry are unchanged.

## App Store apps sell nothing

The iOS app and the Mac App Store build of Nessie Desktop show no purchase
control. Apple requires its own in-app purchase for anything bought inside an
app (App Store guideline 3.1.1), and UOA sells Nessie's credits, plans and
add-ons, so those apps leave buying to the web. `isAppStoreApp()`
(`admin/src/lib/app-store-app.ts`) is the one check. It reads two structural
facts the shells publish before the admin loads: the iOS app's
`window.__nessieNativeShell.platform` inside the React Native WebView, and the
Mac App Store build's `window.__nessieAppStore`, which only the `app-store`
Cargo feature in `tauri:build:appstore` sets. The web, the Developer ID Mac
app and Android keep every purchase.

Inside an App Store app the billing page keeps the balance, usage, plan,
statements, invoices and cancellation, and drops Buy credits, automatic
top-up, Change plan, the hosted payment portal, add-on subscriptions (only
add-ons the team already has are listed), and Continue payment after a
checkout return. The credit refusal in a conversation tells a billing manager
only that credits ran out; a member keeps Ask for credits, which buys nothing.
A new purchase control is gated on `isAppStoreApp()` in the same change.
`pnpm --filter @nessie/admin test:e2e:app-store-purchases` checks every shell.

## Billing region

Every organisation has one billing region — United Kingdom (GBP), United
States (USD) or Europe (EUR) — chosen once by an owner or admin and never
changed. UOA owns it; Nessie stores nothing and decides nothing about it.
`GET /api/billing/region` relays the `billing_region` block of UOA's
`POST /billing/v1/organisation-billing` read, and `POST /api/billing/region`
relays the once-only choice to `BILLING_ORG_REGION_PATH`, both with the
customer-lifecycle app key and an actor assertion for that exact endpoint, and
both answers validated against the protocol's `billingRegionViewV1JsonSchema`
(`api/src/services/uoa-billing-region.ts`). UOA answers the same region again
with no write, a different one with `BILLING_REGION_IMMUTABLE`, and anyone but
an owner or admin with `BILLING_ORG_MANAGER_REQUIRED`; Nessie relays those codes
(`uoaBillingRefusal`) and says them in its own words.

The choice lives on Admin › Credits and billing as `BillingRegionChoice`,
rendered from UOA's display model: unset and `can_set`, one button per region —
"Bill in pounds (GBP)", "Bill in US dollars (USD)", "Bill in euros (EUR)", the
detected one primary — under "Credits, phone numbers and texts are charged in
this currency." and "This can't be changed later."; one press sets it, with no
Save and no confirmation, because the irreversible choice is the button and the
sentence above it says so. Set, the section is gone and "Billed in EUR" sits
beside the balance; unset without `can_set`, who chooses it. The same component is the doorway wherever an SMS price or
purchase waits for a region (`BILLING_REGION_REQUIRED`). AI usage stays USD in
every region.

The region read waits for the billing capability's scope, and a query that
waits is neither loading nor failed, so the choice reads the pair through
`billingRegionState` (`admin/src/facades/billing/region.ts`): loading until
both have answered, the failure of whichever failed, and nothing at all —
section heading included — for a session with no billing capability or a
capability with no scope. Rendering the body before an answer took
`/admin/billing` down in production.

**Set as the organisation is created.** The create-organisation form
(`CreateTeamDialog`) asks for the region with the same component in its
`creation` context — the three regions, the detected one chosen, and "Prices
and charges will be in <currency>. This can't be changed later." UOA's create
call does not carry it: once UOA has created the organisation and the session
has switched onto it, `useCreateOrganization` sets it through
`POST /api/billing/region` with the bearer the switch produced, so as the new
owner, and only then lands in the team. A refused set rolls nothing back: the
organisation exists, and the person lands on Credits and billing with the
one-shot `billing_region=unset` intent, which puts the region first under an
alert saying it could not be set, until it is chosen.

**What is prefilled** (`detectBillingRegion`,
`admin/src/facades/billing/region-detection.ts`), the first answer winning:

1. UOA's `suggested_region`, when `suggested_from` is `billing_country`: the
   organisation's invoice billing country, whatever region it names, US
   included. Nessie sends `x-uoa-billing-region-protocol: 1.1.0` on the
   organisation-billing read and the region set (`REGION_PROTOCOL_PATHS`,
   `packages/team-admin/src/uoa-billing/client.ts`) to receive it. A `null` (or absent)
   source is UOA's US default with no country behind it, so it falls through. A
   new organisation has no invoice profile, so this never applies at creation.
2. `detectedCountry` on `GET /api/auth/me`: the country of the request address,
   from the pinned, bundled GeoLite2 database (`visitorCountry`,
   `api/src/services/visitor-country.ts`, shared with the homepage region) on
   `request.ip` under the trusted-proxy policy. Production DNS is Cloudflare
   DNS-only, so no `CF-IPCountry` header arrives and none is read. It is read
   afresh on each `/me` read, null for an address that names no country, and
   never stored.
3. The browser: the country of its IANA time zone (a table of the UK's and
   Europe's zones; any other real zone is elsewhere), or, for UTC and `Etc/…`,
   the region of `navigator.language`.

The country maps as UOA's `suggestedBillingRegion` does: GB is the UK; the EU,
the other EEA members (IS, LI, NO) and CH are Europe; anything else, unknown
included, is the US. Country codes are structural facts, so this is no content
judgement. The browser journey is `pnpm --filter @nessie/admin
test:e2e:billing-region-creation` (create with Europe prefilled and set, and a
refused set landing on Credits and billing), beside `test:e2e:billing-region`.

**Credits bought and reloaded in the region currency** (credits protocol
2.3.0, package 5.8.0; reloads arrived in 2.2.0, and each version includes the
ones before it). Credits stay one USD unit, 1,000 per dollar. Nessie
sends `x-uoa-billing-credits-protocol: 2.3.0` on the credits read, a one-time
top-up's checkout, and the setup and update of an automatic reload
(`CREDITS_PROTOCOL_PATHS`, `packages/team-admin/src/uoa-billing/client.ts`), so a UK or
Europe organisation's offers and reload options come in GBP or EUR, each
carrying UOA's live `credit_rate`. UOA reads the header on the credits read
alone; each action picks a frozen option from that read. A GBP or EUR
organisation sees no dollar figure. Buy credits renders the offers from UOA's
own figures (`creditOfferTerms`, `admin/src/facades/billing/credit-offers.ts`):
its price, then about the credits it buys — "€50.00 — about 57,300 credits" —
because those credits are fixed only when the checkout is created; "about" is
UOA's credits to three significant figures (`aboutCredits`). Today's rate is
said once, under the offers, in credits: "Today's rate: €1 ≈ 1,146 credits"
(`creditOfferRate`). UOA's offer rate carries USD per unit and its fixed
credits per USD and nothing in credits, so that figure is their product — the
arithmetic UOA's own `credits_per_unit` is — and the rounding and this product
are the only display changes Nessie makes to UOA's figures; it converts no
money into credits of its own. Automatic top-up renders each reload option as
one sentence (`reloadOptionSentence`): "When credits fall below €10.00, add
€50.00 (about 57,300 credits). At most €200.00 a month." — the threshold is
UOA's `threshold_value`, because UOA compares the balance's value with it.
"Charged this month" appears only once automatic top-up is on. A USD offer or
option reads in exact credits ("US$20.00 — 20,000 credits"; "When credits fall
below 5,000, add US$20.00 (20,000 credits). At most US$100.00 a month.").
A checkout UOA refuses while it can read no rate is
relayed as `BILLING_CREDIT_FX_RATE_UNAVAILABLE` (503) and said as such, once:
every hosted billing action and the automatic top-up's select and disable
render their own refusal, so their hooks keep the app-wide toast out of it. The
browser journey is `test:e2e:billing-region-credits`.

**Credits valued in the region currency** (credits protocol 2.3.0). Charges
stay in credits; these are UOA's display values, and Nessie computes none of
them. For a GBP or EUR region, Credits and billing leads with the balance's
`credit_balance.value.label` ("€42.18 left", or "€1.20 owed") and about its
credits beside it ("(about 48,300 credits)"), and shows each recent entry's
`value` beside its credits, signed by its direction ("+20,000 credits ·
+€17.45"). Neither UOA's credits-to-dollars line nor `region_rate.display`
stands beside a balance in the region currency; today's rate is said in Buy
credits. Each value appears only when UOA sends it, and only for a region
currency other than USD (`regionCurrencyValue`,
`admin/src/facades/billing/credit-offers.ts`): a USD organisation's values are
its credits at 1,000 per dollar, so its balance stays in exact credits with
UOA's credits-to-dollars line. The model-level estimate ("1,000 credits ≈ 240 replies") stays in
credits.
