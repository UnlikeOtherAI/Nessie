# Native legal evidence and retention

A prepared invoice or credit can be finalized against its existing number once Finance verifies the original availability evidence, current source access, financial capacity and retained bytes. The ticket workflow accepts a JSON statement uploaded to a ticket in the selected team. Both Czech responsibility roles must be recorded for Czech documents.

[The lifecycle service](../../api/src/services/finance-native-legal/lifecycle.ts) binds the preparation, legal history and private HTML or PDF to the same document. Recording requires the exact original uploaded bytes. The database retains those bytes, their SHA-256 digest, the rendered output and its digest, and the legal records supporting the applicable retention floor and holds. A database backup includes the bytes. A person who loses access to an original source loses access to the retained document through Finance. New source ownership types need their own commit fence and disclosure check.

The focused PostgreSQL case in `api/test/finance-native-legal-custody-db.test.ts` prepares a GB invoice, renders it, records a recipient observation on a ticket, finalizes it and recovers the same receipt on retry. It also exercises missing and mismatched evidence, source withdrawal and immutable custody. The sections below record the original service contracts and their integration history.

## Contracts and service exports

The owned contract is
[finance-native-legal.ts](../../packages/schemas/src/finance-native-legal.ts).
Import services from
[finance-native-legal/index.ts](../../api/src/services/finance-native-legal/index.ts).

| Export | Contract |
| --- | --- |
| recordFinanceNativeLegalEvidence | (PrismaClient, original AuthorizedActionContext, unknown strict command, FinanceNativeLegalDependencies, optional FinanceNativeRuntime) -> Promise<FinanceNativeMutationResult> |
| financeNativeLegalAction | (FinanceNativeLegalRecordCommand) -> one of the six action names below |
| readFinanceNativeLegalEvidence | (PrismaClient, original AuthorizedActionContext, unknown strict read request, optional runtime) -> bounded records, cursor and recorded-only availability coverage |
| readFinanceNativeLegalDocumentState | (db, actor, {ledgerId, target: document target}, runtime?) -> authenticated records, preparation links, both responsibility roles, longest retention/holds and recorded availability |
| financeNativeLegalLifecycleRenderSource | Same function and arguments as readFinanceNativeLegalDocumentState; compose with the mandatory core financeNativeLegalRenderSource |
| requireFinanceNativeLegalPreparation | (FinanceNativeTransaction, exact target, full FinanceNativeCommercialFacts, {fenceOriginalSource}) -> preparation_evidence_only; never legal issue permission |
| persistFinanceNativeLegalPreparation | (FinanceNativeTransaction, documentId) -> durable full original in the preparation writer transaction |
| requireFinanceNativePreparedDocument | (FinanceNativeTransaction, exact document target) -> verified numbered original and complete prepared command |
| finalizeFinanceNativeLegalDocument | (db, actor, strict finalize request, real FinanceNativeLegalFinalizationDependencies, runtime?) -> original document issue receipt |
| FinanceNativeLegalError | Structural code only; transport must not serialize internal storage/provider causes |

A command contains contractVersion: 1, ledgerId, key, statement, evidence and
expectedAttemptRevision. The complete strict statement and exact source hash
enter the kernel's immutable input commitment. Source references contain
attachmentId, original source kind/id and SHA-256. A record retains the parsed
structured statement, exact source reference, original operation/event and stable
human subject. It does not copy UOA profiles, memberships or identity factors.

Targets are one exact document version (version 1, kind, documentId, evidenceHash),
an exact saved draft revision/contentHash, or a credit_preparation target containing
originalInvoiceId and the complete strict credit command's kernel input commitment.
Draft and credit-preparation targets are accepted only for responsibility records.
The credit command hash includes its original key and correction watermark; changing
the reviewed command requires new linked responsibility evidence.

## Source and artifact composition

FinanceNativeLegalDependencies is trusted service composition, never a DTO:

