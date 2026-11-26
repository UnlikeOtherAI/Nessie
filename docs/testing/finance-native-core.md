# Native Finance transaction kernel and legal evidence

The ledger kernel accepts separate preparation and finalization commands. `invoice.prepare` and `credit.prepare` commit the complete reviewed intent and allocate the document's number. `invoice.issue` and `credit.issue` require the full finalization contract, their own key and the original preparation. Each operation has one event and one immutable effect. [Invoice preparation](finance-native-issue.md) · [Credit preparation](finance-native-credit.md) · [Legal finalization](finance-native-legal.md)

PostgreSQL joins finalization by the original document and preparation operation before admitting allocations, credit refunds, disputes or subsequent corrections. Creating, rendering or inspecting a numbered preparation leaves financial capacity unchanged. Exact original-key replay runs before current commercial and file reads, with the original action grant checked again.

<details>
<summary>Archived qualification of the original source package</summary>

The following notes describe the source package before integration of the numbered document lifecycle.

This tranche is machine-only infrastructure. It implements issuer configuration,
series creation, scoped reads and original receipt recovery, plus the transaction
and evidence helpers for later invoice, credit and settlement writers. It adds no
route, tool, UI, live invoice, payment, customer message, public portal or learned
admission. Issuance remains unavailable. The owning surfaces remain Finance issuer
settings, saved-draft issue, invoice/credit detail, settlements and Activity outcome
recovery; their service/UI owners must supply the actual doorways before enablement.

## Direct interfaces

Import services and types from
[finance-native-core/index.ts](../../api/src/services/finance-native-core/index.ts).
Public command/read schemas are in
[finance-native-operations.ts](../../packages/schemas/src/finance-native-operations.ts).
The parent owns package exports, declaration aliases and focused-gate registration.
Existing native-ledger command/receipt types are unchanged. Actual invoice/credit
writers must use FinanceNativeInvoiceCommitSchema and FinanceNativeCreditCommitSchema;
the kernel independently requires those full contracts for their actions. Invoice
intent adds the complete reviewed facts. Credit intent adds the reviewed
correction-case/event/retention/recognition inputs and exact per-line quantities.
Original document and cumulative credits are loaded under locks, never submitted
as a writable snapshot. These compositions prevent country facts from living
outside the operation commitment in an ambient callback closure. The richer
FinanceNativeIssuerSetup command replaces the basic issuer.configure request at
this service boundary and requires an explicit commercialProfile, including null
when not yet supplied.

| Function | Arguments after the PrismaClient and original AuthorizedActionContext | Result |
| --- | --- | --- |
| configureFinanceNativeIssuer | unknown strict FinanceNativeIssuerSetup; optional FinanceNativeRuntime | Promise<FinanceNativeMutationResult> |
| createFinanceNativeSeries | unknown strict existing FinanceNativeSeriesCreate; optional runtime | Promise<FinanceNativeMutationResult> |
| readFinanceNativeIssuer | {ledgerId, version?}; optional runtime | Promise<FinanceNativeIssuerState or null> |
| readFinanceNativeSeries | {ledgerId, seriesId}; optional runtime | Promise<FinanceNativeSeries or null> |
| recoverFinanceNativeOperation | {ledgerId, key, action}; optional runtime | Promise<FinanceNativeRecoveredOperation> |
| executeFinanceNativeMutation<C> | unknown strict command; trusted FinanceNativeWriter<C>; optional runtime | Promise<FinanceNativeMutationResult> |

FinanceNativeWriter<C> is {schema: z.ZodType<C>, action: FinanceNativeAction,
prepare(context, command): Promise<{resultId: string, apply(): Promise<void>}>}.
C contains contractVersion: 1, ledgerId and key. This is an internal service
composition interface, never a caller-supplied callback or a model tool. The
kernel returns only the committed receipt and replayed flag, never an arbitrary
callback result. Its action fixes the canonical policy requirement:

