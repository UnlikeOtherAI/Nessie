# Customer billing stays in UOA

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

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
  `@unlikeotherai/billing-statement-protocol` 1.5.0 package, vendored
  byte-for-byte from UOA commit
  `462f7f1b44e176500f74ad4bb65a11e6de74f6ae` and protected by a root SHA-256
  verification gate. It retains the existing 1.4 credits reconciliation
  capability and optional `billing_status` unchanged. API validation uses its
  exported JSON Schemas and the
  admin imports its exported view-model types; local editable copies are
  forbidden. `/schemas/billing-statement-v2.json` is display-ready: Nessie
  renders its plan, markup, line items, totals, and the complete
  connected-service team/origin/user portfolio from one exact Ledger
  `metering-portfolio-v1` `group_by=user` snapshot without rating, aggregation,
  share calculation, or cancellation reasoning. Frozen customer actions remain
  on the version-1 action contract. For actions the API re-fetches the statement,
  accepts only the
  frozen action-id/path pair, verifies its subject, and forwards UOA's
  server-produced body unchanged. Browser-supplied action bodies and return URLs
  are forbidden. Cancellation relays only UOA's opaque short-lived preview
  token, UOA idempotency key, and selected UOA choice; UOA locks and revalidates
  team-wide direct access before confirming. Nessie stores no tariff, Stripe
  customer, subscription, invoice, Price, credit balance, top-up policy,
  payment consent, recurring add-on, statement, or cancellation state. Every
  active exact-team member may read the same UOA-owned team credit account.
  The display leads with remaining credits, then pending/added/used credits,
  connected-service usage, recent activity, and automatic top-up status. UOA
  fixes 1,000 credits to US$1 and returns display-ready values; Nessie never
  converts tokens, raw Ledger units, provider cost, or money into credits.
  Billing managers receive named-user/payment detail and frozen top-up,
  automatic-top-up, and recurring-add-on actions. Ordinary members receive a
  privacy-safe read-only projection with their own usage plus anonymous
  other-member and unattributed totals. Their pending-payment amount and
  funding policy are absent; automatic top-up exposes only UOA's payment-method
  status and directs detailed settings to billing managers. Every mutation
  re-fetches the UOA view,
  validates the exact frozen action, and relays it unchanged.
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
  show each offer's display-ready price, credits, description, and availability
  reason. Before automatic top-up setup opens consent, each UOA-defined option
  visibly shows its exact threshold, refill charge, refill credits, and monthly
  cap; these option terms remain distinct from the current-settings summary.
  `/admin/billing` (Credits and billing) is the customer billing surface, and
  a person's own `/settings/usage` (Usage) is the same screen's member
  projection; both contain only these UOA-authored models. Nessie's
  owner-only local token, pricing, estimate, projection, connector, file, and
  budget telemetry is isolated on its own pages — Usage and limits
  (`/admin/usage`: usage and budgets), Advanced › Telemetry and Advanced ›
  Model pricing — and must never be rendered beside customer credits or
  statements.
  Integrated-product APIs do not query or return local usage summaries.
  A successful direct Nessie SSO exchange confirms `nessie` access through
  UOA's exact `/billing/v1/service-access/confirm` seam before Nessie issues its
  local session; the call is bound to the linked user/org/team and fails login
  closed unless UOA returns `204` with `no-store`. Connector, DeepWater, agent,
  and other indirect execution paths never create this direct-access evidence.

The Agent Designer carries a Ledger-classified credit refusal as the typed
`CREDITS_EXHAUSTED` reason. Its recovery notice uses the UOA billing capability
to send billing managers to Credits and billing and other members to their own
Usage projection. The Designer's `BUDGET_EXCEEDED` response remains a separate
operational budget state; a generic provider HTTP 402 is never treated as
customer credit exhaustion. New-agent creation keeps its manual Configure
doorway available when the Designer cannot reply.

Chat run failures carry the same typed reason in the existing
`orchestrationNotice` metadata. The assistant message renders the shared recovery
notice, using current UOA capabilities rather than local roles or a balance
comparison. An already accepted chat message is never resubmitted by this notice.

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
subtitles. Usage tabs address named tab panels, including when the shared tab
bar collapses to its compact picker. The plan uses `Card`, and detailed metrics use `KeyValueList`.
Purchase return notices use the shared `Notice` tones: success requires the
exact purchase's `succeeded` state, an unresolved check or required intervention
is a warning, and processing remains informational. A refreshed balance alone
still cannot produce a success notice.

The billing recovery browser evaluation also checks credits, purchase and
automatic top-up dialogs, statements, operational usage and the budget form in
Czech and German at 320, 390, 768 and 1280 CSS pixels. Touch contexts check the
actual control or radio-label target, not just the viewport, and fail on page
content overflow. All payment boundaries remain synthetic.
