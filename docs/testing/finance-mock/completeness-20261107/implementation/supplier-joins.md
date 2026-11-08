# Supplier identity and receipt joins

Supplier associations now commit as IDs on the owning receipt. Names remain
document text; editing a name never looks up or silently assigns an identity.
The existing supplier records own profiles, defaults and merge aliases. Receipt
membership and totals read `records.receipts.byId`; no second receipt store,
financial API or identity authority was added.

## Scope and finding disposition

| Prior IDs | Scoped implementation |
| --- | --- |
| C17-003, supplier overlap of 01-001 | Deleted and duplicate receipts are excluded by receipt ID. The retained email copy and Harbour remain independent of OfficeLab deletion. The foundation's Harbour retirement fix is preserved and regression-tested. |
| C17-005, supplier overlap of 01-003 | Supplier document rows, original-currency totals, saved corrections and Ready doorways read canonical, nondeleted receipt records. The pending email copy is excluded; a confirmed canonical email copy replaces the first upload in membership and totals. CN-1082 remains the separate existing business credit. |
| C17-006 | The merge chooser carries retained/source IDs, reviews the retained profile, commits an alias once and resolves every ownership read through `selectSupplier`. Either OfficeLab identity can be retained. Keep separate and Back discard the merge draft. Cold confirmation returns to review. |
| C17-007 | Category ID, currency and tax defaults commit separately from receipts. New manual and unassigned uploaded drafts consume them on first supplier selection; classified saved documents change only through explicit Use supplier defaults and receipt Save. Archived categories use the settings replacement selector. Saved tax treatment seeds new line suggestions. |
| C17-009, supplier portion of 04-004 | Picker search has a real empty result and Clear recovery. Selection and supplier creation return an ID to the explicit owning receipt draft and route. Picker Back, supplier Cancel and receipt Cancel preserve the saved association and other drafts. The legacy no-match search field uses the supplier list query. |
| C17-004, retained foundation with scoped repairs | New/Edit profiles still validate and save all four fields. Cancel returns to the invoking supplier or picker. The empty-state route reads the created supplier. Same-name suppliers remain distinct IDs. |

C17-009's customer/Clients portion is outside this supplier assignment. Payment
allocation/deletion policy (C17-001/002/008/010 and cash overlaps), reports/home
aggregates, compact-task/dialog layout (L17-002), shared table/control layout and
the final benchmark/accountant review remain coordinator or other-worker work.
No unrelated delivery item is closed here; `delivery.md` and historical probes
are unchanged.

## Contracts and integration

- `ReceiptFields.supplierId` is the committed association; an empty ID means
  unassociated extracted/manual text. `taxTreatment` is the saved suggestion.
  Both participate in the existing receipt draft/checkpoint. Typing a different
  supplier name clears its pending association. Save validates an existing ID
  and stores its retained canonical ID; Cancel restores the saved fields.
- `Supplier.categoryId` references the existing settings category collection.
  `BusinessRecords.supplierPicker = { receiptId, returnRoute }` owns the picker
  handoff. `supplierMerge = { sourceId, targetId }` is the reviewed merge draft.
  Existing business fields/reducers are retained.
- `selectSupplier(session, id)` resolves `mergedInto` aliases with cycle
  protection. Raw profiles remain in the same supplier collection as history.
  A merge changes ownership reads, not historical receipt text, money, source
  bytes or an unrelated supplier. Replaying completion leaves the records equal.
  `supplierAliases(session, id)` supplies former identities to profile/list
  readback and picker search; retaining an old search does not hide the owner.
- `supplierDocuments(session, supplierId)` reads the one receipt collection and
  canonical owner. `supplierDocumentTotals` returns minor units by original
  currency, preserving unknown totals and the separate GBP credit. These are
  document totals, never cash balances. `supplierDefaults` uses the existing
  active/replacement-category selector and saved team tax preference.
  List, profile, picker, merge preview and default-field category labels use
  that same selector, so an archived category cannot masquerade as active.
- `chooseReceiptSupplier(session, receiptId, supplierId, useDefaults?)` writes
  only that receipt's pending values. It refuses deleted receipts. New drafts,
  including untouched retained uploads without a supplier, use saved defaults;
  previously saved or reviewed documents require the explicit defaults action.
  The category suggestion caption follows the pending category in all seven
  locales. The explicit defaults action changes only a draft. Receipt
  Save remains the only receipt commit boundary.

Shared changes to retain during integration:

1. `business-model.ts`: supplier ID/category types, picker/merge tasks and alias
   resolution. `receipt-model.ts`: supplier/tax fields and explicit seed IDs.
2. `receipt-editor.ts`: pending supplier/tax fields, association clearing on text
   edits and canonical-ID validation on Save. `receipt-lines.ts`: new-line tax
   suggestions. `receipt-route.ts`: receipt identity on picker/new/default paths.
