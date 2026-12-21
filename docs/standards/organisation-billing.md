# Organisation billing

`/admin/billing` is the customer billing home. Its menu entry and in-context
credit-shortage recovery lead to the same page. It shows the bill accrued as of
the source timestamp, confirmed spendable credits, top-up, automatic top-up,
subscription actions and history together. Cycles and legal invoices are detail
doorways. Local operational estimates remain in `/admin/usage`.
Existing recurring add-ons remain on this home as an independently loaded UOA
organisation projection. Their checkout and cancellation use the same financial
actor, lifecycle key, strict schema family and original displayed context.
Add-on query caches also include the displayed mode, epoch and revision.
The private add-on read carries that exact displayed organisation/mode/epoch/revision.
After loading it, the API rechecks current UOA manager authority and financial
scope before publishing; the browser also rejects an opposing collection mode.
The retired team `GET /api/v1/billing-platform/billing/credits` and `/api/v1/billing-platform/billing/statement` routes
are absent. Current credits and bills come only from the manager-authorized
organisation overview.
This changes financial scope, member visibility and the old admin/API contract,
so the admin declares release 2.0.0 under the SemVer standard. Native installer
versions remain independent. Existing accepted admin bundles can choose the
offered update; a retired financial GET cannot grant old member access.

## Authority and financial scope

UOA owns the organisation, membership, financial policy, wallets, subscriptions,
rating and payment lifecycle. Only an active organisation owner/admin may view
and manage organisation billing. A team-only owner/admin may read UOA's distinct
usage projection for the selected team they administer. It contains no shared
organisation wallet, bill, payment controls, subscriptions or organisation invoices.
Administering another team does not grant access to the selected team's usage.
Ordinary members receive no financial projection. Local Nessie roles and stored
membership rows never grant billing authority or select notification recipients.

The selected team admits the actor; it does not filter organisation money. A
non-null financial team requires exact current team admission. An organisation
owner/admin may use explicit `team_id: null` in the financial body and signed
actor, with `financial_scope: 'organisation'`. This financial-only realm has an
exact endpoint allowlist. General content, entitlement, runtime attribution and
token contracts retain their selected-team boundary. Financial null never
fabricates a team, membership, or access to another team's product content.

The original assurance credential keeps its original custody team. Nessie
resolves that custody before signing the financial actor; UOA independently
resolves the assurance reference to its stored custody and applies its normal
live chain, family, policy and revocation checks. A nullable financial subject
does not change credential custody.

Organisation owners/admins may select and access any active team in their own
organisation. UOA supplies that current authority; Nessie does not manufacture
team membership. Selection still bounds the current product workspace. If the
last team is deleted, the recovery surface offers Create team before publishing
a content-capable session. A separate billing-only sign-in is not required by
this product rule. Nullable financial endpoints remain isolated from general
content/session contracts.

UOA owns one LIVE/Sandbox setting and immutable revision history per organisation;
future teams inherit it. Nessie displays the effective mode. It does not infer a
mode from a team, a Stripe ID, an environment variable or a returned URL. UOA
Admin is the mode-control surface. LIVE and TEST funds, consents and history stay
separate. Existing team funds and subscriptions remain captured historical
sources; the overview must disclose reconciliation rather than silently pool,
adopt, copy or discard them.

For the November 2026 cutover, the owner explicitly chose on 8 November to
retain legacy TEST team wallet records and balances as history and start the
organisation wallets fresh at zero. Those retained TEST credits do not become
spendable organisation credits. This decision authorizes no transfer, deletion,
or reuse of legacy consent. The inspected LIVE team wallets had zero balances;
any changed exposure requires a new assessment before activation.

## Public contract

The vendored MIT package is `@unlikeotherai/billing-statement-protocol` 6.4.0,
organisation protocol 1.3.0, at upstream immutable commit
`7b18ebe709db2bc64a39491532c22e51c554f2af`. Its SHA-256 manifest and
`scripts/verify-billing-protocol-vendor.mjs` protect every upstream file.
The [public guide](../../packages/billing-statement-protocol/ORGANISATION-BILLING.md)
defines the strict schemas, types and independent section states.

