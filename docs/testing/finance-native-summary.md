# Native Finance home and client summaries

Section 13 of [wave three](../plans/2026-11-07-clients-finance/native-wave3.md) owns this surface. Source work is not product acceptance. No financial write, bank execution, customer delivery, legal issue or agent-output capability is enabled by these components.

## Home and doorways

The owning surface is /finance (also /finance/live). It renders the same home on phones and desktop; it no longer becomes an unreachable home link inside its own phone menu. The Finance menu and home expose current-policy issuer, invoice, credit and recorded-settlement destinations. Drafts remain independent. Demo records remain under the explicitly labelled demo menu.

The existing business/person Clients Finance section and /finance/live/clients exact-reference screen reuse FinanceNativeSummary. They pass the complete stable FinanceClientRef and explicitly filter by reviewed_association. This filter changes presentation, never the original economic debtor. Current CRM identity is read separately and cannot relabel historical commercial evidence. When CRM refuses an exact saved reference, retained native records remain independently readable through Finance authority. If Clients cannot obtain an exact reference, it offers View all Finance records without placing team amounts under that client.

The route filter is ?client=<JSON FinanceClientRef>. Missing means the selected team's authorised population. Present-but-invalid, duplicate or foreign-team filters refuse before native reads; they never broaden to team scope. No ambient project filter exists. Back uses the existing navigation registry, origin and durable client filter state.

Draft editors have an optional renderIssueAction(record: FinanceDraftRecord) slot. It renders only for a fresh saved server record, with no newer content, pending write, recovery mode or storage error. Document Credit is a slot in the one parameterised invoice/credit reader. Each action owner must still prepare and recheck the exact reviewed source and current authority.

## Recorded amounts and schedule evidence

The facade uses real listDocuments and getInvoiceBalance response shapes. It pins the first read's native ledger, team, sequence, known/effective cutoffs and exact association filter across every page and balance request. It checks document/evidence/association identity, amounts, currency, page exhaustion and stable source identity. Up to ten full 100-row pages are admitted; a larger or incomplete population yields no subtotal. Balance requests run in batches of four. Any failed balance refuses the whole balance summary.

Bigint arithmetic preserves exact amounts per currency, including totals above JavaScript's safe integer range. No FX conversion, Xero data, demo records, unallocated credit or refund is substituted into invoice balances. An exhausted empty population says no native invoices are recorded; it invents no currency or external zero balance.

Contractual schedule output is independently validated against FinanceScheduleOutputSchema, the same population, native source identities and immutable boundary. Exact schedule totals must reconcile to the recorded balances. The existing source components carry dispute coverage; unavailable or incomplete recorded dispute history cannot become zero. Only a fully complete, exact schedule displays dated totals. Missing schedule authority, calendar evidence or coverage preserves recorded balances while withholding the schedule. Learned forecasts remain unavailable.

The shared Finance page lease retires data and callbacks after focus/visibility, principal, team or permission changes. Every batch checks the original context lease before continuing. There is no persistent financial cache or durable identity copy.

## Integration contracts

The implementation follows committed document UI 2c97fcd8f5a8197292d2edb2507011ea1b3a7d1c and strict API transport c2b97b58c2e65f326490465ae029c55df7eb93eb. Their shared modules are absent at the pinned worker base and must be integrated before package checks. This worker does not copy their source or edit their ownership areas.

createFinanceNativeDocumentsHttpReader implements the actual FinanceNativeDocumentsReader interface:

- listDocuments calls POST /api/finance/native/invoices/query or /credits/query with the strict snapshot/filter/limit/cursor body. It strips the UI kind from that body; the route selects kind.
- getDocument calls GET /invoices/:documentId or /credits/:documentId with a flat strict snapshot query.
- getInvoiceBalance calls GET /invoices/:documentId/balance with a flat strict snapshot query.
- getSourceCapacity calls POST /allocations/query with the actual source-capacity body.
- getOperation requires an explicit parent-bound port. Owner 10 requests an operation id and expects a receipt, snapshot and absence marker. The landed API recovery route accepts the original key and action and returns core recovery. These identifiers and response contracts differ. No operation id is substituted for a key, no endpoint is invented, and no null absence receipt is fabricated. Missing binding is explicitly unavailable.

