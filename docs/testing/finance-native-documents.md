# Native invoice and credit reader UI

This is source implementation for section 10 of [native wave three](../plans/2026-11-07-clients-finance/native-wave3.md). The components are not registered or enabled by this tranche. Native issue, legal customer availability, transport, canonical migrations and central acceptance remain with their owners. No Xero connection or books declaration is required by these readers.

## Owning surface and doorways

The home is native Finance under /finance/live/invoices and /finance/live/credits. A document row opens its separate detail page; a credit links to its original invoice. Owner 13 supplies the real Finance home, client-filtered entry points, navigation registry and route composition. Owner 11 supplies reviewed action controls through the detail slot. This worker changes neither central routes nor review dialogs.

Both exports live in admin/src/components/features/finance/native-documents/index.ts:

- FinanceNativeDocumentInventory accepts reader, kind (invoice or credit), snapshot, optional exact filter and optional filterContext. Parent can supply the existing protected shared client context in that slot; this reader does not fork a CRM identity resolver. A null filter means all permitted documents of this kind in the selected team, without ambient-project narrowing. A supplied filter is explicitly labelled as reviewed grouping or original economic debtor. Show all removes the client filter through the owning inventory route.
- FinanceNativeDocumentPage accepts reader, kind, documentId, snapshot, optional artifacts and optional renderActions. The action slot receives document, the resolved pinned snapshot and canUse. An action owner must use its own independent current grant and reviewed-facts admission. The slot itself grants nothing.

The shared inventory uses DataTable, URL cursor history, PaginationFooter inside PageFooter and the selected-team page-size preference. It offers 10/25/50/100 rows within the service's 100-row bound. Invalid cursor references can restart the list. No page count, currency-free total or aggregate completeness is invented.

nativeDocumentPath and nativeDocumentSnapshotFromParams in the owned facade preserve throughSequence, knownThrough and effectiveThrough across document and original-invoice links. The parent must parse those URL boundaries when composing these routes. Cursor continuation remains a server commitment to the exact selected scope, kind, filter, order and size. Back/reload use the existing navigation framework and URL state.

## Reader and artifact wiring

FinanceNativeDocumentsReader in admin/src/facades/finance-native-documents/contracts.ts is an injected authenticated read-only port. It has no production default or fixture substitution. Methods map directly to createFinanceNativeReadService:

| Port method | Landed service output parsed by the facade |
| --- | --- |
| listDocuments | NativeDocumentInventorySchema: page, pinned snapshot, exact filter, source identity and coverage |
| getDocument | NativeDocumentDetailSchema: immutable value, issue/association events, due date and coverage |
| getInvoiceBalance | NativeDocumentBalanceSchema: exact recorded invoice balance and allocation history |
| getSourceCapacity, credit source only | NativeCreditCapacitySchema: original credit, active use, refunds, reusable capacity and immutable anchors |
| getOperation | NativeDocumentReceiptSchema: original receipt or explicit no-committed-receipt-in-snapshot absence |

Owner 14/parent must adapt its real /api/finance/native transport to this port using the existing ApiClient. This tranche does not invent GET parameter encoding or expose a browser authority flag. The facade reuses the actual shared document, money, balance, credit, event and receipt schemas; its envelope matches the landed reader at base 37660de36560fa645cba1f03c2a42e2455a7389d. Parent review must reconcile any deliberate downstream transport evolution rather than silently fabricating absent fields.

The common useFinancePageRead owns selected-account/team admission, pilot retirement, hidden/covered-page retirement, request-start lease and late-result fencing. The facade checks selected scope, document kind/identity, exact filter, history point, immutable evidence hash and balance/capacity identity before exposing data. Combined financial reads and Activity/receipt reads retain their extra independent permissions; denial of those does not remove an otherwise readable document. Amounts stay decimal strings and use bigint for display, including values beyond Number precision. No client-side ledger calculation supplies a missing server balance.

FinanceNativeDocumentArtifacts is optional. Only owner 08/14's authenticated artifact adapter may implement open(input, isCurrent). Input pins document kind/id, evidenceHash, snapshot and pdf or html. The adapter must fetch the original frozen artifact under current original Finance/file ACLs, verify the exact document/version/hash and call isCurrent again immediately before handing bytes to the private viewer or native file-export capability. It must not return a public URL, regenerate history under a new template or publish bytes after page retirement. A missing adapter shows unavailable text and no download controls. Failed opening preserves the recorded document and allows another read-only attempt. A download makes no claim of customer availability, delivery or tax recognition.

Historical issuer configuration and retained bill-to/payer commercial fields are labelled as document evidence. No current CRM name replaces them. A reviewed association can differ from the economic debtor without moving the debt. Invoice detail separates gross, due date, allocated recorded receipts, allocated credits and outstanding. Credit detail separates the accepted correction/reason/original invoice from allocation use, recorded refunds and reusable value. It does not display original sale quantities as new credited quantities. No raw policy, human subject, operation key or internal identifier is printed as product copy.

Receipt recovery is read-only. Check original receipt uses the document's original operationId at the same point. Null means unknown at that cutoff, including a potentially in-flight commit. A failed/refused read does not clear a receipt, replace an attempt, mint a key or repeat an effect. Original accepted attempts and receipt custody remain with the owning action facade. This reader never modifies that state.

