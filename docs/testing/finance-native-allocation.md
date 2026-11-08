# Native allocations, full reversals and recorded refunds

Section 04 supplies internal service commands. It enables no route, tool, UI capability, live financial record or payment. The parent owns transport, UI integration, shared test registration, canonical migrations and final acceptance. The intended home is Native Finance settlements at /finance/live/settlements/:settlementId, with source/destination document links supplied by the settlement and document owners. Source code alone does not establish that a person can reach these actions.

## Interfaces for transport and user-flow owners

Import from api/src/services/finance-native-allocation/index.ts. All three functions take (db: PrismaClient, actor: AuthorizedActionContext, input: unknown, runtime?: FinanceNativeRuntime) and return Promise<FinanceNativeMutationResult>. They use executeFinanceNativeMutation and the original opaque human carrier. There is no independent transaction kernel, service actor, Xero prerequisite, grant seed, recipient message, public sharing or bank client.

| Export | Exact input contract | Independent action |
| --- | --- | --- |
| allocateFinanceNativeSource | FinanceNativeAllocationCreateSchema | finance_settlement/link |
| reverseFinanceNativeAllocation | FinanceNativeAllocationReverseSchema | finance_settlement/revoke |
| recordFinanceNativeRefund | FinanceNativeRefundRecordSchema | finance_settlement/create |

The index re-exports those existing schemas, their FinanceNativeAllocationCreate, FinanceNativeAllocationReverse and FinanceNativeRefundRecord types, FinanceNativeMutationResult, FinanceNativeAllocationError and FinanceNativeAllocationFailure. No shared barrel, package export, route, schema or Turbo file changes are required to consume the service by its relative API path.

Commands retain contractVersion:1, ledgerId and the exact original key. expectedThroughSequence is the complete ledger watermark from an authoritative native read, including unrelated ledger events. A stale watermark refuses a new attempt. An exact committed replay is resolved by the kernel before CAS, source, date, deduplication or capacity checks. A different action, input or original actor cannot reuse the key. Persist the exact command before submission; reconcile response loss with that same command or the independently admitted native operation recovery service. Never generate a new key merely because a response failed.

Writes return only the kernel's immutable receipt and replayed flag. Read financial state through the existing native readers with current authority; do not replace a receipt with browser-computed success. Internal transaction readers validate the effect without adding a separate view grant. Independently displayed invoice, credit and settlement data still require their normal reader admissions. The existing kernel's protected output restrictions remain in force for agents.

## Economic conservation

Preparation runs after the kernel acquires the owning ledger lock and checks replay. It reads the exact lastSequence and final event and constructs a finite sequence/known boundary. The internal effective horizon includes every retained effective date, including future-effective allocations. This horizon is admission work, not a current-balance report. The ordinary readers retain their as-of-now semantics.

The service uses readSourceCapacity and readInvoiceBalance from finance-native-read inside that transaction. Immutable economic debtor, stable issuer identity, native ledger and currency must agree. An issuer configuration version may differ while stable issuer identity remains the same. The payer may be a third party; payer evidence does not replace the economic debtor. Reviewed display associations are never compared as capacity or transferred obligations. A source whose debtor lies outside the selected organisation/team is refused.

history.ts replays signed consumption at every known/sequence and effective prefix. It checks existing history before considering the new event, so a later backdated reversal cannot hide an earlier invalid known prefix. The new event sorts after all retained relevant events; unrelated ledger sequences have no economic delta. A prefix tree retains exact bigint sum, minimum prefix and maximum prefix at each known step in O(n log n) time and O(n) memory. Equal effective instants share one leaf, matching the reader's inclusive time window. Consumption must remain between zero and the source amount or invoice gross at every prefix. No floating-point amount, clamping, currency conversion or current-total shortcut is used.

Examples requiring refusal include spending 100 before the date that reverses its earlier allocation, allocating to an invoice whose earlier due was already exhausted, and refunding 40 today when a later-effective allocation reserves 120 of a 150 source. Reading only the current outstanding/available value would miss these cases.

A full reversal appends the original allocation ID, a reason and its effective date. It has no supplied amount. It restores precisely that allocation's source availability and invoice due from the reversal date, once. A second key cannot reverse it again. Original allocation amount, dispute partition, operation/event and document evidence remain unchanged. Null disputedAmount remains unknown; it never becomes zero by inference.

A recorded refund appends a source outflow. It consumes only available settlement or credit capacity. It never changes invoice principal, allocations or due. Issued credits consume correction capacity independently of allocation, reversal and refund; none of these writers updates documents, components or legal evidence. Reversing a credit allocation restores reusable credit value without replenishing the original invoice's correction capacity.

Source and destination histories are bounded by the existing readers: more than 10,000 selected allocations or refunds refuses the action. Missing, malformed or incomplete history cannot become zero capacity. No candidate SQL or canonical migration is added by this section; the existing immutable operation/event/table constraints remain prerequisites.

## Recorded refund evidence limits

