# Finance draft backend foundation

This P2 backend is deliberately machine-only pending its dependent user surface.
Its home is Finance document intent; the supported doorway is the authenticated
API below. It does not complete P2 or any central acceptance case. The later
surface must provide Finance home/client lists and stable draft re-entry before
the coordinator calls P2 complete. No admin UI, mock data, provider writer,
issuance, delivery, settlement, bank matching or learned forecast is enabled.

Assigned base: e01aa6a93b35365aeb3f83489650cd73ef46b2e5.
Owner: t3/finance-draft-foundation in
C:/Users/ondre/.t3/worktrees/Nessie/t3-3b5c5ecb.

## Canonical authority and permissions

Every service entry requires a human actor, the live selected-team membership
predicate visibleCommsTeamIds and the existing live platform-superAdmin pilot
condition. An owner/admin role satisfies neither pilot nor Finance permission.
The current selected team is the only data boundary. There is no ambient project,
creator, all-membership or CRM-profile filter on a Finance-authorised draft list.

The additive finance_draft resource appears in the existing effective-policy
inventory and uses existing PolicyRule/PolicyBinding,
checkPolicy and its deny-overrides evaluator. No role or default grant is added.
Finance supplies only organisation, selected team and principal scopes to the
existing evaluator; an ambient session project/channel/tool is not draft scope.

| Existing action | Exact meaning | Required combination |
| --- | --- | --- |
| view | Inventory, retained detail, own operation receipt and eligible source-file delivery | Explicit view allow |
| create | Create revision 1 using expectedRevision 0 | view plus create |
| edit | Save an existing live draft at its expected revision | view plus edit |
| revoke | Deliberate draft deletion/tombstone | view plus revoke |
| admin | Finance administration authority reserved for later supported configuration | No configuration endpoint is enabled here; admin implies no other action |

Every action defaults to denied. Existing deny, condition and approval semantics
are preserved: an approval-required rule refuses here because no supported proof
is supplied. Deletion is an ordinary revoke operation, not a new approval flow.
The existing policy administration service is the grant writer; do not insert a
parallel Finance grants table. Explicit principal bindings are supported.

Native document access and current CRM access are independent. list/get/receipt
perform no CRM read and never fill current CRM UI with retained content. Save
resolves every chosen bill-to, delivery-person and payer through
createFinanceClientService.resolve as the actual viewer. Each role must match
its exact native business/person mapping. A CRM denial, archive/schema failure,
namespace retirement or outage blocks a new save, while authorised retained
content and receipts remain readable. Delete needs no current CRM read.

The API uses the shared JSON/origin CSRF guard for PUT/DELETE and private,
no-store responses. Services recheck actor/policy and original source-file rights
immediately before a write after source I/O and lock waits. Reads recheck Finance
access before delivery. Request admission supplies the canonical current UOA
assertion; no local human membership/profile copy is introduced.

All Finance assistant/WebMCP/worker reads remain unavailable in this tranche.
There is no Finance-specific disclosure or sharing system. Principal policy
rules cannot be represented merely by a team ConsumedSourceSink stamp. A later
agent interface must prove exact source/destination authority through existing
supported scopes and context retirement before any protected content enters a
model, tool preview, checkpoint or result card. No requested-share exception is
removed or reimplemented here.

## Public schemas and services

packages/schemas/src/finance-drafts.ts exports strict JSON contracts through
explicit @nessie/schemas barrel exports:

- FINANCE_DRAFT_CONTRACT_VERSION (1).
- FinanceDraftSourceSchema/FinanceDraftSource, FinanceDraftTextFieldSchema,
  FinanceDraftPartySchema, FinanceDraftContentSchema/FinanceDraftContent.
- FinanceDraftWriteSchema/FinanceDraftWrite and
  FinanceDraftDeleteSchema/FinanceDraftDelete.
- FinanceDraftReferenceObservationSchema/FinanceDraftReferenceObservation.
- FinanceDraftReceiptSchema/FinanceDraftReceipt, FinanceDraftValidationSchema,
  FinanceDraftPreviewSchema, FinanceDraftRecordSchema/FinanceDraftRecord.