| Action | Exact requirement |
| --- | --- |
| issuer.configure, series.create | finance_issuer admin |
| invoice.issue | finance_invoice create |
| credit.issue | finance_credit create |
| settlement.record, refund.record | finance_settlement create |
| allocation.create | finance_settlement link |
| allocation.reverse | finance_settlement revoke |
| association.remap | finance_invoice assign |

An effect does not require an independent view grant. Protected receipt delivery
rechecks its own current action. Explicit reads/recovery require view on the
corresponding native resource. Conditional policy remains approval_required under
the canonical access service; copied roles or raw approval fields do not satisfy
it. No new approval mechanism is introduced. Agent output is checked before work
and after success/error delivery through the canonical native source boundary.
Its current disclosure refusal stays in force; this tranche cannot enable it.

FinanceNativeTransaction is the readonly selected organizationId, teamId,
ledgerId, operationId, current canonical actor, action, inputHash, frozen command and
Prisma.TransactionClient tx.
The actor is an attempt-local authority carrier, never persisted. operationId is
an actual new native operation reference, not a fabricated human receipt UUID.
Attribution keeps the original stable UOA subject (or unbound local subject) and
optional agent ID. No human profile, password, membership or org hierarchy is copied.

## Transaction and replay order

1. Parse and detach strict intent; compute SHA-256 over canonical JSON of
   {commitmentVersion: finance-native-command-v1, contractVersion: 1, action,
   command}. Parsed intent is frozen across waits/callbacks. Object keys sort by code unit;
   array order, decimal spelling, IDs,
   revisions and review commitments remain exact. Unknown/non-JSON values refuse.
2. Prepare the original through prepareFinanceNativeAccess outside locks. The
   downstream writer also prepares source/file/CRM admission outside locks and
   captures its exact evidence in its trusted closure. No remote I/O is permitted
   inside the kernel's prepare/apply callbacks.
3. Open READ COMMITTED. Invoice issue takes the existing finance-drafts:org:team
   advisory lock before finance-native:ledger. Configuration additionally takes
   finance-native-scope:org:team before the ledger lock to serialize first setup.
   Other native operations take the ledger lock before row work. Consume the same
   original after waits. Bootstrap may create only the selected-team ledger for
   issuer.configure, with conflict-safe insertion and a scoped readback.
4. Read ledger/key before domain revision, source capacity or issuer checks.
   Same action, version, exact commitment and original human/agent attribution
   returns the original receipt. Any difference refuses operation_collision.
   The uniqueness namespace is ledger/key across all actors and actions.
5. Call the trusted writer's prepare under the locks. It must validate current
   named revisions, source/binding fences, supported policies and exact economic
   and historical capacities. Consume immediately before inserting the operation
   and applying effects. Native numbering/components/capacity guards still apply.
6. Insert the matching event last. The existing database triggers allocate its
   sequence and server-known/effective dates. Parse the receipt, consume again
   immediately before commit, and commit before returning it. Deferred evidence
   and economic guards must pass too. Recheck original authority/output on both
   success and failure. Internal storage failure causes remain attached for
   diagnostics; public errors are structural and must never serialize the cause.

A lost committed response or failed protected delivery cannot remove a receipt.
Retry the exact original key or perform a fresh permitted recovery read. Never
infer not-applied from timeout/503/403. Recovery takes the ledger lock and consumes
after its wait, so readback observes a settled prior transaction. Null means no
committed receipt was observed at that boundary; it grants no replacement key.
A fresh successor uses their own current view authority to recover the immutable
original receipt. Recovery performs no resubmission, impersonation, external
reconciliation or change to original attribution. Native accepted effects are
atomic; there is no mutable unknown native-attempt state to cancel or repair.

The operation writerTransactionId/full-xid8 unique barrier belongs to the parent's
corrected initial ledger candidate. The matching additive Prisma field/index is
included here by explicit coordinator instruction. The new core candidate does
not create that column twice. This closes the released-SAVEPOINT xmin hole in the
parent's initial implementation; its execution/regression belongs to the parent.

## Issuer and series behavior

