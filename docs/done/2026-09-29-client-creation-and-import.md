# Client creation and spreadsheet import

## Outcome and delivery

The Clients Contacts header gains **Add client** at the top right, opening the
shared `Dialog` with team, name and optional email. **Import** opens a guided
spreadsheet import: upload or choose an entitled Documents/Knowledge source,
choose a sheet/header, review a sample with model-suggested column mappings,
edit each mapping to an existing property, a new property or Ignore, optionally
validate every row, import, and see per-row results.

The user explicitly requests two PRs and immediate green-check merging. This
supersedes the global one-run-one-PR instruction for this task:

1. Manual creation and the doorway to CRM-only records, with browser proof.
2. The complete import workflow, providers, durability, tests and browser proof.

Both PRs target `main`. PR 2 is opened only after PR 1 has merged and its full
implementation has been integrated and verified. Import backend development
can overlap PR 1/UI development in its own branch/worktree. No writes in the
main checkout, no unrelated worktree changes, and no direct pushes to `main`.

Before implementation, Astra and the installed Kimix CLI independently review
this plan. Findings and dispositions are recorded here. Each reviewer has a
dedicated worktree; read-only review is sufficient. Review output is evidence,
not authority to change scope or operate another person's resources.

Navigation changes first read `docs/navigation/overview.md`; the shared header,
overlay and submenu framework owns every doorway described here.

## Current code and authority

Baseline: fetched `origin/main`, `65e516ade` (2026-09-29).

- `CommsContactsPage` owns `/comms/customers`, now listing channel identities
  and lifecycle stage records using one `ContactsTable`. The ordinary list
  intentionally excludes records that have never received channel traffic.
- `POST /api/comms/customers` already creates through `CustomerProvider` in
  the selected `CommsCrmAuthority`, but there is no header doorway. The admin
  already has `useCreateCustomer` and `useCustomerAuthorities`.
- CRM data remains in DeepCRM or HubSpot. Nessie stores neither a client
  profile nor invented channel identities. DeepCRM calls carry the current
  person's UOA delegation; HubSpot uses the team's dedicated portal token.
- `GET /api/comms/customers` lists the first page from every entitled CRM
  team, with explicit team selection to continue any team's provider cursor.
- Documents can be file nodes or native spreadsheets. Reads require the live
  page/space/share entitlement and the exact version's disclosure basis.
  `resolveTaskSetDocumentSource` demonstrates that complete access check.
  Read access alone cannot publish retained private-derived content to a
  wider CRM audience. Preserve the exact version basis and reject unsupported
  widening before model processing and again on execution. Ordinary imported
  original files still use explicit source/destination confirmation; this task
  adds no override for narrower private-conversation lineage.
- `RouteDeps.sharedModelClient` supplies billed inference; calls use
  `attributionFromActorContext` and structured JSON validated with Zod.

## PR 1: manual creation and reachability

Use typed `ScreenHeader.actions`, one primary Add client action, and the house
`Dialog`/form controls. The dialog lists entitled configured CRM teams; an
explicit page team preselects it, one available team selects itself, multiple
teams require a choice. The dialog handles loading, unavailable CRM, inline
validation/provider errors, pending state and successful creation. With no CRM,
show the existing CRM settings doorway to administrators and the existing
ask-an-admin explanation to others. Do not offer a local storage fallback.

On success refresh CRM lists/lifecycle counts, close the dialog and open the
created CRM record through the navigation framework. A **CRM records** view
within Contacts (and a Contacts submenu doorway) reuses `ContactsTable` for
records without traffic. It reads the existing live directory across entitled
teams; a team is an explicit filter, never an ambient session default. Provider
pagination remains scoped to a selected team. No synthetic CommsContactIdentity
or copied CRM name/email is persisted just to make an item appear in All.

PR 1 updates the customer facade and Contacts surface docs. Browser cases cover
desktop and phone placement, empty/no-authority states, multiteam selection,
validation, inline failures, pending double-click prevention, successful detail
navigation and finding the created record again from CRM records.

## PR 2: source, preview and model mapping

### Reuse decisions

Task sets already own durable source iteration, ordinal resume and per-item
keys (`packages/knowledge/src/task-set-sources.ts`, `task-set-records.ts`). They
create task items and agent attempts under a task-set execution/delegation
contract. This import instead performs person-authorized external CRM writes
with uncertain upstream outcomes and interactive per-row receipts. Reusing
TaskSet/TaskSetAttempt rows would manufacture task/agent semantics and retain
source payloads under the wrong lifecycle. Use a small domain-owned import
batch/receipt model, existing encryption and atomic database primitives,
with authenticated paging and the same ordinal/idempotency principles.
Reuse exact-version document access and applicable bounded source primitives
through an explicit cohesive extraction if needed, rather than copying their
authorization rules or creating a generic import framework.