FinanceNativeDocumentInventory receives reader, kind, snapshot, exact filter and filterContext. FinanceNativeDocumentPage receives reader, kind, documentId, snapshot, optional authenticated artifacts and renderActions. Its callback receives the real document, snapshot and canUse. The Credit action uses that invoice id, ledger id and current lease. Historical snapshot URL fields use owner 10's throughSequence, knownThrough and effectiveThrough convention. Duplicate or malformed boundaries refuse before native document reads.

FinanceNativeIssueDoorway obtains the selected-team ledger from current strict context and passes ledgerId and draftId to owner 11. The document Credit slot passes ledgerId and invoiceId. Exact reviewed-facts preparation, immutable attempts, current authority and all legal refusal/recovery remain in the action owner. A missing ledger never becomes a made-up id.

The parent binds FinanceNativeIntegrationProvider around the shared Finance and Clients surfaces. Its exported FinanceNativeIntegrationPorts has:

- issuer: actual ComponentProps of FinanceNativeIssuerPage.
- issueGateway and creditGateway: the exact gateway prop types of owner 11's actions.
- documentOperation and documentArtifacts: owner 10's actual operation-reader and authenticated artifact interfaces.
- schedule: NativeSummaryTransport.getSchedule, receiving the pinned snapshot and exact reviewed-association filter and returning admitted actual output/coverage plus disputePrefix (actual FinanceNativeDisputePrefix, or explicit null when unavailable). Complete dispute components require that same-prefix, same-invoice/evidence/currency proof and the actual projection event identities; a complete flag alone refuses. There is no schedule HTTP request in this source.
- settlementInventory({ledgerId,filter}) and settlementPage({ledgerId,settlementId}): factories returning the actual ComponentProps of owner 12's exports. These avoid guessed bare props while root binds its gateways. Missing issuer/settlement bindings show the explicit unavailable state.

The home reads FinanceNativeTransportContextSchema directly: selected organisation/team, ledger reference or null, independent admittedActions, effects: unavailable and customerAvailability: not_asserted. Null ledger with no admitted action is an access state, never an assertion that no ledger exists. Current policy does not imply legal or output readiness.

The summary uses POST /invoices/query and GET /invoices/:documentId/balance with the same actual strict transport schemas. Schedule/calendar and issuer-series inventory are parent-owned additions; none is synthesized here. No GET inventory endpoint, schedule endpoint or default calendar/tzdb exists in this source.

The dispute seam is ac93f79400e7a9812bada8c33152ba0575176559: readFinanceNativeDisputePrefix(tx,point,invoiceIds) must execute inside the same admitted native snapshot and exact population; financeNativeDisputeScheduleProjection supplies derived events and the recorded-native coverage component. Parent integration must preserve external and unrecorded disputes as not_assessed and keep a missing protocol/history unavailable. A source module alone cannot flip coverage to complete. Native policies, legal/retention admission, artifacts and protected output stay independently gated.

Root owns shared package/subpath/Turbo wiring and locale registration. Register financeNativeSummary in namespaces.ts and import/map its JSON in all seven locale catalog.ts files. All seven owned catalogs are present. Register separate render-free unit and local-only UI/e2e tasks in the focused catalog. Never select UI rendering in CI.

## Authored evaluations and parent execution