- FinanceDraftInventoryQuerySchema/FinanceDraftInventoryQuery and
  FinanceDraftInventorySchema/FinanceDraftInventory.
- FinanceDraftMutationResultSchema/FinanceDraftMutationResult and
  FinanceDraftReceiptReadbackSchema.

createFinanceDraftService({ prisma, fileService, crmEndpoint, clients }) exposes:

| Method | Input after actual actor | Result |
| --- | --- | --- |
| list | FinanceDraftInventoryQuery | FinanceDraftInventory |
| get | draftId | FinanceDraftRecord or 404/410 |
| save | FinanceDraftWrite | { receipt, replayed } |
| delete | FinanceDraftDelete | { receipt, replayed } |
| receipt | own operation key | { receipt: FinanceDraftReceipt or null } |
| file | draftId, attachmentId | FileService stream and original attachment, after both current gates |

clients is the existing client service's resolve interface, not another CRM
reader. The current production route constructs it using the same canonical
DeepCRM connection and current-viewer adapter. No sibling UI code is imported.

## HTTP contract and later UI recipe

registerFinanceDraftRoutes is registered in register-api-routes.ts. Responses
use the ordinary { data: ... } envelope except a file, which streams bytes.
All IDs are UUIDs generated once by the caller before dispatch; never put
commercial names, values or document input in a URL.

| Method/path | Input | Result |
| --- | --- | --- |
| GET /api/finance/drafts | limit 1..100 (default 25), optional afterId; optional complete client identity filter | Stable IDs, revisions, accepted bill-to document fields, saved time, preview, validation and last receipt |
| GET /api/finance/drafts/:draftId | No query fields | Retained commercial content, exact preview and lastSavedReceipt |
| PUT /api/finance/drafts/:draftId | { contractVersion: 1, key, draftId, expectedRevision, content } | Atomic native receipt; expectedRevision 0 creates |
| DELETE /api/finance/drafts/:draftId | { contractVersion: 1, key, draftId, expectedRevision } | Atomic tombstone receipt |
| GET /api/finance/drafts/receipts/:key | Current actor's exact key, no query | Committed receipt or null after waiting behind a native commit |
| GET /api/finance/drafts/:draftId/files/:attachmentId | No query fields | Authenticated attachment stream, no storage URL |

The client filter is exactly authorityBindingId/nativeObjectId/nativeRecordId;
all three or none. Organisation/team always come from the actor. UUID keyset
pages are a bounded current inventory, not a frozen economic population or a
financial total. Deleted drafts leave the inventory but retain their ID/history.

The future shared list belongs at /finance/live/drafts, with a detail route
/finance/live/drafts/:draftId and explicit client filtering. Reach it from
Finance home and the existing client context using the one navigation framework.
Use one component for both scopes. A list's document name is accepted commercial
content, not a resolved current CRM name. Resolve current labels independently
and retire protected current CRM observations under the existing lease contract.

Before save, persist one scoped browser attempt containing the exact key, stable
draftId, expectedRevision and complete body using the existing recovery framework.
Do not dispatch if that required local recovery write fails. PUT once, then
GET the receipt after timeout/reload; an unresolved request keeps the same body
and key. A null native receipt permits retrying that same attempt; it never
asserts that an independently prepared future provider effect was not applied.
Reload detail after a receipt to obtain current content/revision. Do not infer
current saved content from an earlier successful receipt after another tab edits.

A receipt pins the original actor stable ID/subject, key, body commitment,
contract version, action, draft revision, event sequence and timestamp. It has no
operator name/email/avatar and no provider-effect claim. Key namespaces are
organisation/team/principal; a different principal cannot recover another
principal's key. The lastSavedReceipt in permitted detail is separate immutable
attribution. Readback remains possible when draft write rights are revoked but
view remains granted. Replay through a mutation still requires its current action.