The viewer capability opts into `X-UOA-Billing-Authority-Protocol: 1.0.0` on
the existing capability endpoint. Its strict schema 2 distinguishes
`organisation_manager`, `team_reader` and `none`; no schema 1 fallback can
grant reader access. Existing organisation-only financial gates continue to
consume the unchanged strict schema 1, whose team-only financial permissions
are false. Only the organisation-manager branch carries a financial scope.

Team readers use the same `/admin/billing` doorway, which renders Team usage
instead of financial controls. `GET /api/v1/billing-platform/billing/team-overview` relays UOA's
canonical `/billing/v1/team/overview` through the non-null selected-team
lifecycle actor and its original custody. The server verifies every subject,
team, product and requested month and rechecks authority before publication.
The browser cache includes the exact organisation, team, user, epoch and locale.
Revocation removes cached reader content when the capability refreshes.

Team usage shows canonical recorded activity, separately proven usage sources,
and retained TEAM credit history. It never sums sources or computes a team bill,
reveals shared organisation money, displays opaque source IDs, or offers money
mutations. Pending sections contain no numeric data; only unavailable reads
offer Retry. Existing product budget safeguards, native scope registration and
ordinary run owners' tightening of their own limits are separate capabilities;
the team-usage page exposes none of those controls.

The lightweight `/billing/v1/organisation/capabilities` POST checks current
authority without Stripe, Ledger or wallet work. The overview POST uses the same
exact product, organisation, actor and nullable team. These reads and every
financial action use the same registered Nessie customer-lifecycle app key,
`UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE`, and an exact endpoint-bound 45-second
RS256 actor assertion. Legacy team execution paths retain their existing keys.

The overview sections are accrued bill, credits, funding, subscription, history
and optional attention. Each is confirmed, pending reconciliation or unavailable. An unconfirmed
section carries a source message/code and no data. Missing bill data is never
rendered as zero. Confirmed credits and permitted funding remain usable when
metering or the monthly bill is held. Nessie never derives a bill from a plan
unit price, sums team balances, calculates tax or rates Ledger usage. Each
currency-separated total and coverage message comes from UOA.

Financial request/response validation uses the complete
`billingOrganisationFinancialV1Schemas` family on the server, including region,
purchase status, cancellation and history. Region reads and immutable choices
use `/billing/v1/organisation/region`. Old 5.9 team schemas remain unchanged.
Choosing a region refreshes the overview and recurring add-on offers immediately;
the page does not wait for a later focus or periodic refresh to unblock funding.
The browser imports types and renders server-validated responses; it never
compiles JSON schemas with runtime code generation. Hosted CSP remains intact.

## Actions and history

Availability refresh checks the current canonical funding/subscription section.
It never replaces the displayed opaque `billing_context`, or its original
absence. Context refusal preserves the session, refreshes the display and
requires a deliberate new click. No money action retries automatically.
An open top-up or automatic top-up dialog keeps its original displayed offers,
terms and binding through background refreshes. A context refusal disables its
money buttons; Review updated options closes it before a fresh choice is opened.
Existing automatic top-up updates use the source update action rather than
starting a second setup. The source capability gates the entry point and every
dialog action. An unavailable quote must not erase a separately authorized
disable action. Reconciliation holds show their source explanation; Retry is
offered for unavailable sections, not as a promise to clear a financial hold.
An explicitly reported Stripe mode must match the overview even when new
collection is disabled; saved funding controls still belong to that mode.
Cancellation confirmation preserves the opaque persisted intent and exact
subject. A checkout return or newly loaded balance never proves payment;
Nessie verifies the exact opaque purchase reference with UOA.

History bodies explicitly name `financial_scope: 'organisation'`. UOA supplies
organisation-wide cycles and invoices across products/teams under fresh manager
authority. Captured source scope remains document provenance. The optional
`billing_mode` selects read-only LIVE or Sandbox history and survives pagination,
detail and download. It cannot change new-work mode. Overview-provided retained
sources have separate doorways; their money is never added to the active mode.
Pagination distinguishes products and immutable monthly revisions.

