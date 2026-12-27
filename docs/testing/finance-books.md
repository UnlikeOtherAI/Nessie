# Xero books ownership configuration

Open `/e2e/finance-books/index.html?mode=staleLink`. The account in the link
is missing. Check that the picker has no selection and offers **Open Xero
accounts**. Choose the remaining connection. Only now should the page read
its books, with both the old connection and request removed from the URL.
Repeat with `?mode=teamRefused` and `?mode=teamMissing`. Both must offer
**Check again** before any books read. Retry once and check for **Synthetic
studio books**. None of these steps should prepare or save a declaration.
On iOS and Android, open an ownership link for a missing connection with
another account available. Check that you have to choose that account and
that the original request does not follow the choice.

In the local web fixture at `/e2e/finance-books/index.html?mode=retireRefused`,
choose **Retire declaration** and confirm. The mock refuses the request.
Choose **Check again**. The saved declaration should reappear with no open
dialog and no second retirement request. A background read that replaces the
declaration must also close an open confirmation, even if the books and team
names stay the same. The component suite exercises this by replacing the
generation while the dialog is open.

This is configuration for the separate optional W07c Xero connector track.
Xero is a functional reference for native Nessie Finance; this declaration is
not a prerequisite for native drafts, invoices, settlements or forecasts. It
does not supply or complete the W07a native reader. All 117 central evaluations remain unchecked.
The original worker evidence below is a source handoff. Integrated execution is
recorded separately in [the evidence record](clients-finance-evidence.md). At
20b593abb5 on Maxis, forward deployment and all 55 API/database, two schema and
one Xero identity cases passed with no skips. Fresh installation applied all 750 migrations at 608640bd52 on Maxis. The local
headless books/policy journey completed 34 entries at a6d1cff424 on desktop and
phone, with no failures. Visual review and integrated acceptance remain pending.

The optional Xero reader’s other four prerequisites remain unavailable:
current Finance invoice-read admission, reviewed provider-contact/client
mappings, canonical economic obligations/aliases, and versioned component
observations. getFinanceRecordsReadCapability() remains unavailable; it reports books ownership
as not evaluated and names the four missing reader contracts. A saved
declaration does not activate amounts, schedules, forecasts, issuing, delivery
or payments. See [the read boundary](finance-records.md).

## Home and doorway

Apps → Xero → Overview owns Books ownership. Its Review ownership action checks
the selected connection and actual provider books before showing the declaration.
The existing Apps detail owns the single ScreenHeader, route-backed tabs and
registry Back action. No additional page, navigation stack or Finance demo
entry is created. Open Xero accounts selects the actual Accounts tab through
AppDetailPage's existing route-backed tab callback; returning to About then offers Check again. An app with
no connections offers its existing Connect tab instead. Access rules opens the
existing /admin/advanced/access-rules surface for actual Nessie View/Admin denials.
Missing/private connections, absent/rejected personal credentials, inactive or
unselected accounts and Xero permission refusals offer Accounts, never Nessie
policy repair. Unknown failures offer Check again without inventing a remedy.
Native Finance does not require a Xero connection; this statement remains visible
in the optional setup, including its refusal and empty states.

Selected work-team members can open books setup. A platform flag, organisation owner role,
connection creator, display name or arbitrary JSON grants no Finance access.
The server consumes original-human authority and current canonical roles
and membership using finance-authority.ts. The existing policy
evaluator checks the distinct finance_books resource: View for reads; both View
and Admin for prepare/configure/retire. No seeded grant or admin bypass is added.
Access rules offers only View/Admin for this resource and creates rules in the
selected team using its existing writer.

Apps scope visibility and personal credential custody are additional checks.
firstPartyConnectionForHuman() reuses resolveMcpUserAccess(),
canAccessInstanceScope(), storeCatalogWhere(), readFirstPartyTenant() and
resolveCredentialRef(). A private or foreign connection is not found; a shared
OAuth connection needs this caller’s own user override. Books administration
does not grant Apps access or permission to use another person’s sign-in.

