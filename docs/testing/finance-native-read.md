# Native Finance historical readers

This is machine-only infrastructure for the dependent native invoice inventory/detail, client Finance summaries, Activity recovery and contractual schedule surfaces. Its supported entry point is createFinanceNativeReadService in api/src/services/finance-native-read/index.ts. No route, UI doorway, agent tool, financial writer, grant, canonical migration or product acceptance is enabled here. The parent owns transport/UI integration and actual Maxis verification.

## Interfaces and authority

The factory receives the existing PrismaClient. Every method receives the original AuthorizedActionContext, its strict request and optionally the existing trusted FinanceNativeRuntime. JSON cannot reconstruct the actor's private authority carrier. Methods reuse withFinanceNativeRead for current selected-team admission and success/error delivery. Delegated source delivery remains withheld by the canonical native access service; this reader adds no source stamp, disclosure fallback or service account.

| Method | Request fields beside snapshot | Result |
| --- | --- | --- |
| listDocuments | kind: invoice/credit, optional explicit filter, limit, cursor | Landed FinanceNativeDocumentPage, pinned snapshot, exact sourceIdentity, nextCursor and native coverage |
| getDocument | kind and documentId | Landed document with its issue event and selected association event, coverage |
| listEvents | limit and cursor | Landed FinanceNativeEventPage, pinned snapshot, nextCursor and coverage |
| getReceipt | original operation key | Landed committed receipt or null at the point, without creating an attempt |
| getOperation | operationId | The same immutable committed receipt by its operation identity |
| getInvoiceBalance | invoiceId | Landed exact balance plus document, allocations/full reversals and coverage |
| getSourceCapacity | source: settlement/settlementId or credit/creditId | Landed source capacity, original record, allocations/reversals, observed refunds and immutable compatibility anchors |
| getSchedule | scheduleAsOfInstant, explicit calendar/tzdb, contiguous buckets, optional reviewed-association filter | Existing schedule input/output plus actual native coverage and missing-component reasons |

Public request schemas and inferred request/result/service types are exported from the service index. They are additive reader contracts; no new shared schema barrel or package subpath is required. The results reuse landed ledger DTOs. Later transports must parse these strict schemas, retain the original actor/runtime and map structural errors through their normal authenticated boundary. Never expose the storage modules or pure schedule engine directly to untrusted payloads.

Inventory/detail require their own invoice or credit view. Invoice balances and reusable capacities require invoice, credit and settlement views because they combine those domains. The full Activity/receipt stream additionally requires issuer view. The schedule additionally requires forecast view. Every grant is checked independently, including empty results. There is no Xero connection, books declaration, provider grant, current CRM read or ambient-project prerequisite. Current CRM details remain the canonical CRM owner's separate permission and read.

## Snapshot and pagination

snapshot contains ledgerId and optional throughSequence, knownThrough and effectiveThrough. Sequence is canonical PostgreSQL bigint decimal text, including 0 for the empty origin; amounts never pass through JavaScript number. Instants are strict Gregorian UTC strings with exactly three millisecond digits. Future cutoffs and a sequence beyond the selected ledger's visible watermark refuse. The selected organisation/team are always derived from the admitted actor, then compared with the ledger in SQL. Another team in the same organisation returns not_found. An ambient project neither grants nor narrows the population.

A read-only REPEATABLE READ transaction pins the selected ledger and all dependent queries. An eligible record must have its own committed event at or before all three boundaries. knownAt and effectiveAt are evaluated separately using explicit UTC conversion in SQL. A reversal is active only if its own event is included; a later reversal never erases an allocation from an earlier read. A backdated fact first learned later is absent before its knowledge boundary. The default point captures the current database clock and ledger sequence, not an application clock guess. Each response exposes the resolved point for exact replay.