The supported path records explicit human-observed manual evidence: sourceKey, reference and attachmentId:null. It accepts no bank destination or execution flag. A future refundedDate, evaluated against the database's current UTC date, refuses without changing saved intent. Source origin and every historical capacity prefix must also precede/admit the outflow. The source determines the original economic issuer, debtor and currency; a refund reference does not grant a new recipient or obligation transfer.

The existing DTO carries only attachmentId. It cannot pin reviewed source holder, version or bytes, or prove original file authority. A non-null attachmentId therefore refuses with evidence_unavailable. No attachment lookup, byte read, fabricated file receipt or fallback runs. Supporting attached evidence requires an explicit reviewed-source contract and its original ACL/commit fences before enabling that path. The UI and transport must preserve this refusal and the original attempt.

The ledger/key replay and source-key deduplication barriers are distinct. Repeating the exact accepted key returns its original receipt. Reusing evidence.sourceKey with a different key cannot append another refund; the service checks the selected ledger and the existing unique constraint remains the final barrier. Reusing a source key does not create a new receipt alias.

## Structural failures

FinanceNativeAllocationError extends FinanceNativeCoreError so the actual kernel preserves it. Its code is one of source_not_found, stale_sequence, incompatible_scope, capacity_exceeded, invalid_history, history_unavailable, invalid_effective_date, already_reversed, source_key_conflict, result_id_conflict or evidence_unavailable. Its inherited reason is scope_not_found for source_not_found and evidence_mismatch otherwise. Transport can map the owned code explicitly without returning SQL causes, source IDs, amounts or hidden records. Current-authority failures and operation collisions keep their canonical kernel/access errors. Unknown transaction/transport failure still requires original-key reconciliation.

## Authored evaluations and parent wiring

The ordinary api/test discovery should include all owned test files. Parent-owned focused registration should add test:finance-native-allocation to the API package script, Turbo task and Clients–Finance focused catalog, selecting finance-native-allocation.test.ts and finance-native-allocation-db.test.ts. The fixture file is imported, not a separate suite. Use the normal API dependency/build prerequisites and exported DATABASE_URL for an exclusive clients_finance database with both verified ledger/core candidates, TZ=UTC, the hosted authority fixture and the repository-pinned pnpm. Run through Turbo on the parent's reserved Maxis host; no local command is claimed registered here.

The authored pure/boundary suite covers historical reversal/refund capacity, retained invalid known prefixes, exact large money/KWD scale, strict DTO refusal, an independent exhaustive small-integer oracle, and serialized/fabricated authority before source I/O. The twelve authored database cases use supported full GB invoice/credit facts and the actual kernel, readers, operation receipts and immutable evidence. Fixture-only seed writers are explicitly not product issuance or source-admission services. They preserve failure history and do not weaken SQL constraints.

Database cases cover third-party payer versus debtor; full inverse/replay; historical source and destination overspending; future-effective reservations; two actual PostgreSQL waiters for CAS/exact-key races; response loss for all three commands; source-key versus action-key collision; reviewed remap without transfer; foreign ledger/currency refusal; correction component/evidence preservation and exhausted-credit refusal; independent read/effect grants; attachment/future-date refusal; missing action policy; and original human-authority withdrawal while blocked on the ledger lock. These cases remain unexecuted by this worker.

No UI, route or user-visible copy is owned here, so no locale registration or screenshots are added. The UI owner must exercise recording, allocation, reversal, refund and original-attempt recovery through the real settlement doorway after integration. Separate document/source reads and unsupported evidence must remain truthful. Browser suites run locally and never in CI.

## Worker evidence and self-review

Before writes, Windows Minis worktree C:\Users\ondre\.t3\worktrees\Nessie\t3-36fe51c1 was clean on t3/native-allocation-reversals-refunds at exact base 37660de36560fa645cba1f03c2a42e2455a7389d. Source checks use Node 24.17.0 and existing installed tooling read from the primary checkout; they write no build output or other checkout. Each check uses a 256 MiB heap. No dependency install, package/Turbo run, build, Prisma generation, database/server/browser/native job or SSH execution runs here. ChatterBox is unavailable; there is no fabricated board evidence.

The isolated source interface loads the actual history module, actual exact-money/schema code and core error class in memory. Its finite checks include an independent two-axis small-integer oracle, exact large money, equal effective dates and backdated allocation/refund refusal. This is calculation-source evidence only, separate from every unexecuted package/database suite. The final bounded run passed 3,032 source-interface checks. All seven owned TypeScript files passed syntax parsing and the exact worktree ESLint configuration with zero diagnostics/warnings; each file is under 500 lines. Staged git diff --check is the whitespace gate. No TypeScript semantic/package check or authored test suite was executed. Final coordinator delivery records the commit revision, push/upstream equality and clean status.

Self-review keeps all writes inside section 04. No UI/framework, identity/membership mirror, default grant, migration, source-read override or financial enablement is added. Shared authority serialization and protected-output variants still require parent integration and execution; source readiness cannot satisfy those gates. The shared raw-text UUID advisory-lock seam was reported to the coordinator: case-variant UUID input needs canonical lock identity while exact attempt commitments remain preserved. This writer's immutable ledger-anchor comparison currently refuses a noncanonical ledger spelling. No shared kernel/schema change is attempted here.