Input hashes use canonicalExecutorJson over the parsed strict body plus operation
kind. JSON member ordering is irrelevant; decimal strings, whitespace inside
commercial values, provenance, reference IDs and expected revision remain exact.
No input coercion/normalisation is applied to a write. Reuse with changed input
returns FINANCE_DRAFT_KEY_CONFLICT. A fresh key does not bypass a stale revision.

FINANCE_DRAFT_REVISION_CONFLICT is 409 with the current revision for a permitted
draft. FINANCE_DRAFT_GONE is 410 with a tombstone revision/time where available;
second-tab autosave cannot recreate that ID, including expectedRevision 0.
FINANCE_DRAFT_EFFECT_UNRESOLVED refuses deletion. Missing/foreign scope is 404,
policy/pilot denial is 403, strict input/money failures are 400, and unavailable
internal dependencies are sanitised 503 responses. CRM failures retain the
existing typed source errors. Never silently make a new client, draft or key.

## Accepted commercial content and exact preview

A draft has one explicit typed business/person bill-to reference. Payer is an
independent optional business/person reference; delivery contact is an optional
person reference. No affiliation, employer, parent or location chooses the legal
debtor. serviceLocation is an independent optional explicitly entered document
address. Current CRM location selection is withheld because the proven client
resolver admits only business/person. It is not emulated by ID/name lookup.

The strict commercial allowlist is legal name, postal address components,
registration/tax identifier, explicitly selected delivery name/email/phone,
issuer commercial intent, currency, dates, terms, line descriptions and exact
line inputs. It excludes whole CRM JSON, profiles, avatars, relationship trees,
UOA operator fields and implicit defaults from a UOA team label.

Each supplied scalar field or accepted tax component group has entered, crm or
file source provenance. CRM provenance pins exact reference, projected field
key, authority/schema/record observations and observedAt. New CRM-origin copies
must equal an accessible field in a fresh canonical viewer projection. Only
legal/delivery names and delivery-person contact fields are currently projected;
CRM addresses/tax fields are unavailable rather than read through another reader.
The server replaces newly accepted CRM observedAt with its fresh read time.
The server-owned referenceObservations sidecar also records every accepted party
reference and its role, authority/schema/record versions and observedAt, even when
all its commercial fields were explicitly entered. It contains no copied labels
or profiles. The immutable draft event retains the same sidecar.
Unchanged historical accepted fields preserve their original provenance on save;
a current CRM rename never silently overwrites a typed correction. Explicit
entry is a document transcription, not a provider-verified fact.

File provenance names an authorised linked attachment and a bounded source
locator. Evidence links contain only attachmentId and supporting/source_document
purpose. They are distinct from the draft's economic/document identity; equal
bytes or filenames do not mean duplicate obligations. There is no extraction,
semantic classification or obligation creation.

calculateFinanceInvoice is reused with finance-line-half-up-v1 and the versioned
currency catalogue. Preview retains decimal strings and per-line net/tax/gross;
no JavaScript floating money, implicit currency or tax-law claim is introduced.
Missing lines/currency remain incomplete draft intent. Invalid precision, range,
component identity or negative unsupported input refuses rather than truncating.
All validation says issueReadiness unavailable and obligation false. Even complete
issuer commercial fields cannot admit issuance: the legal rules registry remains
empty and the country/default-currency decision remains unanswered. Draft values
are never revenue, receivables, cash, or forecast inputs.

## File access limit

All byte reads use FileService.openStream after Finance view and the canonical
canAccessAttachment predicate. Responses stream as attachment with nosniff and
private/no-store. No storage key, signed URL, byte copy or duplicate accounting
record is persisted by Finance. Every new request rechecks both permissions;
bytes already delivered cannot be recalled.

Attachment has no teamId. Its bare uploader and published-asset arms alone do
not establish selected-team ownership. This foundation accepts only existing
message, email, Clients-message, ticket or executor-holder attachments for which
canAccessAttachment admits the selected team. The holder's original audience
remains authoritative. Linking a private file never gives all Finance readers
its bytes. Bare pending uploads, Knowledge file nodes/drawer files and other
unrepresented holders are withheld; dedicated Finance upload/Knowledge selection
needs the canonical file owner to expose its supported team/access contract.
The browser must not offer those actions until that prerequisite lands.

