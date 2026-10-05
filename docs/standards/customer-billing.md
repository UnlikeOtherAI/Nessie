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
  `@unlikeotherai/billing-statement-protocol` 5.0.0 package, vendored
  byte-for-byte from UOA commit
  `cb732a7168c69b765efd5a2814cd3e8aad6e98e9` and protected by a root SHA-256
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
  server-produced body unchanged except the validated customer-selected
  `fixed_seat_quantity` for fixed per-seat Checkout. The public monthly amount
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
  validates the exact frozen action, and relays it unchanged.
  `/admin/billing` (Credits and billing) is the customer billing surface, and
  a person's own `/settings/usage` (Usage) is the same screen's member
  projection; both contain only these UOA-authored models.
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
  settings. Existing warning-only policies do not alert or block, and existing
  fallback policies stop paid work at the cap; the editor offers an explicit
  replacement with an enforced cap. The held-run recovery list includes only
  runs whose surviving conversation the caller can already read, with that
  conversation's title and link so a retry can be tied to the work.
  A finite project cap first registers the selected team's immutable local
  `Project.createdAt` with UOA under the current billing manager. Paid Ledger
  header issuance registers the captured physical run and original root
  birth/owner tuples under the run's current original UOA subject before
  returning dispatch headers. A refused registration prevents that paid call;
  historical roots without captured proof do not acquire invented cap evidence.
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

A voided manual invoice appears as a separate Voided cycle with no current amount due; the originally finalized legal invoice remains in its historical cycle. Its retained subscription, usage, and credit lines are labeled as historical evidence, while the voided cycle shows UOA-authored zero current aggregates.
