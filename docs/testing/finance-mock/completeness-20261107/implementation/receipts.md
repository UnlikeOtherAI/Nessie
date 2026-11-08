# Receipt record implementation — 7 November 2026

Receipt editors, decisions and capture now use browser-local records keyed by
receipt ID. Saved fields, drafts, source identities, lines, review status and
movement references belong to that record. The former `records.office` and
`records.receiptLines` stores were removed rather than mirrored.

## Ownership and source

- Worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-915ca546`.
- Branch: `t3/finance-receipt-record-repair`.
- Confirmed clean starting HEAD:
  `a7fc3f39f6b78f5c4f119d01f241f4ca16827b98`, the required integration base.
- Implemented without subdelegation or another checkout. No primary, sibling,
  benchmark or parent worktree was written. No PR, merge or watch was requested.
- Historical code-round-2 probes remain pinned to `2b95de5b`; none was rewritten.
- Headless acceptance exercised the clean implementation revision
  `82d25e80f19dafee11cdff87b7c8e273c41d8d12`; follow-ups bind the source handoff
  and keep Harbour's generic evidence viewer independent of OfficeLab deletion.
  Final revision is also recorded
  in external `browser-results.json` and the delivery response.

Read AGENTS, UI design, Unslop, navigation/overlays/native-shell, testing,
focused gates, Finance mock and implementation ownership contracts, the receipt
code comparisons and prior receipt/layout evidence. No ChatterBox tools were
exposed. Shared guide, README and delivery-ledger edits remain coordinator-owned.

## Implemented behavior and findings

| Finding | Implemented result |
| --- | --- |
| C02-001; C07-001; 01-003 | Ten-field review, reviewed and linked editors save to the same receipt. Cancel discards that receipt's draft. Ready facts, queues, list rows and history use committed values and the owning currency. |
| C02-002 | Manual Save creates a distinct receipt with all offered fields and reason. Unknown amounts remain blank and zero remains zero. Repeated Save does not create another record. The ordinary list reopens it. |
| C02-003 | Bulk actions read selected stable IDs and the chosen category. Empty selection is refused. Results retain updated/unchanged IDs and the selected category; Harbour is untouched when unselected. The authored Eurotrain conflict applies only when selected. |
| C02-004 | Applied supplier/date/type/source/currency/category filters control the shared receipt dataset and pagination. Reversed dates are refused; Clear removes the applied scope. |
| C02-005; C03-002 | Ready validates supported finite decimal amounts, currency precision, net/tax/total arithmetic and line agreement. Invalid drafts remain editable with translated field errors; errors reflect the current submitted values. |
| C02-006; C04-005 | Receipt linking and linked-entry opening choose the retained movement ID and replace an unrelated imported movement selection. Linking creates no cash movement. |
| C02-007 | Cancel restores only the current receipt. Dirty header Back/Leave uses the shared Dialog for Save/Discard/Keep editing. Other navigation retains the record-scoped draft. Generic receipt routes retain `?receipt=<id>` so Back and later editing restore the original identity. |
| C02-008; C04-009; C07-005; 01-001 | Deletion retires that receipt's fields, lines, drafts and source access, unlinks its movement reference and removes impossible comparison edges. Surviving email evidence and Harbour remain. Cash is not deleted. |
| C03-001/003/004 | EUR, JPY and KWD edits commit to separate records. Ordinary receipt rows/search reach them. Ready reopening stays Ready; an explicit translated Edit receipt doorway supports correction. Precision errors appear in the actual form. |
| C03-005/006/007/008/009; 01-007 | Paper and added lines have IDs, shared editing/removal/cancel paths and per-receipt drafts. Quantity/price/net validation rejects nonfinite and excessive-precision values. Totals use the receipt currency. Unknown and reverse-charge tax remain unresolved; Ready is blocked rather than inventing a tax rule. |
| C04-001/002/003; 01-002 | Continue stages canonical selection; Confirm commits it once. Canonical/alternate identity drives rows, retained movement reference and reopening. Separation retains the submitted reason independently of later typing. |
| C04-004/007; 01-005 | Conflict selection merges only the chosen field into the existing draft. An unresolved choice cannot continue. A selected conflict becomes resolved only after Save, and Discard restores its open decision. Saved history records the actual category and amounts. Receipt/movement facts remain separate. |
| C04-008 | The finite local delivery outcome retains its receipt, reviewed version, submitted values and reference. Repeating checks the same outcome and return respects the actual movement association. No provider request occurs. |
| C05-002 | Internet's offered fields commit, validate and appear in its ordinary Ready readback. |
| C05-006/007 | Damaged retry Back returns to Problems; stage-aware reopening avoids stale Failed/Ready downgrades. Resolved/deleted OfficeLab conflicts retire their Problems doorway. |
| C06-001/003 | Damaged, locked manual and locked extracted forms consume their inputs. Review/Ready readback retains corrections. Manual locked review remains distinct from an unlocked-source path; the encrypted original is not represented as unlocked. |
| C06-004/005/007; 01-004 | Accepting a capture retains source/page IDs and order before review. Processing has an ordinary Check outcome action. A changed source invalidates Ready; repeating the same accepted source is idempotent. Completion returns to the ordinary Ready surface with editing/history/link actions. |
| C07-002 | New-transaction evidence choices stay in a separate typed draft and do not change a saved movement's receipt association. Existing unlink preserves the original. |

This is receipt-domain acceptance, not blanket closure of every layout or
cross-domain finding. Imported financial copy remains English; new Nessie
controls/errors have all seven locale entries.

## Contracts for dependent domains

`FinanceRecords.receipts` is the sole receipt authority. Its `byId` records hold
committed `ReceiptFields`, status, source/page references, stable line IDs,
review method, revision/history and an optional `movementId`. `drafts[id]` and
`lineEditors[id]` retain editable values without changing saved readback.
Duplicate and conflict decisions are staged separately from their committed
outcomes. These are in-memory values retired with the existing team generation.

Use these exports rather than new OfficeLab flags or another receipt store:

- `getReceipt(session, receiptId)`, `receiptMovementId(session, receiptId)` and
  `receiptsForMovement(session, movementId)` from `receipt-model.ts`.
- `associateReceiptMovement(session, receiptId, movementId | undefined)` changes
  only evidence association. New cash belongs to `FinanceMovement` and
  `additionalLedgerMovement`; receipt storage never copies a cash balance.
- `receiptSourceAvailable(session, receiptId, sourceId?)` applies retention and
  deletion before source access. Capture sources retain page identity/order.
- `sourceTask: {receiptId, mode: 'attach' | 'replace', returnRoute}` carries the
  exact manual/replacement origin to the file-handling tranche, including while
  the manual record is being saved. It is not an uploaded-byte store.
- `receiptForScreen`, `receiptFieldValues`, `editReceiptField` and
  `commitReceipt` supply the existing renderer/editor contract.
- `withReceiptRoute` and `receiptNavigationPath` retain explicit identity in the
  existing router/Back ledger; they do not add a router or navigation framework.
- `movementTask` contains `{receiptId, mode, returnRoute, evidenceReceiptId?}`.
  Receipt Create/Search initializes it. The ledger tranche must consume it
  when committing or cancelling its transaction draft. Create cash once through
  `additionalLedgerMovement`, associate the retained movement ID, then retire
  the task. An absent `evidenceReceiptId` means the person unlinked draft evidence.

## Remaining integration dependencies

- **C02-009 / C04-006:** transaction creation and pick-existing semantics remain
  ledger-owned. The receipt task/reference contract is supplied; this branch
  does not claim that the existing transaction Save creates a retained movement.
- **C06-006:** later corrections to reconciled cash are ledger-owned. No
  `ledger-record`, `business-record` or `report-record` implementation was edited.
- **C05-001/003/004/005, C06-002 and C07-003/004:** intake rules, selected File/Blob
  handling, replacements, uploaded-source bytes and missing-original/download
  recovery remain dependent work. Manual Attach original still needs that
  tranche to consume `sourceTask.receiptId`. This branch does not
  claim that a selected filename is retained uploaded bytes.
- Ledger deletion/reassignment and business evidence consumers must use the
  typed association selectors/mutation above. The final integrated journey
  still needs to verify those domains' creation/deletion/cancel outcomes.
- Earlier compact-dialog/layout findings are not globally closed by this
  record repair. Coordinator owns final screenshot pairing and integration audit.

## Shared edits to combine

- `finance-records.ts`: replace `office`/`receiptLines` with initialized
  `receipts: ReceiptDomain`; other domain fields are unchanged.
- `FinanceMockScreen.tsx`: route-scoped session/commands, typed receipt/line
  field updates, source selection, derived authored visibility and receipt Dialog.
- `FinancePage.tsx`: read the receipt query and resolve the scoped record.
- `finance-search.ts`: apply the committed receipt filter to the existing
  combined dataset before shared pagination.
- `MockFields.tsx`: dynamic error keys; remove hard-coded receipt error IDs.
- `MockNodes.tsx`: optional translated label/text keys on the same controls.
- Seven `finance.json` catalogues: receipt controls and validation.
- Existing `finance-session.test.ts`: migrate three receipt-store assertions to
  the new model. Historical pinned probes remain unchanged.

## Verification

Maxis, Windows 11, Node v24.19.0, this isolated worktree and its own dependencies.
Installed with `pnpm install --frozen-lockfile --ignore-scripts --prefer-offline`;
initialized its executor submodule. The fixture needed executor-protocol output;
its focused Turbo dependency build restored a matching cached artifact locally.
No admin bundle, full project build/typecheck, API/worker/DB or native build ran.

- `DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/finance_pure pnpm exec turbo
  run test:finance-session --filter=@nessie/admin --concurrency=2`: **52 pass**,
  zero failures/skips. This is a pure local gate with **no database coverage**.
- Focused ESLint over all changed code/tests: passed. Receipt-module TypeScript
  diagnostics: zero; this was not the full admin/project typecheck.
- `pnpm lint:translations`: all seven locales pass.
- `node admin/scripts/finance-mock-source.mjs --check`: 547 desktop and 547 phone
  screens retained; routes resolve. Generated inventory was not edited.
- `pnpm lint:navigation-surfaces`: passed, including seven root regression cases.
- Headless local Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`,
  own API/admin ports 6650/6651, `NESSIE_UI_CATALOG_E2E_FIXTURE=1`:
  `node admin/e2e/finance-mock/implementation/receipts.mjs`.
  **40 captured states at 1280/390**, entered through the fixture Finance menu.
  Main, invalid, cancel, dirty Back, reopen, manual, EUR/JPY/KWD, duplicate,
  line/totals/remove, capture/order/source, scoped delete/Harbour, filters, bulk,
  damaged/locked manual and local-delivery flows passed. No page errors,
  horizontal document overflow or financial/API requests were observed.
- The journey verified HTTP success and `@vite/client`, started/stopped only
  its own Vite server and browser, and left port 6651 closed after completion.
  Screenshots and logs are outside Git at
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\implementation\receipts`.

No live SSO, backend/provider/native behavior, actual camera/OCR, uploaded-byte
retention or statutory/accountant readiness is claimed. The local delivery
outcome is finite authored state, not evidence of a Xero bill being created.