A link does not transfer file ownership or promise independent legal retention.
A later source deletion/revocation can make its bytes unavailable while accepted
document transcription remains governed by Finance. No stored URL bypasses that
outcome. Legal archival/hold and generated-document storage require later work.

## Migration and locking

The only new migration is 20261108020000_finance_drafts, after the unchanged
20261108010000_finance_client_binding migration. It adds the finance_draft policy
enum plus FinanceDraft, FinanceDraftOperation and FinanceDraftEvent. Prisma
relations explicitly use SQL NoAction update behavior and match the deferred
last-receipt foreign key needed for atomic creation. Stable IDs cannot cascade
through retained draft history.

The write sequence is:

1. Check current actor, selected team, pilot and exact Finance actions.
2. Wait under the per-team native advisory lock for an existing exact-key receipt.
   Exact replay returns without another CRM read or native write.
3. Resolve chosen references, validate new accepted source fields, original file
   access and exact arithmetic outside namespace/database locks.
4. In the commit transaction take the existing shared endpoint-namespace lock,
   then shared authority/binding row locks. Recheck exact endpoint generation,
   active binding/scope and observed local authority revision. Take the per-team
   draft advisory lock, repeat exact-key/revision checks and fresh policy/file checks.
5. Commit content/revision or tombstone, immutable operation, versioned draft
   event and the canonical @nessie/db writeAuditEntryInTransaction audit chain
   entry together. Failure rolls all native state back; exact retry can reuse the key.

This is a local commit fence, not a distributed transaction with DeepCRM. Record
observations describe the exact permitted read; a later CRM change requires fresh
resolution on the next reference-dependent action. Retirement cannot remap an
old native ID into a new namespace. Retained content/history are unchanged.

SQL guards also enforce org/team ownership, bill-to identity columns, positive
revision progression, no resurrection, active reference generations on save,
immutable operation/event rows, receipt/event scope/revision agreement and a
deferred constraint requiring each draft mutation to have its matching committed
receipt and event before commit. The
per-team advisory lock is held before native event sequence allocation through
commit, so supported writes order committed events within that team. Sequences
are strings on the wire and can have rollback gaps. knownAt/effectiveAt are
server-native draft acceptance instants sampled inside that transaction; they
are not issuer dates, upstream financial-event times or an assertion of a
physical PostgreSQL commit timestamp. Later financial writers need their own
economic event contract; draft.* events must be excluded from obligations.

Audit actions finance.draft.created/saved/deleted contain structural IDs, hashes,
version, revision and event sequence only, with no commercial values. They reuse
the canonical organisation audit chain. Native history contains the accepted
commercial intent under Finance authority. The additional audit action vocabulary
is exported from packages/schemas/src/audit-actions.ts.

Deletion retains content/history and permanently reserves the draft ID. SQL
refuses hard deletion of drafts, events or operation barriers because no supported
evidence erasure/hold policy exists yet. Team/org removal therefore cannot erase
this history by cascading. Namespace retirement stops new reference-dependent
saves while retained reads, own receipt lookup and permitted deletion continue.
No automatic remap or cleanup erases an unresolved operation. The outcome
vocabulary reserves prepared/unknown/reconciliation_required/not_applied barriers
for future audited writers; this API creates committed native receipts only and
has no provider dispatch or outcome transition. Future writers need their own
append-only reconciliation contract before using those reserved outcomes.

## Focused verification handoff

The coordinator owns package/Turbo/focused-gate wiring and native dependency-scope
handling. No worker test command or resource reservation is invented here.