The UI presents the permitted selected Team, Xero books and Connection as labelled
values. Connection includes its current server label and Apps scope label. The
shared Identifiers disclosure retains complete team, provider-books and connection
IDs on both the page and second confirmation. Same-name accessible teams open the
disclosure initially. Same-name connections also include their complete IDs in the
selector and open the disclosure initially; changing the exact
selection discards the prior review and unchecked consent state.
The concrete declaration checkbox starts unchecked and is never checked by
rendering, a root agent or a worker. A second shared confirmation names the same
facts and the one-team-only restriction; its final action is Confirm ownership.
Only a live person may make a live declaration. Fixture declarations are synthetic evidence, not statements on a live person’s behalf.

Private source labels and controls use data-nessie-private, including dialog
bodies rendered through portals. The view has a maximum 30-second display lease,
rechecks while visible, and discards controls when hidden, refocused, or when
team/principal/session identity changes. Its query is ephemeral and outside
persisted read projections.

## Paired program requests

`nessie_finance_books_get` reads the selected team's shared Xero connection
version and ownership generation. The caller supplies the connection ID shown
to the person in Xero Overview. The paired read requires Finance read and Books
View. The response is saved mapping metadata, without a provider tenant name,
identifier, credential reference or provider request.

`nessie_finance_books_propose` requires Finance read and write and the named
person's current Books View and Admin. It stores an exact declare or retire
request keyed by connection version and generation, and opens Apps → Xero →
Overview for that connection. The person uses the same ownership review and
current provider evidence as the ordinary flow, then confirms or declines.
The provider preparation is person-specific and expires. Mapping, authority or
provider changes can refuse confirmation. OAuth and account sharing remain in
the Apps setup flow.

The canonical ownership transaction commits the decision and correlated receipt
with the change. `nessie_finance_proposal_get` recovers that receipt for the
original program. Retrying a request with its original key returns the same
proposal. The signed protocol test uses a synthetic Xero transport through the
canonical sender and resolver. It makes no requests to a live Xero account.

## Authoritative source and its limits

The provider’s actual nativeBooksId is the Xero tenantId, not a connection
scope, mutable stored name or arbitrary submitted books ID. The server loads
the connection’s selected FirstPartyTenant and resolves its current credential
through the existing encrypted Apps store. listXeroConnections() uses the
existing createXeroSession()/sendXeroRequest()/pinnedFetch chain, with only
GET https://api.xero.com/connections. No second HTTP client, token store,
invoice reader or token-refresh path is introduced.

The selected tenant must occur exactly once as an ORGANISATION in that
credential’s current provider response. Its connection id, createdDateUtc and
updatedDateUtc must be present and structurally valid. Their identity hash is
pinned separately from the tenant and local connection generation. Missing
identity is source_unproven; a different tenant is books_not_authorized.
401, 403, throttling/unavailability, absent custody, incompatible provider and
inactive connection have separate safe errors. Errors contain no raw provider
body, token, credential reference, profile or foreign owner identity.