An invoice-list `409 BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED` means UOA
has not finished proving the original add-on invoice sources. It is a pending
history state, never an empty list, authentication failure or stale money action.
An explicit Refresh history repeats only the read. Previously confirmed rows,
exact invoice details and PDF downloads keep their independent access checks.
Returning from an invoice detail refreshes the list independently, preserving
confirmed rows if that refresh is held or unavailable.

## Member recovery

An exact selected-team member may POST `/billing/v1/credits/funding-request`
without reading financial data. UOA checks current member admission, refuses
current financial managers, and names current organisation owners/admins as
recipients. The null financial actor cannot use this nonfinancial endpoint.
There is no wallet lookup, financial GET, mode-context negotiation or browser
recipient selection before this request.
The same Ask control is available on the billing refusal screen reached by an
old member deep link. App Store manager recovery offers a support email without
linking to an external purchase flow.

Nessie maps only UOA-named subjects to stable product references. Its generic
alert stores the opaque organisation request ID and origin team as provenance,
with no balance, card or profile data. The organisation request ID deduplicates
delivery across teams. Funding-request alerts require a fresh UOA manager verdict
at read time and are visible across the organisation; their origin team is not
an access filter. An authority outage hides those alerts while the rest of the
bell remains usable. Missing product references produce an honest undelivered
result and a retryable Ask control.

While the shell or shortage recovery is active, the lightweight capability
decision refreshes every minute, including successful member decisions. It
pauses in the background. A promotion can expose the manager doorway and a
demotion removes cached financial controls without navigation or refocusing.

The shell, overview and embedded funding recovery read the organisation overview,
not the legacy team credits projection. UOA alone supplies attention facts;
Nessie does not infer warnings from balances or thresholds. Confirmed attention
`data: []` reconciles notices only for the exact organisation/mode/epoch/revision.
Omitted, unavailable or pending sections retain the last confirmed notices.
Publication is ordered across instances and actor teams by a per-recipient,
organisation database generation. It never moves notice read state between mode
revisions. Fresh lightweight manager authority and exact financial scope also
gate notice reads; retained team notices are never relabelled as current org money.
The overview resolves the actor and organisation once per request. It checks
current UOA manager authority before reserving a local notification generation.
The capability and overview each retain their own endpoint-bound assertion.
The bell checks manager authority whenever the recipient has a billing notice
that matches the requested read state. The same set of alert kinds bounds
the final query. Purchase confirmation remains distinct from projection
refresh: an HTTP 200 overview with an unavailable credit section cannot establish
that the confirmed balance refreshed successfully.

## Verification

Serve this compatible 6.4 consumer before UOA's organisation-cutover migration
and traffic change. During the overlap, an unavailable or unsupported authority
response leaves billing unavailable without clearing authentication or falling
back to TEAM finances. After consumer delivery, release the verified UOA revision
only with fresh read-only deletion, captured-work and LIVE-exposure checks.
The approved TEST-history disposition does not bypass retained-source mode-edit
guards or the inclusive installation-month hold. UOA's runbook owns the migration
and original-source recovery sequence.

The [review findings](../testing/organisation-billing-review.md) distinguish
consumer fixes, corrected audit inferences and remaining integration blockers.

Run the focused API `test:billing-organisation` task through Turbo with
`DATABASE_URL` exported. Service/HTTP fakes do not prove PostgreSQL or payment
behaviour. The headless `@nessie/admin test:e2e:billing-organisation`,
`test:e2e:billing-cycles` and `test:e2e:billing-invoices` journeys load the actual
router under the hosted CSP with synthetic HTTP boundaries at desktop/phone
widths. Browser journeys run locally, never in CI. Capture changed states outside
worktrees and pair actual base/final screenshots in the PR. Real UOA integration,
Stripe consent and production activation require their own recorded evidence;
synthetic hosted redirects are not evidence of a real payment.