| File | Focus |
| --- | --- |
| packages/schemas/src/__tests__/finance-drafts.test.ts | Strict content/provenance, party scope, exact input, invalid dates/IDs and unavailable issuance |
| api/test/finance-drafts.test.ts | Exact preview, accepted source revisions/redaction, canonical hashes, ambient-scope removal and HTTP pilot/CSRF refusal |
| api/test/finance-drafts-db.test.ts | Real routes, canonical CRM reads, scoped inventory/filter/detail, principal grants, retained reads, no issue route and current file checks |
| api/test/finance-drafts-races-db.test.ts | Two service replicas, exact-key timeout/readback, competing creates/saves, delete-vs-save, grant/binding retirement and immutable unresolved barriers |
| api/test/finance-drafts-fixture.ts | Reuses the integrated CRM fixture and existing PolicyRule writer; bounded FileService stream fixture |

Database tests require an exclusive migrated database whose name contains
clients_finance. Run through the coordinator's Turbo gate with DATABASE_URL,
TZ=UTC and its supported encryption-ring configuration; serialize the Finance
namespace suites. They deliberately retain guarded draft history rather than
bypassing immutability for cleanup. Use the coordinator-owned disposable database,
never a development/customer database. The stream fixture proves the FileService
boundary, not production storage/backend accounting. No real provider write runs.

Worker evidence on Minis/Windows: Node TypeScript syntax transforms and
whitespace checks passed. Isolated no-emit TypeScript checking of the new schema
and its schema test passed using read-only existing TypeScript/Zod dependencies.
Focused ESLint over all 19 changed TypeScript files passed after fixing line length.
Seven direct pure-interface smoke assertions passed: incomplete intent, unavailable
issuance, exact GBP 120.00 preview, operator-profile refusal, complete-filter
requirement, invalid calendar-date refusal and arithmetic overflow refusal. These
loaded the selected source modules in memory using existing read-only dependencies;
they did not invoke a package test runner or write build outputs.
These are bounded static checks, not package, SQL, endpoint, UI or legal acceptance.
Prisma generation/validation, migration upgrade/drift, package/Turbo suites,
actual authenticated API use, headless UI flows and storage accounting remain
unexecuted pending the coordinator's Maxis reservation. No native app changed or
was built; no server, dependency installation or browser was started by this worker.
No screenshots or durable state were written in the repository. Central
evaluations and build-progress remain untouched.

The worker had no callable ChatterBox registration/inbox tools and did not invent
a native board identity. Coordination reports went directly to the assigned T3
parent. All writes stayed inside the assigned worktree; no PR, merge, subagent,
checkout cleanup or remote verification process was created by this worker.

## Integration safeguards

Unchanged CRM copies retain their historic observation only while the field still belongs to the same referenced party. Reassigning bill-to, payer or delivery contact requires accepting fields for that party again; an old copy cannot become evidence for a new customer. Receipt replay rechecks the current draft policy after lock waits and receipt assembly before returning the result. Focused regression coverage is in finance-drafts.test.ts; integrated package/database execution remains pending.

The existing Access rules page now offers Finance drafts. These rules explicitly apply to the selected team and reuse the canonical role bindings and deny-overrides evaluator. View is required alongside Create, Edit or Revoke (draft deletion); Admin grants no implicit read/write authority. No default Finance grant is seeded. The effective-policy inventory includes Revoke. Verify create, revocation and cross-team isolation through that doorway before claiming draft delivery.

## Original authority and concurrent outcome delivery

Each service operation re-prepares the same original actor through its existing application-owned human-authority factory before source I/O or effect locks. A missing/serialized/mismatched carrier refuses. The write transaction consumes that receipt and locks its exact custody after waits, before writes and before commit. Current consumed entitlements supply policy roles and selected-team membership; copied actor roles do not. Reads, receipts, typed protected errors and file handoff also consume current authority and recheck Finance policy. Expiry returns an unavailable result; a new authenticated attempt prepares outside locks and reconciles the same exact key before retrying. No later login replaces the original proof. The shared checkPolicy evaluator now accepts its query-only connection contract, so the same evaluator can run on the owning transaction.