- files: the process's real FileService.
- fenceOriginalSource(context, source): Promise<void>. Acquire the canonical
  source-authority fence and validate the original scope under the transaction.
  Every relevant canonical source ACL mutation must participate. A repeated read
  or a callback returning a caller flag is insufficient. Missing implementation
  refuses source_unavailable.
- requireFrozenArtifact(context, documentId, {id, version, sha256}): Promise<void>.
  Owner 08 must verify the frozen artifact belongs to this exact document/version,
  that bytes and input commitment match, and that any claimed occurrence is
  consistent with the artifact's retained history. Missing implementation refuses
  artifact_unavailable. No arbitrary artifact identifier satisfies this seam.

The service streams an existing selected-source JSON statement through FileService,
with a 32 KiB bound, actual SHA-256, exact parsed statement comparison and holder
rechecks. It uses the existing financeDraftFileSource mapping and canonical
canAccessAttachment predicate. canReadLegalSourceFile consumes the same original
opaque human carrier and passes its current entitlements to the canonical reader;
it never refreshes UOA over HTTP under native locks. SMS submission files have
another authority and are refused. Bare uploads and knowledge files are unsupported.

The statement is retained as structured legal evidence, not as a second blob store.
The source attachment foreign key prevents metadata deletion, but FileService has
no byte-retention lease for this workflow. That foreign key does not prove retained
source bytes, backup/restore, export, archive survival or foreign-storage compliance.
Before finalization, document state reports byteRetention: not_verified and
issueReadiness: unavailable. A finalized record says admitted_at_finalization,
which records the custody admission then, not a current storage-health guarantee. Parent integration must supply and verify real custody before enablement.
Do not replace this gap with a readiness boolean.

All writes use executeFinanceNativeMutation. A preliminary locked, scoped key read
only avoids loading withdrawn source bytes for an existing operation. The kernel
alone decides exact replay/collision and writes operations/events. Replay precedes
target, source, role, artifact and attempt-revision checks. A response failure never
removes the accepted receipt. Use the exact original key or the existing core
recoverFinanceNativeOperation with current view authority; recovery never resubmits.

## One document: durable preparation, then legal finalization

Preparation is a numbered commercial record, not legal issue. The service chain
has no existing-document cycle:

1. Owner 01 exports prepareFinanceNativeInvoice(db, actor, input, runtime?) under
   invoice.prepare. Owner 02 exports prepareFinanceNativeCredit under credit.prepare.
   Both require their existing resource's create action. Their inputs are exactly
   FinanceNativeInvoicePrepareSchema / FinanceNativeCreditPrepareSchema, aliases of
   the full reviewed commit schemas. No lifecycle evidence or artifact is required
   to create this preparation. Normal current source/issuer/rules/authority admission
   still applies; preparation grants no permission to send.
2. Within that one kernel transaction, the writer allocates one document ID and
   series number, stores the original full country/commercial snapshots with
   preparation/customerAvailability:not_evidenced, and calls
   persistFinanceNativeLegalPreparation(context, documentId) after inserting the
   document/evidence. This retains the complete original command/key/hash before
   any artifact or externally observed attempt. The existing one-draft uniqueness
   constraint applies to every preparation across all revisions/keys. Numbering
   never repeats on failed render, lost response, later source edits or finalization.
3. Owner 08 renders/freezes bytes against that preparation, after
   requireFinanceNativePreparedDocument(context, exactDocumentTarget). The artifact
   binds the same immutable ID, number, version, evidence hash, full input commitment
   and template version. The private preview/UI labels the document Prepared; do
   not bake a mutable legal-issued success claim into frozen bytes or regenerate
   historical bytes when finalizing. Artifact failure leaves preparation intact. Retry rendering
   the same preparation; never call another prepare to repair it.
4. Existing authenticated source readers provide the retained responsibilities and
   availability observations. They can now reference the real prepared document/
   frozen artifact. Both Czech roles are required at finalization, not as a
   prerequisite to commercial preparation. Earlier draft/credit-command responsibility
   records may link only through their exact retained preparation command. Planned,
   issuer-download, failed and unknown observations are distinct immutable history.
   Recording observations does not send anything.
