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
  `1d3663188417fb1a370861ca4959eb1ca90d0759` and protected by a root SHA-256
  verification gate. API validation uses its exported JSON Schemas and the
  admin imports its exported view-model types; local editable copies are
  forbidden. Statement V1/V2 protocols 5.0/6.0, Credits V1 protocol 2.0,
  and Cycles V2 protocol 3.0 retain route schema versions 1/2. Private tariff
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
  `/admin/billing` (Credits and billing) is the customer billing surface, and
  a person's own `/settings/usage` (Usage) is the same screen's member
  projection; both contain only these UOA-authored models.
  `/admin/billing/cycles` opens from Credits and billing. Its cursor-paginated
  list and detail remain bound to the selected team. Only a verified current
  organisation billing manager may see the separate organisation subscription
  cycle. The API proxies only fixed canonical list/detail/download routes and
  checks the signed product/subject/scope on every request. Legal invoice PDFs
  and PDF/CSV usage breakdowns download separately when available; pending
  documents are shown as pending. UOA-authored charges, paid/outstanding,
  credits and seat intervals render verbatim.
  No customer money is calculated locally or spread across team cycles.
  Technical token/pricing telemetry remains private to the verified instance
  super-admin in Advanced › Telemetry and Advanced › Model pricing; ordinary
  organisation managers cannot read their API routes directly. The customer
  Usage and limits reads and edits UOA credit budgets through exact
  product-bound GET/PUT/DELETE relays. The API binds the selected UOA
  organisation and team, checks fresh billing-manager authority, and verifies
  native project/run scopes before writes. It does not convert local tokens or
  estimated dollars into credits. Storage quotas stay separate product-owned
  byte limits; their editor changes only `storageLimitBytes`, preserving any
  private operational budget fields on the same legacy row.
  A finite project cap first registers the selected team's immutable local
  `Project.createdAt` with UOA under the current billing manager. Paid Ledger
  header issuance registers the captured physical run and original root
  birth/owner tuples under the run's current original UOA subject before
  returning dispatch headers. A refused registration prevents that paid call;
  historical roots without captured proof do not acquire invented cap evidence.
  Registration is distinct from the fresh UOA delegation Ledger verifies on
  each physical call.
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