ExcelJS already parses task-set XLSX/CSV with archive budgets; IronCalc owns
editable native workbooks. Neither supplies the requested older `.xls` import,
and using IronCalc would evaluate formulas. SheetJS supplies XLS/XLSB/ODS
coverage and reads cached values without evaluation. Pin its official tarball
and lockfile integrity; verify Production Image resolves it. Existing task-set
parsers and workbook editing remain their current owners. Shared ZIP-budget or
CSV structural primitives may be extracted along their existing domain seam,
but this task does not replace the native workbook engine or task-set parser.

Use one import dialog, with its own sequential stages and shared overlay Back,
Escape and focus ownership. It is launched beside Add client. The stages are
Source, Mapping, optional Validation, Importing, Results. Source has Upload and
Documents choices; use the existing entitled knowledge listing/picker building
blocks rather than accepting an arbitrary attachment ID or URL.

Support `.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.ods`, `.csv`, `.tsv` and tabular
text where supported by the maintained parser. Prefer pinned SheetJS 0.20.3
from its official distribution, not the old npm 0.18.5 package. Dependency/API
choices must be checked against primary documentation. Reject encrypted,
malformed, oversized, non-tabular sources clearly. Never execute formulas,
macros or external links. Cached formula values are data; uncached formulas
produce an explicit validation issue rather than fabricated results.

Parsing is bounded before model invocation: upload bytes, ZIP expansion, sheet
count, rows, columns, cell length and model sample length all have explicit
limits. Over-limit input is refused, never truncated into a successful import.
Parser execution has a bounded worker/timeout so adversarial files cannot block
the API event loop. Expose the practical limits in the source form.

Select the worksheet and header row when needed. Retain original column indexes
so duplicate/blank headings and ignored columns never shift another mapping.
The server returns a small literal sample and live provider property metadata.
The model sees only bounded sample values and the allowed destination schema,
with spreadsheet contents marked as untrusted data. It proposes a typed
mapping; it does not write properties/records or choose authorization. Invalid
or unavailable model output gives a named retry/manual-mapping state and never
a fake claim that AI processed the sample. No keyword/regex inference of column
meaning; deterministic code only handles structural/type validation.

The preview displays source headers and the sample as a real table. Each column
has an editable property selector with existing properties, Ignore and text
entry for a new property. New text properties require an explicit label/key
and current CRM permission; present their creation as part of the final import.
Do not create anything during preview or validation. Required name and all
required provider properties without defaults must be mapped; duplicate destination mappings,
read-only properties and incompatible/unsupported types are refused inline.

## Provider contracts and validation

Extend the existing provider domain with live writable property discovery,
explicit text-property creation and typed record creation. Keep name/email
creation compatible with the existing manual route and callers. Split along
property/record responsibilities before existing adapters exceed 500 lines.

DeepCRM reads `crm_schema_get`, respects required/type/multi/select metadata,
converts scalar values to the provider's actual shape (including personal name
and multi-email), and creates attributes with `crm_attribute_define` under
the current human delegation. Its contract requires object_type, slug, name,
description and type; slugs are 2–63 lowercase snake-case characters. Stored
attributes are writable; derived `value_source` attributes are not. Required
attributes with defaults do not require explicit mapping. Schema-definition
permission/approval is independent of schema visibility, and refusals are
reported before row writes. Re-read schema on execute and require revalidation
when relevant metadata has changed. HubSpot discovers contact
properties from its versioned API, excludes calculated/read-only attributes,
validates options/number/date/bool values, creates explicit text properties in
an appropriate existing property group, and imports via its contacts API.

The final Import confirmation first prepares all explicitly requested new
properties. DeepCRM `input_required`, approval-required and denied outcomes
have named states, no pretend success, and zero row writes until all properties
exist. Re-read the schema after preparation. This task does not auto-answer
another administrator's approval or add a second approval surface. Validation
never reaches this preparation step.

Validation processes every selected row using the exact conversion and mapping
path used by import. It checks missing required values, incompatible types,
enum values, invalid email/numbers/dates and duplicate identity values within
the file. It is side-effect free: zero property creates, record creates, audit
entries claiming records were imported or outbound mutation probes. It can
report existing matching identities through entitled read-only lookups. State
clearly that upstream create policies may still refuse a valid-looking row.
The user can skip validation; import itself always performs the same checks.

Use create-only behavior. Never overwrite or merge an existing client silently.
Report duplicates/skipped/invalid/upstream failures separately; imported,
skipped and failed totals reconcile with the source row count. Property failures
must be surfaced before any row writes. A successful upstream write whose local
receipt cannot be saved is **uncertain**, never automatically recreated.

## Import lifecycle, privacy and retries

Use shared schemas for request/response/state contracts. Routes stay thin;
source access/parsing, model mapping, conversion and execution are injectable
domain services under `api/src/services/comms`. No worker agent or generic chat
conversation is created for the import. API model usage names the current
person, organisation, selected destination team and import operation.

A durable import batch is bound to organisation, human subject, destination
authority ID/`updatedAt`, source version/hash and the confirmed mapping hash.
Preview/execute/result reads recheck caller ownership, destination entitlement
and, for Documents, live exact-source access. Changing team/source/sheet/header
invalidates preview, validation and mapping confirmation. Access loss or an
authority change stops execution without exposing retained private samples.