5. Owner 01's issueFinanceNativeInvoice and owner 02's issueFinanceNativeCredit now
   mean finalization and use FinanceNativeInvoiceFinalizeSchema /
   FinanceNativeCreditFinalizeSchema. These carry a new finalization key, the FULL
   original preparedCommand including its original key, exact preparation operation/
   hash/document target, frozen artifact, selected immutable availability/
   responsibility record IDs and expectedLegalSequence. A changed original,
   arbitrary record ID, copied success flag or finalization key reused from prepare
   refuses. No mutable current draft replaces the original.
6. Those owners call finalizeFinanceNativeLegalDocument with real trusted adapters.
   The actual kernel authorizes invoice.issue/credit.issue with create and
   reconciles exact replay before domain/source checks. The finalizer loads the
   durable original, compares every command/hash/reference, checks the finite legal
   sequence, both Czech roles, current original-source authority and source fences,
   current financial/country admission, exact frozen bytes and retained custody.
   It requires actual recorded transmission or recipient availability on the
   original declared issue date. Reasonable effort alone stays recorded and does
   not satisfy this conservative legal-issue envelope. A different actual date or
   unsupported outcome refuses without altering the preparation or allocating a
   replacement. Tax recognition remains a separate unresolved reporting question.
7. Finalization appends ONE FinanceNativeLegalFinalization row keyed by the existing
   document ID and one invoice.issue/credit.issue operation/event whose resultId is
   that SAME ID. Its effective instant is the retained actual issue observation;
   its known instant/sequence comes from the database. No document, number,
   commercial evidence, issuer, debtor or source draft is changed. Uniqueness allows
   one finalization across every actor/key; exact response-loss retries recover the
   original receipt before source checks.

FinanceNativeLegalFinalizationDependencies extends the recorded-evidence dependencies:

- recheckPreparedSources(context, fullPreparedCommand) performs owner 01/02's
  actual current issuer/profile/country/source/CRM/file authority admission against
  the exact frozen original; changed/unsupported facts refuse, never replace it.
- recheckFinancialFinalization(context, documentId) performs owner 01/02's actual
  current AND historical principal/correction/capacity checks under the same locks.
  No caller calculation or availability flag substitutes for it.
- consumeRetainedLegalCustody(context, documentId, longestRetention, retainedFacts)
  consumes real immutable artifact/source retention for ALL original legal history,
  including failed/unknown attempts, holds/claims and archive/
  export/restore custody. Missing custody refuses retention_unavailable.

These are server composition seams, not routes, serialized authority or ready
booleans. Their implementation and integrated proof remain parent-owned.

### Financial projection and reader changes required

Document creation no longer means issued principal. Parent shared SQL and readers
must make the following changes together, before any preparation writer is enabled:

- Full original documents and evidence bind to invoice.prepare/credit.prepare.
  The country rule context/operationId and core evidence guards must accept those
  preparation actions. Keep complete strict facts and preparation:not_evidenced.
  Legal issue actions parse the strict FINALIZE schemas containing that complete
  original, rather than reparsing the outer finalize request as a bare commit.
- Number reservation/document insertion guards move to prepare. The draft unique
  index remains across all prepared/finalized rows, not a partial issued-only index.
  The core ledger/key/actor/hash barrier and top-level transaction-ID barrier stay.
  Initial association and full-document validation also bind to the prepare action;
  original-invoice credit admission requires an actual finalized original.
- The operation-action CHECK adds invoice.prepare and credit.prepare. Requirements
  are finance_invoice/create and finance_credit/create. All six lifecycle actions
  use the same respective create action; assign remains CRM association remapping.
- finance_native_receipt_complete maps prepare -> documents/id and issue ->
  legal_finalizations/document_id. Issue validates the finalization's existing
  original rather than requiring a newly inserted/renumbered document. The owned
  preparation/finalization candidate supplies immutable rows, original links,
  required-preparation guard and observed issue event time. Root must adapt the
  shared document/evidence/numbering/event guards and economic validation.