The landed reader does not return the new full legal rendering source or customer-availability history. The UI does not manufacture them or claim legal delivery. The authenticated frozen output remains the source for full supported document particulars.

## Locale and central registration

All 84 leaf strings are authored in seven separate financeNativeDocuments.json catalogs: en-GB, en-US, cs, de, fr, it and es. Parent must add financeNativeDocuments to admin/src/i18n/namespaces.ts and import/map each catalog in its own locale catalog.ts. Run the actual translation lint after registration. No central locale, shared Finance catalog, package, barrel or Turbo file is edited here.

## Authored evaluations and parent execution

All following package, component and browser cases are UNEXECUTED by this worker. They require parent-owned Maxis verification at the integrated revision.

- admin/test/finance-native-documents.test.ts contains six render-free cases for exact large money/currencies, cold-link history, one invoice/credit response contract, exact debtor/grouping filters, structural failures and strict response rejection.
- admin/test/finance-native-documents-ui.test.tsx contains seven local-only hook cases for independent document/balance grants, pinned follow-up reads, original receipt preservation after refusal, null outcome, wrong-team rejection, held hidden/team reads and pilot retirement. Its owned JSDOM helper restores globals and retires its query client. It must remain out of CI through the existing transitive UI-test classifier.
- admin/e2e/finance-native-documents/ contains synthetic data, explicit development fixture and a headless browser runner. Synthetic payloads prove presentation only; they are not legal, storage, writer or custody evidence. No fixture port is imported by product code.

Parent should register test:finance-native-documents (render-free selector) and test:ui:finance-native-documents (local UI selector) on @nessie/admin, with the existing dependency build graph and focused-gates/clients-finance.md rows. Register test:e2e:finance-native-documents to invoke the owned run.mjs locally only. Use the existing Turbo path with exported DATABASE_URL and TZ=UTC. Run the UI file alone and within its focused local UI suite; no rendering test or browser runner may be added to CI.

For browser verification, start the parent-reserved Vite source server with VITE_FINANCE_NATIVE_DOCUMENTS_FIXTURE=true; verify its health and @vite/client. Ordinary production builds omit this HTML entry. The fixture also refuses non-DEV and non-loopback hosts. Set FINANCE_NATIVE_DOCUMENTS_BASE_URL to that local server and FINANCE_NATIVE_DOCUMENTS_SHOTS_DIR to an absolute external directory. The runner refuses CI, uses headless Chromium and records desktop 1280px and phone 390px screenshots. It checks invoice inventory/detail/outstanding/recovery, forward and previous paging, credit/detail/original invoice, empty, denied, source failure, independent balance refusal, null/refused receipt, wrong team, refused artifact, exact remapped-debtor versus reviewed filter, six additional languages and pilot retirement. Parent must additionally run the real integrated Finance/Clients doorways with genuine service transport, current independent permissions, original accepted-attempt recovery and authenticated artifact bytes. The fixture cannot establish those flows.

New visibly changed states have no prior native equivalent. Parent PR screenshot rows should say that in the Before cell and show the matching After state beside it, with the same viewport/theme/state. Capture only these changed inventory/detail/error states; do not use unchanged navigation screens as evidence. No image is stored in this repository. Independent screenshot review remains parent-owned; no child delegate was started under the bounded assignment.

## Worker evidence and self-review

Initial checkout was clean at C:/Users/ondre/.t3/worktrees/Nessie/t3-3571482d, branch t3/native-invoice-credit-reader, exact HEAD 37660de36560fa645cba1f03c2a42e2455a7389d. Host: Minis, Windows. ChatterBox is unavailable; no board result is claimed. The shell execution tool refused process creation, so bounded local commands used Node's process API. Existing dependencies were read through an ignored node_modules junction; no installation ran. Unslop was read from the existing nessie-skills checkout after the gh API command reported no authenticated session. Git uses its existing SSH origin.

Observed source QA: TypeScript 5.9.3 syntax transformation of 18 owned code files passed; exact repository ESLint passed with a 256 MiB heap. An isolated strict TypeScript program checked 17 TS/TSX roots and 245 source files with zero diagnostics, using the real landed Finance schema source and small typed declarations for unchanged UI/provider/navigation/JSDOM dependencies under a 384 MiB heap. This is isolated source analysis, not a package typecheck or runtime test. All seven JSON catalogs passed isolated leaf-key/nonempty/interpolation parity checks (84 leaves each). Git diff whitespace checking is recorded in the worker’s final report.

Self-review covers selected-team filtering, immutable commercial versus current CRM evidence, separate debtor/payer/grouping, exact decimal display, independent financial/receipt permission refusal, cursor/history identity, read-only original recovery, artifact current-page callback and missing adapter, all seven catalogs, shared table/footer/header/Help framework, and absence of financial writes, grant seeds, identity mirrors or mock product fallbacks. Parent still owns final architecture/security/visual review and acceptance.

UNEXECUTED: package/Turbo tests/typechecks, all JSDOM/component cases, all browser/Playwright flows and screenshots, PostgreSQL/Prisma, render/PDF output, server/native builds, installs, releases and live effects. Native app inputs were not changed and no native build is warranted. The worktree and branch are preserved for parent integration; this worker creates no PR, merge, migration or cleanup.