- admin/test/finance-native-summary.test.ts: exact multi-currency arithmetic, complete versus missing disputes, exact client links, route classification, snapshot/filter/evidence mismatch, incomplete pages, bounded pagination, permission retirement and complete empty history.
- admin/test/finance-native-summary-ui.test.tsx with its owned fixture: home/client read-only doorways, real amount rendering, missing/complete schedule, denial, empty/unconfigured state, failed-balance refusal and held-response retirement. This is local-only.
- admin/e2e/finance-native-summary/run.mjs: real router at 1280 and 390 pixels, empty/unconfigured/denied/unavailable home, actual invoice/client doorways, all seven languages at phone zoom, no demo fallback, and external screenshot/evidence output. Set FINANCE_NATIVE_SUMMARY_SHOTS_DIR outside every checkout. This is local-only.
- Existing clients-finance unit/UI/browser fixtures now explicitly refuse native transport instead of returning an unrelated CRM object; their unavailable wording reflects the independent native summary.

On reserved Maxis, after sibling/transport/locale wiring, run the focused package tests through Turbo with DATABASE_URL exported and TZ=UTC. Run UI suites only locally and headless; the authored e2e script is invoked with node from its normal admin package command. Exercise rich invoice/credit/settlement data through the integrated real service and inspect balances, complete and incomplete dispute schedules, stale policy, team switch and saved-draft Issue/document Credit refusal/recovery. Compare the actual base and final UI at matching viewport/theme/state and attach screenshots to the parent PR, never to Git.

## Worker verification and self-review

The worker verified the clean tool-prepared worktree at exact base 37660de36560fa645cba1f03c2a42e2455a7389d before editing. Only section-13 source, tests, fixtures, translations and this guide are owned. No dependency install, build, Turbo, generation, database, server, browser, native or SSH workload runs on Minis for this tranche.

Authored package, database, UI and browser suites are UNEXECUTED here. Rendered layout, screenshots, route integration with sibling modules, API-contract compatibility and locale registration remain parent-owned checks. Final bounded TypeScript syntax checks passed for 24 TS/TSX files; node --check passed for four MJS files. The exact repository ESLint configuration passed all 28 scoped code files with zero errors or warnings. A separate JSON check confirmed 39 nonempty leaf keys with matching placeholders in all seven catalogs. git diff --check passed. These checks used existing read-only tool dependencies from the primary checkout; no worktree install or package execution occurred. Full translation lint remains pending central catalog registration. No board acceptance, legal enablement or central acceptance box is claimed.

Self-review checked selected-team boundaries, exact filter preservation under CRM refusal, independent grants, all-or-nothing totals, bigint formatting, immutable debtor versus association, no synthetic zero-dispute coverage, no external writes and source-lease retirement. Remaining interface uncertainty is documented above for explicit parent reconciliation.

## Connected source integration

FinancePage and the reused ClientFinanceContext now share ConnectedFinanceNativeProvider.
It constructs the actual issuer gateway with GET /api/finance/native/series and the actual
settlement API adapter/provider. No constructor performs I/O; selected-team admission and
retirement stay in the owning readers. Settlement effects still follow the canonical
unavailable context and no selector omission becomes an effect grant.

The document reader now calls GET /api/finance/native/operation-ids/:operationId with the
exact flat snapshot query. This is a new real operation-ID read endpoint, separate from
key/action recovery. The service resolves the immutable operation in the selected ledger
and uses only that operation action resource's current view permission. Missing operation
identities refuse; a known operation outside the requested prefix returns the precise
no_committed_receipt_in_snapshot observation. That observation never authorizes a new key.

The series inventory is canonical and finite at 100 rows; a larger population refuses
rather than claiming completeness. Artifacts, legal finalization and schedule composition
remain independently withheld until their actual chain is verified. Added transport DB
cases cover operation/key distinction, exact snapshot absence and independent issuer view.
These additions have source checks only until the updated Maxis run executes them.

Settlement route composition passes its own strict economic_debtor filter type, with
the existing original-debtor explanation on that page. It does not reuse the document
summary's reviewed_association filter. The generic client URL chooses no accounting
basis itself; the owning destination keeps its documented immutable-anchor meaning.