- Principal, due reduction, available-credit sources, refunds, allocations, balance
  history and schedule facts JOIN the finalization's issue operation/event. Their
  known/effective prefixes follow that event, not the document's prepare event.
  A prepared credit reserves original correction capacity (including historical
  reservation limits) but is not spendable credit, does not reduce invoice due and
  is not an issued credit in settlement/schedule totals. Finalization revalidates
  every affected prefix; preparation reservations never transfer debtor capacity.
- Inventories explicitly distinguish prepared, availability_outcome_unknown,
  recorded_issue_awaiting_finalization and issued. Lifecycle readback also returns
  preparationOperationId, issueOperationId, legalSequence and principalAvailability.
  Prepared-only records do not appear as issued zero-value invoices. Unknown
  potentially transmitting attempts and recorded issue awaiting finalization keep
  financial/schedule coverage withheld for the affected scope; excluding them and
  reporting complete balances would hide a potential real obligation. Mere
  commercial preparation is explicitly pending_preparations coverage.
- Native document source receipts and retained cards need separate preparation/
  finalization references and current original-source delivery checks. Existing
  document.operationId/evidenceHash continue naming preparation; an issued reader
  must retain the separate issue operation. No source receipt is relabelled as a
  grant to disclose legal records. This service still refuses agent legal-record
  reads/writes until their actual source variants exist.
- Historical synthetic invoice.issue rows with no durable preparation/finalization
  remain preserved and legacy_unassessed. Do not backfill legal success, infer it
  from an old action/UUID, rewrite failure history or relax source/custody checks.

The owned SQL candidates are unapplied source. The shared changes above are
mandatory integration work, not a claim that those changes or financial readers
already run on this branch. No cancellation, hold release, replacement invoice,
new external send or assumed legal-success compatibility path is introduced.

## Recorded availability and recipient efforts

Availability records bind document version/evidence hash, frozen artifact ID/version/
hash, immutable economic-debtor commitment, explicit commercial recipient destination,
attempt ID/revision, method, outcome, actual occurrence or separate planned date,
source and retained observation.

Preparation, issuer download and planned dates cannot produce transmitted,
recipient_available or effort_recorded outcomes. Failed and unknown observations
stay immutable. A continuation uses a new operation key, the same attempt ID and
the next expected revision. It cannot change document, artifact, recipient or method.
A successful final observation cannot be rewritten. Reusing an attempt ID for a
different target refuses. PostgreSQL serializes ledger writes and enforces the
attempt revision/identity guard.

knownAt/sequence come from the database. Effective time is the actual recorded
occurrence; a future plan uses its known time and retains plannedFor separately.
Future actual occurrences refuse. The record is authenticated human evidence,
not an independently verified provider transmission or proof of recipient reading.
Recorded reasonable efforts remain visible with their occurrence/source, but every
read keeps taxRecognition: not_determined. Czech corrective event date, a recorded
effort and the VAT reporting period remain separate. No VAT return is changed.

## Czech responsibilities

The two roles are transaction_responsible and accounting_entry_responsible.
Each record requires a retained linked statement, exact target/reference, stable
subject, accepted declaration and authenticated_application_record
signature method. The authenticated signature instant is the server-known native
operation/event time; no source/client signing timestamp can backdate it. The signer must be the current original human subject performing
the action. An agent, service actor, different subject, identifier-only claim,
missing role, unrelated source or unsupported third-party signature refuses.
This is an authenticated application acceptance record, not a qualified electronic
signature or a generated signature image.

Both roles must match the exact target and accountingResponsibilityReference from
the complete accepted country facts. A reference UUID alone never passes legal finalization. Commercial preparation
may retain missing roles; finalization requires both. Invoice preparation compares the exact strict
invoice command's draft/revision/hash/facts. Credit preparation compares the strict
credit command commitment and loads original immutable country facts under the
kernel. Document rendering/readback follows the original draft revision or original
credit-operation input commitment to its responsibility records; later draft edits
and current identity labels do not replace them.

## Retention and holds

