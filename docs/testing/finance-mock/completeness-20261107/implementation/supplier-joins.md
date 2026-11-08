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
| C17-007 | Category ID, currency and tax defaults commit separately from receipts. New manual and untouched unassigned uploaded drafts consume them on first supplier selection; previously saved/reviewed documents change only through explicit Use supplier defaults and receipt Save. Archived categories use the settings replacement selector. Saved tax treatment seeds new line suggestions. |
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
- Clean acceptance revision: `2a2ae1e8508d0b98336573e6728e9abf4c5d3c3b`,
  tree `1f56d6847319e4fa95911cc42686bd6f24c688ad`. The final report-only
  commit does not change the exercised product, tests or journey. Its exact
  head/tree and source-equality receipt are in external `delivery.json`.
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
  seven-locale translation lint, navigation checks (seven cases) and source
  parity (547 desktop/547 phone routes) passed. All 21 changed code files are
  at most 500 lines; `git diff --check` passes and no screenshots are tracked.
  `gates.json` records the commands, revision and logs. No full admin
  typecheck/build, native check, provider integration or database suite ran.

Reproduce the owned checks from this worktree:

```powershell
$env:DATABASE_URL='postgresql://unused:unused@127.0.0.1:1/finance_pure_tests'
pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=1
pnpm lint:translations
pnpm lint:navigation-surfaces
node admin/scripts/finance-mock-source.mjs --check
```

The strict check covers `finance-transition.ts`,
`finance-record-presentation.ts`, `finance-search.ts` and the supplier-join,
business and receipt session tests with their transitive pure modules; it uses
`--strict --noEmit --target ES2022 --module esnext --moduleResolution bundler
--skipLibCheck --esModuleInterop --resolveJsonModule --types node` and a 5 GiB
heap. Scoped ESLint covers the changed code paths listed in `gates.json`.
For the journey set `NESSIE_ADMIN_PORT=6663`, `NESSIE_API_PORT=6662`,
`CHROMIUM_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe` and
`FINANCE_EVIDENCE_DIR` outside Git, then run
`node admin/e2e/finance-mock/implementation/supplier-joins.mjs` under the
verification mutex. `FINANCE_SUPPLIER_BASE=1` loads the immutable base instead.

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
The final replay finished on 8 November 2026 at 02:56:42 UTC using Chrome
156.0.8078.80 on Maxis and `http://127.0.0.1:6663`. It records **50 After
states**, 25 at each viewport, **zero page errors**, **zero `/api/` requests**
and no horizontal document overflow. The immutable base produced 38 captures.
`pairs.json` has 38 matching base/final pairs and 12 new-state entries with
explicit reasons (six new states at both widths), absolute image paths and
SHA-256 hashes. Its two initial `supplier-defaults` captures are marked
`includeInPr: false` because that state is visually unchanged. Use the changed
archived-category state instead. The coordinator must embed eligible pairs
side by side in its unified PR; this worker creates no PR.
Only manifest-listed captures are delivery evidence; exploratory failure files
are excluded from successful manifests. Early harness failures involved table
row locators, route readiness, the phone menu transition and the warning
notice's missing authored-node attribute. The final replay uses ordinary
accessible rows/buttons and visible warning text and passes from a clean tree.

The owned journey uses installed Chrome headlessly at 1280×900 and 390×900.
It enters the ordinary Finance menu and exercises default Save/Back, invalid
email/Cancel, explicit defaults/discard, new manual defaults/Save, real PNG
upload/defaults/Save with unchanged source ID and size, picker
no-match/Clear, Add/invalid/Cancel/Save, committed association/reopen, receipt
Cancel, supplier rename, both retained-owner choices and Keep separate, merge
readback/cash independence, direct canonical-email choice, corrected supplier
document totals, Eurotrain Ready reopening, OfficeLab deletion with Harbour
surviving, and selected-team retirement. Model assertions establish the actual
saved/pending supplier IDs, not just names or currency strings:

- Creating Paper House in the OfficeLab receipt picker returns `supplier-1`
  to the OfficeLab draft with its unsaved reference intact. The saved supplier
  remains `office` until receipt commit. Reviewed-editor Cancel restores the
  saved association. Two renamed-identically suppliers remain two list rows
  and expose different emails in the picker.