Official Xero sources checked on 8 November 2026:
[Xero tenants](https://developer.xero.com/documentation/guides/oauth2/tenants/)
defines tenantId, connection id and the created/updated reauthorization dates;
[managing connections](https://developer.xero.com/documentation/best-practices/managing-connections/connections/)
documents the same connection metadata and reconnect behavior.
This proves endpoint vocabulary only. It does not prove a live account’s
permissions or books ownership. /connections membership, a connection probe
and requested OAuth scopes are never treated as accounting.invoices admission.

The canonical Xero connection parser now retains optional identity metadata
without changing the existing callers’ tenant selection contract. Legacy or
malformed responses can still supply those callers’ previous tenant summaries,
but cannot prepare a Finance declaration without the additional identity proof.

There is no distributed transaction with Xero or continuous observation of its
account. A provider-only disconnect/reconnect that happens entirely between
reads can be detected only if its returned connection identity or reauthorization
metadata changes. The official contract is the source for that comparison;
live-account behavior remains unverified. If Xero reuses every returned identity
field for an unobserved incarnation, Nessie cannot detect it from this endpoint.
Manual replacement of secret contents at the same opaque ref is also not a
supported authenticated Apps mutation. This code does not claim to authenticate
arbitrary database-owner SQL or survive a database restore that rewinds history.

## Persistence and concurrency

The new forward migration is
20261108040000_finance_books_binding. The subsequent forward correction
20261108040001_finance_books_catalogue_lock_order preserves that committed
migration and removes the catalogue/instance inverse wait. Both must be applied.
The schema adds:

- McpServerInstance.financeBooksVersion: a durable UUID generation, independent
  of ordinary updatedAt, health, token expiry and secret encryption revisions.
- FinanceBooksPreparation: a short-lived original-person/team/source observation,
  exact connection/version/tenant, provider identity hash, credential-reference
  hash, expected generation and expiry. It is not a grant or declaration.
- FinanceBooksBinding: one immutable generation per explicit accepted declaration,
  its preparation, action key, actor ID/UOA subject reference, observed pins and
  declaration contract version. Only retirement metadata may subsequently change.

Only product-owned reference/declaration metadata is stored. No UOA profile,
email, avatar, memberships, organisation hierarchy or provider financial record
is copied. Organisation/team references have NO ACTION deletion, preparation
and generation evidence cannot be deleted, and source connection IDs deliberately
have no cascading foreign key. Connection deletion retires rather than erases
the evidence. Retention/erasure policy must be resolved separately before any
later history purge; this migration provides no purge operation.

A partial unique index on (provider, native_books_id) WHERE retired_at IS NULL
enforces installation-wide ownership, including across local organisations.
A second partial unique index permits one active owner per exact connection.
These raw SQL partial indexes are intentionally not expressible in Prisma.
Generation IDs, preparation IDs and per-person/team action keys are unique.
A retired generation cannot be reopened, including after A → B → A.

The lock order for supported books claims is instance row FOR UPDATE → global
provider/books advisory lock → consume original custody/current policy → binding
mutation → consume again before commit. Every network preparation and provider
observation happens outside these locks. The global wait precedes consumption:
holding custody SHARE while waiting would prevent a completed revocation.
Read/prepare/retire take the instance row, then consume. All protected success
and retained-error delivery rechecks the same original and current Apps custody.
Authority expiry never silently prepares a replacement inside a transaction.

Canonical OAuth callback also takes instance before its credential override.
Database triggers rotate the local connection version and retire active
declarations on namespace/tenant, catalogue transport/auth identity, scope,
credential placement, reset, pause or deletion. The override trigger uses
instance FOR UPDATE NOWAIT so a row-first override writer refuses rather than
forming an inverse instance/override deadlock. The supported callback already
owns that row. Canonical probe completion also updates catalogue purpose metadata
after owning the instance. A catalogue source mutation therefore takes all affected
instance rows in ID order with NOWAIT before fencing, refusing a busy connection
instead of waiting in that inverse order. Callers retry a refused transient write through their supported
operation; no stuck item is deleted.

Credential placement on a shared connection conservatively fences the whole
connection, even if a different principal reconnects it. This trades a new human
review for uncertainty about a shared connection’s custody; there is no silent
transfer. Encrypted token refresh preserves the opaque reference and does not
touch this generation. Changes to a stored tenant name alone do not rotate it.
A changed provider authorization identity observed by a permitted reader retires
its team’s binding durably. Configure commits that observation fence separately
so a later stale-preparation/CAS refusal cannot roll retirement back.

Configure must echo its server preparation, expected generation and literal
exclusiveSalesOwnership: true; it cannot submit a provider, team, actor or books
override. After waits it rechecks exact current pins, preparation expiry, active
global ownership and CAS. A repeated accepted key with the same preparation and
expected generation returns the original generation. Retrying a retired accepted
key returns that retired result, never a new declaration. A different input/key
cannot duplicate an already accepted preparation. Retire names one generation,
is idempotent, preserves history and cannot retire a replacement by accident.
A transfer requires the prior declaration to be retired and a new human review.

## Supported interfaces and integration handoff

createFinanceBooksService({ prisma, secretResolver, xeroHttp? }) exports:

- read(actor, connectionId): current configuration metadata and own-team
  declaration/retirement, canAdmin, and financialReadEnabled: false.
- resolve(actor, connectionId, generationId): the same current checks, refusing
  missing/retired/replaced generations instead of rebasing a cold reference.
- prepare(actor, connectionId): a two-minute server observation plus setup.
- configure(actor, connectionId, strictInput): accepted generation and replay flag.
- retire(actor, connectionId, strictInput): durable retirement and replay flag.

GET /api/finance/books/connections/:connectionId reads setup; GET beneath
/generations/:generationId resolves an exact configuration generation.
POST /prepare accepts only an empty body; PUT on the connection accepts the
strict declaration; POST /retire accepts the strict generation. Mutations use
the existing JSON/origin-CSRF guard. All responses are private, no-store.
The service parses mutation inputs too. No route accepts a team query override.
The exported schemas use explicit root exports; no package/Turbo files changed.

These interfaces return configuration metadata, not a reusable financial
capability. A later reader must separately implement current invoice admission,
exact generation dispatch, CRM contact mapping, economic identity and component
coverage, and must use the existing canonical transport. Do not enable the
constant read boundary merely because a configuration exists.

Root owns migration/client generation, shared build-input registration if
needed for this new browser-only schema export, package/Turbo/focused-gate
registration, integration, heavy verification and screenshots. No central
evaluation/progress, draft/client/schedule/forecast service, authored mock,
old migration, source-disclosure or agent grant file was changed.

## Authored verification, not executed acceptance

API files finance-books-db.test.ts and finance-books-races-db.test.ts use a
dedicated migrated database whose name includes clients_finance. They exercise
the original app-owned human factory, actual encrypted secret store/resolver,
and transport double below the canonical pinned sender. They retain synthetic
evidence instead of deleting protected rows during cleanup.

Coverage includes two-org global claims with independent PostgreSQL clients
and asserted pg_blocking_pids wait edges; selected-team/private/foreign Apps
access; View/Admin/custody separation; serialized/mutated/later original
carriers; held instance/global revocation, expiry and policy withdrawal;
CAS/replay without duplicate declarations; refresh versus tenant A → B → A,
reconnect/reset/delete fences; immutable evidence/NOWAIT order; protected
provider errors; strict route origin/query/body guards; and unchanged
receivables unavailability. Raw SQL corruption cases test integrity constraints,
not an alternate authenticated writer.

packages/schemas/src/__tests__/finance-books.test.ts covers strict declarations and
refusal of financial data/admission fields. The Xero package’s
finance-books-identity.test.ts covers actual canonical response metadata.
admin/test/finance-books-ui.test.tsx is a local component suite, excluded from
ordinary unit-only CI. The local dev-only fixture at
admin/e2e/finance-books/index.html renders the actual AppDetailPage with the
existing navigation fixture frame and synthetic transport.

The headless admin/e2e/finance-books/run.mjs runner uses the shared source-checked
Vite lifecycle: it adopts this worktree’s existing dev server or starts and stops
its own. It refuses a foreign server and never installs dependencies or builds.
Set NAV_E2E_ADMIN_PORT (and, if needed, NAV_E2E_API_PORT) for a reserved nondefault
worktree port. FINANCE_BOOKS_FIXTURE_URL can override the local fixture URL, but
must use that same server. Set FINANCE_BOOKS_SHOTS_DIR to a durable absolute
directory outside the repository. The
runner covers desktop 1280 px and phone 390 px, explicit unchecked/confirm/save,
retirement, contextual Access rules recovery, existing Back and team retirement.
The Access rules Create rule dialog also visibly changes for the new Finance books
resource/actions/team guidance; root must capture that new state on desktop and
phone. The fixture’s policy destination tests the doorway only, not live rule
management. Capture the actual base Xero detail for matching Before evidence; no books
section exists at the base. Do not claim an unchanged surrounding page as an
additional changed surface.

No install, package/Turbo suite, database/migration execution, server, browser,
native build, Maxis job or live-provider call ran in this tranche. Bounded
syntax/exact-config lint and direct source probes are reported separately in
the implementation handoff; they do not establish semantic typecheck, migration,
database, provider or rendered-flow acceptance. The frozen Maxis source/compiler
was not touched. ChatterBox tools were unavailable; no identity was fabricated.

Bounded source checks passed on Minis (Windows, Node v24.17.0), against this
worktree’s uncommitted implementation based on f16168c1f4d600ab33f9c3c0debbbc89214a1c8e:
TypeScript 5.9.3 parsed all 30 changed/new TS/TSX/MJS files; ESLint used the exact
worktree config with existing read-only shared tools and no cache writes; all
seven locale JSON files have the same 39 books keys and interpolation names;
code-file line limits and git diff --check passed. In-memory probes of actual
source accepted an explicit declaration/configuration, rejected an unchecked
declaration/forged books/ledger/read-admission fields, and observed the unchanged
receivables boundary returning unavailable with null records. These were direct
source probes, not executions of the authored test files.

## Integrated source and approved migration exception

The coordinator integrated worker f86833e64290da9294453d79266836534cebb4fc and e644f3eeb2aabed7bc0e6813d4a85cc22a026003 as 69844ca72c and e16a5fdb34. The user approved only the AS $ → AS $$ opener correction in the still-unapplied first migration. Corrective worker-branch commit 7bc7fa97497f242e9accd1fcca86d269dc93c37e is integrated as 5a98066534. No database deployment or books acceptance is established by that integration. Both forward migrations remain required.

Source review replaced the separate response-completion freshness window with useFinancePageRead, the same private request-start lifecycle used by Clients and drafts. Books mutations now require a current mounted read at dispatch and delivery and reject expired, hidden, covered or replaced contexts. Two additional local component cases hold successful reads/preparations past 30 seconds and require no source label, checkbox or ownership PUT. These cases are authored and unexecuted. The focused schema, Xero identity, API and local-only component commands are registered in the [focused catalog](focused-gates/clients-finance.md); the browser-only finance-books schema and barrel export are included in the native consumer audit.

The headless runner enters Books ownership through the actual Accounts → About tabs, waits for each exact refusal, exercises retry, and checks private confirmation content through the real page-inspection boundary. Output must be an absolute directory outside the checkout. Its manifest records revision, host, completion, failures and captured states even after a journey failure. These additions await execution.

The subsequent 20261108040002_finance_books_provider_fences migration is also required. It scopes locks/version changes to first-party Xero or retained Finance evidence and adds per-connection guards for provider activation and catalogue reassignment. The 31 new PostgreSQL cases passed in the 20b593abb5 run. See the source and race handoff for Read Committed versus stronger snapshot behavior and nonblocking retry semantics.

The browser fixture mounts the actual Access rules page. From Xero’s View refusal, both a member and an organisation admin see “Instance super-admin access required”. Neither can open Create rule and neither fetches policy rules. With the same synthetic organisation role and the separate instance permission (`?mode=viewDenied&role=admin&superAdmin=1`), open Create rule, select Finance books, check that only View and Admin are offered and read the selected-team guidance. Escape closes the dialog without creating a grant. The fixture uses only in-memory data.

## V07/V08 source handoff and changed-state evidence plan

This scoped UI revision is based on 04326aad9d217e0b3d147ddd325bed2319a2ab0a.
It changes optional Xero review/recovery only. The global Apps overview and
capability inventory contradiction S08 is outside this scope. Backend policy,
credential custody, original mutation inputs/keys and retained receipts are not
changed. No native Finance capability, financial effect or provider read is
admitted by this source work.

The shared AppFinanceBooksSource component renders the same permitted labels and
complete identifiers in the page and confirmation, using KeyValueList and
Disclosure. Consent starts unchecked. Save declaration only opens the required
second confirmation. Cancel performs no ownership PUT; Confirm ownership retains
the preparation ID, expected generation, immutable action key and literal consent.
Opening Accounts or checking a refusal creates no replacement mutation. Protected
source content and portal bodies retain data-nessie-private, the request-start
lease and principal/team/visibility retirement boundary.

All seven apps locale catalogues contain the revised consent, restriction,
optional-native statement and repair text. No package, Turbo, shared gate, route
framework or native-scope registration change is required. The existing local-only
component gate discovers admin/test/finance-books-ui.test.tsx. Parent execution:
export its exclusive DATABASE_URL, TZ=UTC and hosted test ring, then run
pnpm exec turbo run test:ui:finance-books --filter=@nessie/admin --concurrency=1.
Run the file alone through admin/scripts/run-tests.mjs ui as described in the
testing standard as well; retain UI coverage outside CI. The parent also owns
semantic typecheck, pnpm lint:translations and navigation gates.

The existing local headless test:e2e:finance-books runner now checks:

- Named source values and complete IDs revealed through Identifiers, with no
  horizontal overflow at 1280×900 and 390×844.
- Unchecked consent, no PUT before the separate Confirm ownership press, private
  confirmation content, saved declaration and retained retirement flow.
- Missing/private connection, missing/rejected sign-in, inactive connection,
  missing books and provider refusal → actual Accounts panel and ?tab=accounts →
  About → explicit Check again after synthetic repair. No Nessie Access rules
  action appears for these provider/custody refusals.
- Actual Nessie View/Admin denial retains Access rules. Existing policy navigation
  and form checks remain checks, without screenshots of that unchanged surface.
- Two connections with the same permitted labels remain selectable by exact full
  IDs. Selecting the other connection discards previous consent; its new review
  starts unchecked and makes no ownership PUT.

Capture matching Before from the actual base revision and After from the final
integrated implementation, with the same fixture, theme and viewport. The changed
Xero About states are ready, Identifiers open, review unchecked, declaration
confirmation, configured, retired, View/Admin denied, private connection, missing
sign-in, provider denied and expired review. Rejected/inactive/missing-books/
unauthorized refusals exercise the same Accounts repair pattern and are checked
without redundant screenshots.
The homonyms fixture is a new synthetic state; its Before cell must state that
there is no equivalent fixture at the base unless the parent independently
prepares a matching base-only synthetic input. All image files and manifests stay
outside Git. Embed only materially distinct changed state pairs in the final PR;
Accounts and Access rules are unchanged journey steps, not screenshot subjects.
Set FINANCE_BOOKS_SHOTS_DIR to the parent's external durable directory. The runner
records the exercised revision, host, completion, failures and states, including
failed runs.

These component/headless cases are authored, not executed by this worker. No
package/Turbo suite, install, build, generation, database, server, browser, PDF,
native, SSH or Maxis job ran in this tranche. The parent owns reserved integrated
verification and independent image review. Source checks cannot complete V07/V08
or the central acceptance register.

Bounded source verification for this revision on Minis: TypeScript 5.9.3 parsed
all seven changed/new TS/TSX/MJS files; exact worktree ESLint rules passed with no
errors or warnings using existing read-only shared tool modules and no cache.
The direct source checker node scripts/lint-translations.mjs passed for all seven
locales; their 45 books keys and interpolation tokens also match. Normal admin
test discovery selects the component file as UI and excludes it from unit CI.
No authored test file was executed by those source/discovery checks. Git diff
whitespace and the under-500-line code limit were checked before commit.