A stale/gone/source/fence failure now reconciles the exact actor-scoped key after releasing the failed transaction: a concurrent committed identical attempt returns its original receipt; a changed body retains key conflict; an absent receipt preserves the real refusal. No effect is dispatched during reconciliation. A failed final authority/policy check destroys any acquired FileService stream before handoff. Dedicated authority/error/stream/race regressions use real encrypted custody and the app admission factory with controlled signed UOA HTTP responses. They remain unexecuted until the focused Maxis gate runs.

The first integrated draft gate at edf6af on Maxis executed 18 cases with 15 passes and three failures, no skips. The file-holder fixture now uses its holder team’s canonical project anchor; this does not narrow Finance inventory by an ambient project. Global CRM catalog denial must arrive at the dependent draft save as typed 403 denied, separately from the non-enumerating 404 for a hidden individual record. These corrections and final stream disposal still require a successful rerun.

Client and draft database fixtures now share finance-authority.fixture.ts and the same original app-owned custody admitted by createFinanceClientFixture. The draft fixture does not replace that original with a second login. Authority-specific tests explicitly assign newly admitted actors when exercising a canonical role change.

## Draft action visibility

GET /api/finance/drafts/capabilities returns contractVersion 1, the exact selected organization/team and actions.create/edit/revoke booleans. The service requires current original human authority, pilot admission and Finance View before answering, then uses the existing policy evaluator for each action and rechecks protected delivery. Admin implies no document action. This response needs no live CRM read, so retained drafts remain reachable during a CRM outage or denial. It is UI visibility, never a saved write grant: every mutation still performs its complete independent admission. The draft surface must discard it on principal/team/pilot changes and renew its bounded lease. Schema and database regression run in the existing finance-drafts gate. No issuance, provider writer or agent interface is added.

At fba4b6028e on Maxis, the draft API gate executed26 cases with24 passes and two fixture failures, no skips. All seven forward SQL truth/contention cases passed. The two file cases stopped before their assertions because the standard holder channel lacked its required slug. The fixture now supplies a unique valid slug; file permission and final-stream-disposal coverage remain unclaimed until rerun.

The 5b88bbd8de rerun passed25of26 API cases, including final stream disposal, with no skips. The file isolation case then reached its first cross-team assertion and exposed a fixture error: both teams shared one legacy project, which the canonical holder predicate admits to either team. The shared fixture now gives each team its own owning project and the test asserts that separation. No canonical attachment ACL was changed or bypassed. A complete client/draft rerun remains required because both use this fixture.

## Linked evidence metadata

GET /api/finance/drafts/:draftId/files/:attachmentId/metadata returns the ordinary data envelope with exactly id, filename, mime and sizeBytes (decimal string). These fields derive from the existing AttachmentRecordSchema subset; no new metadata authority or stored snapshot is added. The file must already be linked to that exact permitted live draft and admitted by requireFinanceDraftFile/canAccessAttachment as the current original human in the selected team. Current Finance View and original authority are checked before and after protected delivery, including refusal paths. Responses are private/no-store. Missing, foreign, unlinked and source-denied files return404; Finance denial returns403. This endpoint acquires no stream or signed URL and performs no CRM read.

The UI can use AttachmentViewer with its existing downloadPath override pointing at the authenticated draft byte endpoint. Treat metadata as a short-lived protected read and check returned id equals the requested attachment. Do not use the generic attachment endpoint or persistent URL to bypass the draft gate. The endpoint is machine-only until the dependent P2 surface adopts it; eligible-file selection, bare uploads and Knowledge holders are not added. The existing exclusive-database source-file case now asserts exact metadata/no bytes, unlinked refusal, original-source retirement and Finance revocation. Its updated runtime verification is pending.

At0425aaf82a on Maxis, all26draft API cases and4schema cases passed with no skips, including the new exact linked-file metadata/no-byte/source-revocation/Finance-revocation assertions. The API typecheck with its81required prerequisite tasks also passed. These establish the metadata interface for the dependent P2 viewer; actual rendered viewer/manual flow remains pending.