Document pages order by UUID; event pages order by bigint sequence. Page size is 1–100; defaults are 25 documents and 50 events. Requests do not accept bare afterId/afterSequence. A canonical bounded base64url cursor retains the point and a SHA-256 commitment to selected scope, source, kind, exact filter, order and page size. Continuation reauthorises and compares that identity. An altered kind/filter/team/cutoff/page size refuses. The cursor is a continuation reference, never an access token; an exhausted final page alone does not prove a caller collected every earlier page. No hidden total or inaccessible-record placeholder is returned.

The SQL fetches at most page size + 1 for inventory. Detail/capacity replay bounds allocations and refunds independently at 10,000; overflow refuses limit_exceeded without a partial numeric balance. The schedule loads at most 1,000 invoices and 10,000 projected events; it refuses overflow rather than claiming a complete selected population from a truncated page. Transactions have a 5-second acquisition and 20-second execution budget. Storage failures produce a structural storage_unavailable without database diagnostics or retained commercial values.

## Economic identity and exact amounts

A filter is either { basis: reviewed_association, client: exact FinanceClientRef } or { basis: economic_debtor, client: exact FinanceClientRef }. A null filter means the selected team's admitted document kind. No names, email, retained legal labels or current resolver values participate in matching. Reviewed grouping uses the highest association revision eligible at the point. Economic grouping uses the immutable issued debtor. A remap can change the former while leaving the latter, due, source eligibility and line-correction history intact. It cannot transfer value to another debtor.

Document names/addresses remain historical commercial evidence. The response explicitly labels them historical_document_evidence. The reader returns references and association provenance but never describes that evidence as a current CRM identity or fills a denied CRM field. Source compatibility returns immutable issuer/canonical ledger, economic debtor and currency; it does not grant allocation permission or certify a current capacity preview for writing.

Invoice due uses the existing calculateFinanceBalance: issued gross minus active payment and credit allocations. Issuing an unallocated credit does not pay an invoice. Source availability uses calculateFinanceSourceAvailability: original receipt/credit minus active allocations and observed refunds. Full reversal frees its exact allocation once; refund consumes reusable source once and never reduces invoice due again. The payer is separate from the accepted economic beneficiary. Credit refunds and allocation reversals do not restore original correction capacity.

Database Decimal(21,3) padding is removed only when its excess digits are zero, then the existing exact-money validator/normaliser handles supported currency precision and range. GBP 1.001 and JPY 1.100 refuse; neither is rounded on read. All sums use bigint and the shared money engine. There is no FX conversion or currency-free total.

## Native coverage and schedule limits

coverage.basis is native_recorded_only. Exact invoice/source balances describe committed native records at the point, under the landed DTO's complete_native_ledger basis. They do not certify that all real-world invoices, payments, credits or external books have been recorded. externalBooks remains not_assessed. A bounded inventory page is not an aggregate completeness certificate.

The adapter builds source/canonical document IDs, immutable authority, generation, component event manifests, sequence and separate known/effective timestamps from actual native records, then calls calculateFinanceSchedule. Principal uses immutable evidenceHash as its source version. The association uses its reviewed revision. Allocations and full reversals retain separate operation-derived event IDs and original/reversal lineage. Receipt amounts, unallocated credit and refunds never become extra schedule payment reductions. Currencies stay separate. The adapter accepts only reviewed-association schedule filtering because that is the existing schedule engine's explicit client population contract.

The existing schedule kernel has one as-of instant. This adapter therefore requires both time boundaries to equal scheduleAsOfInstant, while retaining the independent origin sequence. A different restatement convention must use a supported future adapter; it is not silently translated.

The landed native ledger has no dispute writer/history or accepted zero-dispute evidence. The adapter records dispute coverage as unavailable with an empty event manifest and names native_dispute_history in unavailableComponents. It does not invent a zero dispute event. The existing engine consequently withholds exact schedule totals/partitions and reports unavailable; the input still retains real principal/payment/credit/association evidence. This is an integration blocker for a complete contractual schedule, not a reason to weaken the shared engine. Native invoice balances and reusable capacities remain exact for recorded effects. No learned maturity, risk, collection-date or cash prediction is manufactured.