One selected-team ledger owns one stable issuer. Configuration appends exactly
expected + 1; a different stable issuer refuses. Old matching keys recover their
original receipt after later versions, before stale-version checks. Series
creation pins the current issuer version, immutable prefix/kind/first number and
actual native no-reuse numbering policy. It does not issue or reserve a document.
Reads can request an original configuration version; they never fill it from a
current team label or CRM profile.

commercialProfile reuses a strict pick of FinanceNativeCommercialFacts: legalForm,
issuerEstablishedCountryCode, territory, regime, dated vatStatus, issuerContact,
czechRegisterEntry, accountingResponsibilityReference and ukTaxPointBasis. Its
fields may be omitted during setup. Missing tax/country/currency facts remain
missing; no nonregistration or domestic-default assumption is made. The complete
profile is required and matched to the exact country input before document
evidence can be prepared. ukTaxPointBasis carries dated commercial-policy evidence,
not a human authority receipt. A missing/elected-basic basis cannot become ordinary
GB VAT evidence. Configuration state always reports issueReadiness: unavailable.

## Full legal snapshots, retention and rendering

FinanceNativeDocumentEvidence retains {documentId, operationId, rules,
evidenceHash, minimumRetainThrough, legalHold, preparation}. rules is a strict
invoice/credit union containing the full parsed country input and full accepted
result. It is not a list of policy IDs or optional wording. Required issuerContact
and Czech czechRegisterEntry survive unchanged in the original input, including
inside a correction's retained original. The original debtor remains separate
from every reviewed current CRM association.

| Helper | Exact interface |
| --- | --- |
| financeNativeRuleContext | FinanceNativeTransaction -> FinanceNativeRuleContext |
| prepareFinanceNativeIssueEvidence | (context, documentId, unknown full issue input) -> Promise<FinanceNativeDocumentEvidence> |
| readFinanceNativeCorrectionState | (context, originalInvoiceId) -> Promise<FinanceNativeCorrectionRuleInput[priorCredits]> |
| prepareFinanceNativeCorrectionEvidence | (context, documentId, unknown full correction input) -> Promise<FinanceNativeDocumentEvidence> |
| persistFinanceNativeDocumentEvidence | (context, FinanceNativeDocumentEvidence) -> Promise<void> |
| verifyFinanceNativeDocumentEvidence | unknown -> FinanceNativeDocumentEvidence |
| financeNativeLegalRenderSource | (FinanceNativeDocument, FinanceNativeDocumentEvidence) -> FinanceNativeLegalRenderSource |

Issue preparation verifies the actual operation context, current immutable issuer
version/profile, exact committed facts and current saved-draft revision/hash/preview,
and recomputed country result. Correction preparation loads the
original full evidence from the same ledger, verifies exact original ID/number/date
and rule input, checks the current issuer/correction watermark and committed
correction facts/quantities, reads actual cumulative credited components and recomputes the
correction. The downstream writer still owns its current issuer, correction
watermark, reachable correction-path admission and all source/capacity checks.
Both helpers preserve issueReadiness: unavailable. Their result is prepared
commercial evidence, never authority to issue.

The evidenceHash commits the full evidence body above without its hash. It must
also be the immutable document row's evidenceHash. minimumRetainThrough is a floor,
never deletion eligibility. A correction retains the later original/corrective
floor and ORs the original/current legal holds, so a corrective false cannot
release an original hold. No hold-release, cleanup, expiry, file-erasure or legal
compliance claim is implemented here. Byte retention, accessible originals,
backup/export and any later hold need their supported owners before enablement.

preparation is exactly {kind: accepted_commercial_content,
customerAvailability: not_evidenced}. No PDF bytes or customer availability are
claimed by this storage state. A later issuer PDF download cannot change it into
customer transmission/availability or Czech recipient efforts. The parent fixes
the pure Czech correction contract to keep taxRecognitionPeriodPending true
without a separately supported actual-effort continuation. The core rejects
requires_recipient_availability_efforts combined with false in prepared evidence.
vatPeriodEnd remains corrective retention evidence, never a recognition date.