The country core's floor and inherited hold remain immutable. Legal records can
only add statutory extensions, permanent holds, unpaid Czech claims and recorded
Czech claim settlements. The summary uses the longest floor/extension and any hold.
A lower later date cannot shorten a previous extension. Credit state includes
subsequent original-invoice retention records too.

An unpaid Czech claim remains unresolved beyond the ordinary floor. Its settlement
requires the same claim reference, a prior unpaid record, actual occurrence and an
explicit settlement accounting-period end. Retention extends at least through that
period and never below any longer floor/extension. A settled claim cannot be
reopened under the same reference; record a different genuine claim separately.
This module does not assume that settlement discharges other legal uses.
No hold release, automatic expiry, erasure or deletion-eligibility command exists.
Every retention summary says deletionEligibility: not_assessed.

## Parent wiring required

This worker changes only new source/schema/tests/guide, three appended Prisma model
blocks and their unapplied SQL candidates. The parent owns all shared wiring:

1. Register @nessie/schemas/finance-native-legal in package exports/declaration aliases
   and the explicit schema barrel. Audit it as a browser/API contract before changing
   native input exclusions. No user-facing strings or locale namespace were added here.
2. Extend FinanceNativeActionSchema and the kernel requirement map:
   invoice.availability.record, invoice.responsibility.record,
   invoice.retention.extend -> finance_invoice/create;
   credit.availability.record, credit.responsibility.record,
   credit.retention.extend -> finance_credit/create. No new grant or view prerequisite. Add invoice.prepare and credit.prepare with their respective create action.
   Core recovery automatically uses the corresponding resource's view action.
3. Extend the parent-owned SQL operation-action CHECK and
   finance_native_receipt_complete action-to-target map: all six lifecycle record actions -> legal_records. Prepare/finalize mappings are specified above.
   The owned candidate adds its own immutable guards and a late BEFORE-event
   trigger; preserve the original event allocator and the top-level transaction-ID
   barrier. Do not rewrite failed committed history.
4. Add these exact Prisma backrelations without changing another owner's blocks:
   FinanceNativeLedger.legalRecords FinanceNativeLegalRecord[];
   FinanceNativeDocument.legalRecords FinanceNativeLegalRecord[];
   FinanceDraftEvent.legalRecords FinanceNativeLegalRecord[];
   Attachment.nativeLegalRecords FinanceNativeLegalRecord[];
   FinanceNativeOperation.legalRecord FinanceNativeLegalRecord?. Also add
   FinanceNativeDocument.legalPreparation FinanceNativeDocumentPreparation?;
   FinanceNativeDocument.legalFinalization FinanceNativeLegalFinalization?;
   FinanceNativeOperation.legalPreparation FinanceNativeDocumentPreparation?;
   FinanceNativeOperation.legalFinalization FinanceNativeLegalFinalization?.
5. Owner 14 binds scoped subroutes beneath /api/finance/native for legal records,
   preparation links, retained reads and existing operation recovery. Use the actual
   factories/carriers. Do not accept dependency callbacks or subject authority from
   browser fields. Owner 01/02 call the preparation seam; owner 08 supplies frozen
   artifact verification and composes the lifecycle render source.
6. Register test:finance-native-legal for schemas/API/Turbo and the Clients–Finance
   focused catalog, selecting only the three owned test files below. No UI suite
   or browser job is added to CI.

The candidates include 20261108-native-preparation-finalization.sql and
[20261108-native-legal-lifecycle.sql](../plans/2026-11-07-clients-finance/migration-candidates/20261108-native-legal-lifecycle.sql)
is unapplied and unaccepted. The parent must install only verified bytes into a
new canonical migration after combined candidate execution and baseline/post-candidate
drift comparison. The new Prisma models intentionally lack the parent-owned
backrelations until integration. No Prisma generation was run here.

## Self-review