Receipt null means no committed receipt in this snapshot. It is not proof that another in-flight native transaction cannot commit, nor permission to choose a new key. Preserve the original key/hash/actor and use the owning operation's supported recovery. The reader never deletes, cancels, rewrites or retries a financial effect.

## Authored checks and parent wiring

The ordinary API test glob discovers finance-native-read.test.ts, finance-native-read-db.test.ts and finance-native-read-authority-db.test.ts; finance-native-read.fixture.ts is their shared seed helper. All package/PostgreSQL cases are unexecuted by this worker. Immutable test records are retained; cleanup closes only the fixture's own connections and authority transport.

Authored cases cover strict time/sequence/pagination/source boundaries; exact padded-decimal handling; forged actor refusal before source I/O; same-team/foreign-team and foreign-source isolation; current CRM outage without substitution; all three historical fences and inconsistent backdated-capacity refusal; native cash/credit/refund conservation and full reversal; third-party payer separation; immutable debtor versus reviewed remap grouping; cursor continuity after a new commit; original receipt/operation/event readback; actual per-currency schedule evidence with missing dispute coverage; independent resource permission and held-result refusal after original custody or policy revocation.

The parent must add an API test:finance-native-read script selecting node --test --test-concurrency=1 --import tsx "test/finance-native-read*.test.ts", a matching Turbo task with ^build, uncached local database semantics and the existing DATABASE_URL/TZ/hosted-ring environment, and a row linked to this guide in focused-gates/clients-finance.md. The worker edits none of those shared wiring files. Run the registered gate through Turbo on Maxis with an exclusively reserved migrated clients_finance database, exported DATABASE_URL, TZ=UTC, the hosted test encryption ring and compiler concurrency one. Confirm database cases execute instead of skip. The unapplied candidate's real execution/Prisma generation and migration acceptance remain parent-owned.

## Worker evidence and self-review

Initial clean worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-98242f50, branch t3/finance-native-reads, exact HEAD 04326aad9d217e0b3d147ddd325bed2319a2ab0a. Host: Minis, Windows. ChatterBox was unavailable; no board/resource/inbox result is claimed. Writes remain inside this assigned worktree. The installed dependency tree is read through an ignored node_modules junction; no installation ran.

Bounded verification uses native TypeScript syntax transformation of the owned files, repository-config ESLint with a 256 MiB heap and an isolated strict TypeScript source program with a 384 MiB heap. The latter checks the eight reader modules and strict-boundary test against actual Finance/actor contracts and the existing money/schedule source, with minimal typed Prisma/access declarations instead of loading the generated database client or runtime graph. Observed: all 12 owned TypeScript files passed syntax transformation and exact-config ESLint; the isolated strict program checked nine roots/210 source files with zero diagnostics. These checks ran with TypeScript 5.9.3 and ESLint 10.2.0. It is not a package typecheck or an authority runtime test. No user-visible product strings changed; only structural machine codes and this guide were added, so no locale source edit is required.

Self-review checks scope in every SQL join, separate source kinds, original debtor/issuer references, included-reversal eligibility, exact money-engine reuse, sequence/knowledge/effective fences, cursor filter identity, bounded materialisation, protected failure diagnostics, same-original success/error delivery and truthful native/dispute coverage. No Prisma, ledger/access/rules contract, effect writer, central gate, root/package/Turbo configuration, UI, release audit or acceptance file changed.

Unexecuted: package/Turbo tests and typechecks, PostgreSQL statements and transaction behavior, Prisma generation, any server/browser/native flow, PDFs, builds, installs and release checks. No UI changed, so there is no screenshot or native-build claim. The parent must exercise the real exported interfaces at the integrated revision and later wire/verify the actual user doorways before calling any product capability complete.