3. `business-projection.ts`: delegate supplier list/profile/default/merge reads
   to `supplier-projection.ts`; leave settlement/payable logic intact.
   `business-record.ts`: supplier route retirement/empty-state readback.
   `finance-record-presentation.ts`: compose receipt supplier controls once.
4. `finance-search.ts`: bind `input_2288` to the existing supplier query and
   deduplicate supplier rows by stable ID, preserving identical names.
   `MockFields.tsx`: accept `{ value, label }` select options, retaining existing
   string options. This supplies stable IDs without matching mutable names.
5. Seven `finance.json` catalogs: translated supplier controls, alias readback
   and validation. Imported financial prose/choices retain the allowed English.
6. The existing business/receipt tests now assert canonical selector semantics,
   category IDs, reviewed merge prerequisites, exact deleted receipt identity
   and named receipt fields. Surviving `office-email` must not fail a substring
   assertion intended to retire only `office`.
7. `implementation/business-server.mjs`: optional immutable Git revision for
   baseline-only loading. Ordinary callers retain their own-source fixture.
   Immutable captures disable only their fixture watcher, avoiding a working
   edit resetting the memory router during the base run.

The new owned modules are `supplier-joins.ts`, `supplier-projection.ts`, the
extended `supplier-record.ts`, `finance-session-supplier-joins.test.ts` and the
four `implementation/supplier-joins*.mjs` journey files. No native, backend,
provider, source-inventory, overlay or assistant implementation changed.

## Source and verification

- Exact writable checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-f575735f`.
- Branch: `t3/finance-supplier-joins`.
- Confirmed clean base: `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`, tree
  `df3ae2b01e7d52cd4e78931ad8cc291e26bfbbb1`.
- Maxis, Windows, Node 24.19.0, pnpm 10.22.0; own frozen installation with
  ignored lifecycle scripts, initialized executor submodule, no borrowed
  dependencies or generated declarations. Host load/free RAM were checked.
- Heavy scoped TypeScript/browser jobs use `Local\NessieFinanceVerification`,
  wait in 30-second intervals and release in `finally`. No native build,
  database, API or worker is started. Vite uses checked-free port 6663;
  API placeholder 6662 stays unused. The served fixture checks `@vite/client`.
- Focused Turbo `test:finance-session` passes 144 tests, zero failures/skips,
  including thirteen supplier-join regressions.
  Its exported dummy `DATABASE_URL` establishes **no database coverage**.
  Focused ESLint, strict transition/presentation/search/test TypeScript,
  seven-locale translation lint, navigation checks and source parity passed.
  Final post-change gate/revision receipts are recorded in the handoff below.

Read AGENTS, UI design, Unslop, navigation/overlays/native-shell, the testing
standard, Finance guide, implementation/delivery plan, the supplier layout/code
report, original receipt/business reports and all five integration contracts
and worker reports. The twenty original code audits were not repeated. No
subdelegation, new checkout, PR, merge, watch or ChatterBox use occurred.

## Browser evidence and remaining limits

Evidence root, outside Git:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\supplier-joins`.
`before/results.json` records immutable-base captures loaded through Git/Vite;
the working checkout status is recorded separately from the loaded base SHA.
`after/results.json` records the exercised final revision/tree, viewport,
ordinary route, visible output, saved supplier IDs and receipt drafts.
Only manifest-listed captures are delivery evidence; exploratory failure files
are retained separately from successful manifests.

The owned journey uses installed Chrome headlessly at 1280×900 and 390×900.
It enters the ordinary Finance menu and exercises default Save/Back, invalid
email/Cancel, explicit defaults/discard, new manual defaults/Save, picker
no-match/Clear, Add/invalid/Cancel/Save, committed association/reopen, receipt
Cancel, supplier rename, both retained-owner choices and Keep separate, merge
readback/cash independence, direct canonical-email choice, corrected supplier
document totals, Eurotrain Ready reopening, OfficeLab deletion with Harbour
surviving, and selected-team retirement. Final successful observations and
matched screenshot pairs will be recorded after the clean replay.

This is browser-local fixture verification. Reload and selected-team retirement
reset the session. It proves no live SSO, financial API/provider, OCR, native
install, statutory compliance or readiness to keep real books. Final unified
integration, benchmark comparison and Czech/UK accountant review belong to the
coordinator after these fixes.

## Self-review

- Security/architecture: no server authority or credentials; one receipt store,
  explicit supplier references, bounded alias resolution and existing team
  retirement. File sources and their callback fences were not changed.
- Brief: changes stay in supplier joins and small shared wiring. Cash allocation,
  ledger deletion, aggregate reports and overlay layout remain outside scope.
- UI/communication: existing primitives, routing, Help and assistant are reused;
  no banner, catalogue, reset, extra navigation or assistant was introduced.
  New controls/errors/readback copy have all seven translations.
- Verification: assertions inspect saved IDs and drafts as well as ordinary
  rendered output. Browser completion and final revision evidence remain pending
  until the serialized replay succeeds; static checks are not substituted for it.