- Saved Travel/EUR/Exempt defaults populate new manual and untouched uploaded
  drafts. The uploaded receipt has no saved supplier ID before Save; afterwards
  it has `office`, while its original source identity and size are unchanged.
  Existing reviewed/saved documents keep their classifications unless the
  explicit defaults action is used. Discard restores their saved values.
- Retaining `office-duplicate` aliases `office` to it, keeps OfficeLab document
  snapshots and cash unchanged, and shows OfficeLab as an alias. Retaining
  `office` preserves its email. Both alias queries find only the retained owner.
  Keep separate and merge Back preserve both identities; unit replay is equal.
- Choosing the canonical email copy yields only `receipt-open:office-email`
  on the supplier profile. A saved £150 receipt shows £138 after the separate
  £12 credit; changing its type to Credit note shows -£162. EUR documents stay
  separate from GBP totals. Unknown/unsafe amounts stay unknown. Deleting the
  OfficeLab receipt leaves Harbour's own Ready doorway usable.
- Archiving Office supplies with Travel as replacement changes new/default
  suggestions to Travel and keeps historical Office supplies values. Team
  retirement removes supplier picker/merge tasks and receipt drafts.

Actual images were inspected, including profile/merge facts, both picker
outcomes, same-name rows, committed created-supplier membership, canonical
email membership, corrected/credit totals, archived defaults and the manual
and uploaded default flows. The final phone merge facts and saved receipt
title are readable. The earlier exploratory title clipping is absent in the
settled final `after/manual-saved-defaults-390.png`; no shared-chrome fix or
unrelated layout approval is claimed.

Representative before/after files are `supplier-canonical-email-{1280,390}.png`,
`supplier-same-name-list-{1280,390}.png`,
`uploaded-receipt-defaults-{1280,390}.png` and
`archived-category-default-{1280,390}.png` under the `before/` and `after/`
directories above. New-state examples are `after/receipt-explicit-defaults-*`,
`after/picker-same-name-identity-*` and `after/supplier-merge-chosen-owner-*`;
the manifest states why their exact prior equivalent is unavailable.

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
  New controls/errors, alias copy and the corrected category suggestion have
  all seven translations. Imported financial prose retains the allowed English.
- Verification: assertions inspect saved IDs and drafts as well as ordinary
  rendered output. The final serialized browser and strict-type checks pass
  on the exact clean acceptance revision; screenshots were inspected. Shared
  UI primitives, all unrelated domain reducers and generated authored inventory
  remain intact. No historical audit probe or root delivery ledger was edited.

## Pushed implementation history

Every commit was pushed immediately to `origin/t3/finance-supplier-joins`:

| Commit | Change |
| --- | --- |
| `347594f1295316ca0ee29049df14a4c2ad75f4f7` | Supplier IDs, joins, picker/default/merge implementation and regressions |
| `2a6b1bc9dedcf1f9bdc8d21ee23e5b0f32b9bb4a` | Default labels resolve category IDs |
| `0b19b9a78bdd64aebddd0b8e2764b8bab353f0ff` | Await supplier detail before journey readback |
| `90a8878941836959d44ca4e35788ec7144d2da25` | Await the phone menu doorway |
| `bdbdfaf494d2ef05a076c972c102c69f2e367a80` | Alias-aware list and picker search |
| `296285dce05920caf37813bb3148cb0cc0590141` | Settled phone field captures |
| `4b89fa1ef76ead86c798d8ed3688085d802321aa` | Defaults for untouched uploaded sources and real-upload journey |
| `da7314a824f82228253e0c25d5a35939517220a0` | Saved/reviewed guard, current category caption, bounded credit total |
| `5e21b0f3b750e63b2f1ade11d93a955f0629aa15` | Warning locator adjustment, superseded by the next test commit |
| `2a2ae1e8508d0b98336573e6728e9abf4c5d3c3b` | Final visible-warning locator; exercised acceptance revision |

The final report-only commit and complete commit list are recorded with the
remote branch head in external `delivery.json`. Preserve this worktree/branch
for coordinator integration; cleanup and the unified PR belong to the root.