FinanceNativeLegalRenderSource contains the validated immutable document,
legalEvidence, REQUIRED issuerCommercial {issuerContact, czechRegisterEntry}, and
customerAvailability: not_asserted. It reads only retained full original facts.
It checks snapshot identity/hash/scope and fails missing Czech particulars. The
renderer owner must consume this typed source and add required particulars to
its validated input/rendered blocks; optional acceptedText statements do not
establish preservation. This tranche supplies the adapter, not renderer/PDF or
protected byte-delivery acceptance. Current source/file authority is required
before invoking it or serving any bytes.

## Candidate and parent wiring

[20261108-native-core-evidence.sql](../plans/2026-11-07-clients-finance/migration-candidates/20261108-native-core-evidence.sql)
is UNAPPLIED and UNACCEPTED. It adds only nullable dated issuer profile and one
immutable document-evidence table, same-ledger document/operation FKs, an open-effect
insert guard, exact snapshot/policy/retention consistency and deferred evidence
completeness for every document. It modifies neither initial candidate nor any
canonical migration. The mandatory guard intentionally requires the parent to
extend the old raw ledger fixture with full supported rule/profile evidence while
preserving all its existing economic/race cases. Do not weaken that guard to make
old arbitrary fixture policies look like accepted legal evidence.

Before any canonical commit, the parent must:

- Integrate the country fixes, including the required ukTaxPointBasis facts field,
  and consume the mandatory typed render source for contact/register particulars.
- Export finance-native-operations through the shared schema barrel/package subpath;
  add API declaration-boundary aliases and audited native-consumer classification.
- Add test:finance-native-core for schemas/API/Turbo and the focused catalog. Select
  the new schema test and api/test/finance-native-core*.test.ts. These files already
  use ordinary package test discovery; no executable new focused task exists until
  this wiring is committed. Keep browser/render UI evaluation local-only.
- Apply all candidates, including the corrected initial operation/savepoint guard,
  on the reserved exclusive Maxis database. Compare pristine baseline drift with
  post-candidate drift; generate Prisma only there and inspect all constraints.
- Export the exclusive DATABASE_URL, TZ=UTC and hosted test encryption ring; run the
  actual focused Turbo cases with bounded compilation. Verify DB cases execute,
  extend/run the existing ledger fixture and preserve the earlier failure evidence.
- Exercise the actual authenticated owning UI/service/manual flows, source delivery,
  protected rendering/downloads and recovery before enabling any writer. No such
  user capability is claimed by this internal helper tranche.

## Authored checks and worker limits

The new cases cover strict commands/incomplete facts, exact commitment ordering,
no-view independent create/admin, configuration versions/replay, unsupported series,
real overlapping key waiters, cross-action/actor collisions, committed response loss,
fresh successor readback, original withdrawal/expiry/policy loss after a lock wait,
conditional policy, cross-team reads/writes, pre-effect/pre-commit expiry, full
GB/CZ immutable contact/register facts, mandatory evidence, retention/hold protection,
truthful preparation, original-linked GB credit and replay after draft/config edits.
They use the actual original-authority fixture and native kernel. The test-only
financial writer is not a product issue handler or real-source admission claim.

Worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-19d43636, branch t3/19d43636, initial
clean HEAD 04326aad9d217e0b3d147ddd325bed2319a2ab0a. All worker writes stay there.
Only bounded syntax, exact-config ESLint and isolated source/schema checking run
on Minis using the existing read-only tooling installation. No package/Turbo,
install/generate, database, server/browser/PDF, native or SSH workload runs here.
Final bounded checks: TypeScript syntax transformation and exact repository ESLint
passed on all 15 owned TypeScript files. The isolated nine-file operation-schema
typecheck passed with a read-only compiler overlay of the parent-owned country
schema at e815fe7e53; it changed no worktree file. git diff --check passed. These
checks do not execute tests or validate generated Prisma.
All authored package/DB tests and candidate execution remain pending parent Maxis
verification. The base installed Prisma client has no native models; it cannot
validate this new API datamodel. ChatterBox tools are unavailable and no board
result is claimed. No PR or merge belongs to this worker.

</details>