Reviewed exact command/replay ordering, independent grants, original opaque human
carriers, strict source statements, both responsibility roles, draft/credit-command
linkage, attempt collision/finality, selected-team reads, known/effective event
times, longest/inherited retention, immutable SQL and owned-file boundaries. The
source-authority fence and byte-retention lease remain explicit integration gaps;
no local fallback or enablement claim hides them. Shared actions, receipt-target
wiring and Prisma backrelations remain parent-owned, so this source branch alone
is deliberately not a generated/compilable integrated schema.

## Authored evaluations and actual limits

Owned suites, all UNEXECUTED here:

- packages/schemas/src/__tests__/finance-native-legal.test.ts: strict statements,
  no identifier/authority-flag shortcut, actual versus planned outcomes, settlement
  retention, exact immutable commands and strict full-original finalization.
- api/test/finance-native-legal.test.ts: unknown/failed attempt history, exact
  continuation/CAS/finality, both Czech roles, multilingual retained statements,
  longest retention, inherited holds, post-floor claim settlement, truthful prepared/
  unknown/finalized principal states and actual-availability selection.
- api/test/finance-native-legal-db.test.ts: actual original human authority/native
  policy/kernel/PostgreSQL, both roles, replay after source withdrawal, collision,
  wrong source bytes/hash/subject/team, missing fence, immutability/source FK and
  competing role records, and one durable preparation/number with finalization
  refused when custody is absent. This needs the parent core prepare-action adapter. Its source bytes and local row fence are synthetic:
  they do not establish production source-policy serialization, artifact custody,
  provider truth or source-byte retention.

After parent registration, export an exclusive DATABASE_URL, TZ=UTC and the hosted
test encryption ring; run the focused Turbo gate on Maxis with bounded compilation.
Check that PostgreSQL cases execute rather than skip. Run two-connection tests for
the actual source mutation/frozen-artifact adapters and protected response loss,
plus retention/export/restore and the actual authenticated document doorway before
claiming integration or enablement. This worker adds no visible UI; no screenshot
comparison is required for its source-only change.

Worker environment: Windows Minis, Node 24.17.0, read-only existing TypeScript
5.9.3/ESLint tooling. Worktree
C:/Users/ondre/.t3/worktrees/Nessie/t3-49a4edc2; branch t3/native-legal-retention;
clean initial HEAD 37660de36560fa645cba1f03c2a42e2455a7389d.
Final bounded checks passed: TypeScript syntax transformation on all owned
TypeScript files (zero diagnostics), exact repository-config ESLint on all owned files
(zero errors/warnings, 256 MiB heap), isolated schema/history/no-emit source QA
(zero diagnostics, 512 MiB heap) and git diff --check. The isolated check resolves the FinanceNativeAction type to its
actual native-ledger source and uses existing Zod/Node type declarations; it does
not compile the full API or invent the pending shared action/model wiring.

No install, build, Turbo/package suite, generate, database, server, browser/PDF,
native or SSH heavy job ran here. ChatterBox is unavailable; no board evidence
is claimed. The worker does not create a PR, merge, modify central acceptance/
release audit, edit another ownership area or clean up the prepared worktree.

## Integrated Prisma relation admission

The first actual Maxis Prisma validate at fc1cfaf55cba52e87bee0fac69e9a5480e5acd08
refused the two scoped one-to-one document relations: Prisma requires explicit composite
uniqueness on ledgerId/documentId even though documentId is independently a primary key.
The parent adds named preparation/finalization composite unique keys in schema and the
unapplied parent integration candidate. The original owner candidates remain unchanged.
This is schema validation repair, not SQL execution, drift or lifecycle acceptance.

The integrated legal error now extends the kernel's structural core error. Rollback
preserves its closed legal failure code rather than collapsing it into a transport
uncertainty. The native boundary maps owned issue/credit/settlement/allocation/association/
dispute/legal errors before the base core error and never exposes diagnostic causes.
This preserves refusal vocabulary without claiming finalization admission.

Maxis SQL probe 15 rejected the original legal-lifecycle file at position 9180 with
42601. The parent r2 candidate parenthesizes the CASE expression in its availability
outcome IF condition. Apply r2 in place of the original after independent verification;
retain the original failing file and database. The r2 file is not canonical or accepted.