Native workbook sources pin an authorized saved XLSX version and explicitly
show its save time, so unsaved/newer workbook changes are never mistaken for
the selected snapshot. Parsed source data is temporary encrypted staging, not a durable client/profile
table. It expires after a short bounded interval and is cleared on completion
or cancellation; an existing periodic cleanup hook also purges expired data
independently of incoming import requests, with coverage. The
durable receipt retains only row ordinals, provider references, bounded error
codes and aggregate progress, not client names/emails or spreadsheet contents.
State and progress live in Postgres and work across API instances/restarts.

Execution uses atomic batch/row claims and a bounded page of row operations,
through serialized, authenticated `execute-next-page` requests from the dialog,
with a polling/read-only progress endpoint and owner-only results. Closing the
dialog pauses further pages; reopening resumes with fresh authorization.
No unattended delegation is invented. Repeated
execute requests do not re-create successful rows. A provider timeout/crash
after starting a non-idempotent create is surfaced as uncertain and requires
deliberate reconciliation. DeepCRM row writes use persisted stable
`idempotency_key` values and identical confirmed arguments for eligible retries
within its 24-hour replay contract. HubSpot, property creates and expired replay
windows keep the uncertain outcome; do not promise exactly-once semantics the
providers cannot deliver. Do not auto-retry uncertain writes. Final Results lists source
row, outcome, safe reason and a record link for successes; offer a downloadable
CSV of issues using formula-safe export. Closing/reloading can recover progress
by batch ID without a second import. Audit only metadata/counts/IDs through the
service that owns the mutation; redact data and secrets from logs/errors.

## Verification and merge gates

Read `docs/standards/testing.md` before tests and
`docs/standards/build-and-release.md` before Prisma migration/build work.
Use Turbo tests with DATABASE_URL set and isolated migrated DB fixtures. Post
resource reservations to Resources — Minis before heavy work; reuse available
dependencies/builds without borrowing another worktree's source server.

- Provider/service tests: live schema parsing, value conversion, permissions,
  no writes during dry run, new property timing, duplicate handling, count
  reconciliation, immutable source/mapping, concurrent execute, restart,
  expired/foreign/revoked source, changed authority, unknown write outcome.
- Parser fixtures: all claimed formats, multitab/header selection, Unicode,
  BOM/quoted CSV/newlines, blank/duplicate headers, dates/formulas, malformed
  archives, parser/resource limits and no silent truncation.
- API tests: user/origin checks, per-user/org/team source and result privacy,
  real Postgres claims/receipts, bounded errors, model attribution and invalid
  model responses. Mock models/providers exercise the real boundary services.
- Headless Playwright on this worktree's fixed ports: manual creation plus
  upload and Documents, AI sample/mapping, editable new property, Ignore,
  optional validation/skip, correction/back, progress, partial success,
  download/results navigation, recovery and small-screen layout. Capture and
  inspect screenshots. Durable cases enter the existing Comms evaluation.
- Relevant lint/typecheck/build, migration upgrade, package tests and all
  required GitHub checks for each PR. Fix reds before merge; merge immediately
  once green. Pull main without disturbing unrelated edits, remove our
  worktrees and safe merged branches. Report CI, browser and delivery evidence
  separately; never infer production promotion solely from merge.

## Review record

Astra reviewed Nessie `65e516ade` and DeepCRM `f9beac095`, read-only.
Disposition: approve PR 1; amend PR 2 before implementation. The amendments
above resolve source disclosure, authenticated execution paging, exact DeepCRM
schema/default/permission contracts, provider idempotency, saved-version
freshness and cleanup independent of requests. Browser mocks are paired with
real parser/API/Postgres integration coverage; they alone cannot prove the
backend. Format promises are bounded by fixtures actually verified.

Kimix completed a code-informed review with CHANGES_REQUIRED conditional on
explicit reuse/parser decisions, property-preparation approval states and
DeepCRM idempotency. Those amendments are incorporated above. Its complete
report is `2026-09-29-client-import-kimix-review.md`; authentication warnings
belonged to telemetry, while the Kimi model/tool round-trip and report completed.
All findings were corroborated against the named local source contracts.
Astra then confirmed approval of the amended plan. Both requested reviews are
complete; implementation can proceed.

## Implemented outcome

Manual creation and the live CRM records doorway landed in
[PR 1022](https://github.com/UnlikeOtherAI/Nessie/pull/1022). The second delivery
implements the shared import dialog, exact saved-document source access,
bounded spreadsheet parser, billed mapping proposal, editable column mappings,
optional all-row validation, property preparation, resumable execution and
per-row results. Client profiles and custom values remain in the CRM.

The current user flow is documented in [client import](../client-import.md),
with the [API contract](../client-import-api.md) and
[durable browser and dedicated-Postgres evaluation](../testing/client-import-e2e.md).
The browser account-switch journey follows the current shared header: a phone
returns to the Clients root before opening its canonical Account menu. Native
Back verification reads the shared screen-bar descriptor and dispatches its
actual Back handler. These evaluations use controlled model/provider responses;
they do not claim live CRM writes, production promotion or an installed native
build.
