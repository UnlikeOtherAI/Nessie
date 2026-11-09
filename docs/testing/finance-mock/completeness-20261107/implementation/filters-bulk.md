# Filters, bulk category review and tag decisions

The collection scope now reads committed receipts and canonical ledger selectors.
Filter drafts, applied queries, selected identities and reviewed bulk decisions
have explicit browser-local state. This report concerns C10-001/002/003/006 and
the C02-003/004 joins; it does not close another domain or the delivery ledger.

The final clean replay passed 82 browser states, including canonical receipt
source provenance, matching transfer legs and separately searchable fees.

## Source and ownership

- Prepared and only writable checkout:
  `C:\Users\ondre\.t3\worktrees\Nessie\t3-ff042b63`.
- Branch: `t3/finance-filters-bulk`.
- Confirmed clean starting HEAD and coordinator base:
  `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`.
- Final exercised source revision:
  `63013991c7a3c4b023a23f7c0073b5a90fb091e8`.
- Exact exercised product tree: `4bf07107e4360c2df68c554a7205164068542e53`.
  `delivery/results.json` records empty working status/diff at this revision.
- Source commits, each pushed immediately:
  `aa8164c22c97eea31ef99237558363f926fb57d4`,
  `84bc07e7bdd73ef3d409cb2ab70584f913a90f2e`,
  `e700974f4f2a60bf915fc954bfe9115b8844e6e8`,
  `1b914a69e0269ee0d4a7ba347ed42badaaad4b89`,
  `6ef7b2d61b2b93fc71c6087409e288b20dc73328`,
  `63013991c7a3c4b023a23f7c0073b5a90fb091e8`.
  The later handoff commit changes this report only; its hash/tree are supplied
  in the final handback.
- Maxis, Windows, Node 24.19.0, pnpm 10.22.0; own frozen dependency installation
  and initialized executor pin `18f9051fbad098de9f39a99696b58ff88c334729`.
  No checkout, dependency junction or borrowed `dist` was created.
- Read AGENTS, UI design, fetched Unslop, navigation/overlays/native shell,
  testing, Finance, implementation/integration reports and the relevant original,
  code-round-2 and layout findings. The twenty original audits remain completed;
  no historical probe or benchmark was rewritten or rerun as this task.
- No delegation, PR, merge, watch, native build, database or financial service.
  ChatterBox tools were unavailable and were not used.

## Finding disposition

| Prior ID | Implemented change and scope |
| --- | --- |
| C10-001 | Account, type, category, tags, dates, absolute amount bounds, original currency, missing receipt and reconciliation predicates consume committed canonical movements before count/paging. The existing payee/reference/note/tag Search and authored status checkboxes consume the same canonical records. Amount precision, dates, ranges and unknown options are validated. Paired transfers retain their matching account/currency leg; separate fees remain searchable. The default returns OfficeLab alone; a filtered address invents no fixed OfficeLab record. |
| C10-002 | Both Transactions search fields edit one typed query. The legacy no-match page can render real recovered rows through the same DataTable and footer. Search Clear preserves applied criteria; Clear filters clears only this collection's query/filter draft and applied state. Other editor drafts and saved records survive. |
| C10-003 | Stable movement IDs supply selection across search/page changes. Review snapshots the selected subjects, committed dates and category ID. Apply rechecks source fingerprints, existence, account/category eligibility, reconciliation, allocation, split and receipt-conflict gates; eligible targets commit once. Cancel/Back retire the review without changing records. Only category changes are offered; the unused mode control and account-transfer explanation are removed. Category edits never relabel currency or move cash. |
| C10-006 | Eurotrain's canonical receipt supplies the latest retained tags and revision. Keep and Use latest commit distinct, record-scoped decisions; repeated decisions do nothing. Ordinary Ready readback retains the chosen tags. Resolved/deleted conflict routes retire. OfficeLab's fields and drafts remain independent. |
| C02-003 join | Receipt selection uses stable receipt IDs rather than checkbox-position aliases. Category review snapshots the selected receipts; current active categories, concurrent changes/deletion, linked cash locks and open conflicts are checked again at Apply. Results describe actual targets. |
| C02-004 join | The existing canonical receipt filter remains its applied authority. A typed editor supplies all seven fields, validates dates/options, restores the applied snapshot on Cancel/Back and clears only its own scope. Canonical rows are filtered before shared pagination. |

These six functional IDs are implemented and verified at the worker revision,
within the canonical record/join boundaries above. Final integration/delivery
status remains coordinator-owned. The shared compact-task renderer, broader layout findings, supplier
picker, report scopes and aggregate/export consumers remain with their owners.
The old authored bulk outcome is no longer forced: allocated Studio Power and
an OfficeLab receipt conflict are refused according to current records. Eligible
rent/cloud records demonstrate a real successful bulk correction instead.

## Typed interfaces and authority

- `FinanceRecords.collections` is initialized by `initialFinanceCollections`.
  Transactions owns `{query, draft?, applied?, errors}`; Receipts owns its query,
  filter draft and errors, while `records.receipts.filter` remains the sole
  applied receipt-filter snapshot. There is no duplicate financial record store.
- `MovementFilter` stores stable account/category IDs and structural predicates.
  `movementMatchesFilter` reads canonical `financeMovements`, current receipt
  associations and completed statement locks. `records.movements` remains only
  additions/overrides, never a replacement for the cash selector.
- `selected.transactions` and `selected.receipts` contain stable IDs. A
  `BulkReview` retains a readonly target list, canonical fingerprints, category
  ID, epoch and completion result. These are temporary reviewed snapshots and
  references, not another mutable cash/receipt authority. Changing a receipt's
  category does not silently change its cash movement category.
- `bulkTarget` and `bulkRefusal` read current authorities. Every Apply checks the
  target again and uses `commitLedgerMovement` or `putReceipt` for eligible
  changes. Replays return the same result. Archived categories are removed from
  new-use choices and refused if archived after review. An already matching
  category reports unchanged without adding a revision/history event. Receipt
  choices identify their retained source filenames; the unresolved email
  duplicate follows the ordinary list's exclusion until its decision is made.
- Receipt `conflicts` accepts the existing `total` field and the new `tags`
  field. Eurotrain's canonical latest tags seed the authored competing-version
  scenario. `tagDecision` stores only the receipt reference, choice and revision;
  values and history remain on the canonical receipt. Source bytes stay solely
  on `ReceiptSource`.
- Existing team-generation retirement resets collection drafts, selection and
  reviewed results with all other Finance state. The existing action fence and
  the generic field callback refuse retired-team callbacks. No identity,
  membership or SSO authority is added.

## Shared integration edits

Keep each domain's existing reducers, fields and ordering when integrating:

1. `finance-records.ts`: initialize the additional typed collection domain.
2. `finance-search.ts`: owned collection field dispatch, typed queries, recovery
   insertion, stable row selection and filtered-list bulk doorway. Other list
   families retain their existing query implementation.
3. `ledger-movement-presentation.ts`: predicates before paired-transfer
   grouping, sort/count/paging. The matching account/currency leg survives, and
   fee movements remain separate rows; account/day/tag projections stay owned
   by ledger and report/schedule consumers.
4. `finance-transition.ts`: compose the three owned reducers after the existing
   domains, typed search Clear and guarded bulk/tag result admission. Existing
   file/intake, settings, ledger, receipt and business reducers remain composed.
5. `receipt-record.ts` / `receipt-collections.ts`: relocate collection mutation
   from the old receipt-only reducer into the shared collection reducers; retain
   canonical receipt predicates and selected-receipt selector. This removes the
   old hardcoded Eurotrain skip and default-checked positional selection.
6. `receipt-model.ts`: retain every existing field; extend conflict field typing
   and seed Eurotrain's actual latest tag revision. `ReceiptSource.origin` adds
   upload/email provenance beside existing picked/capture values. The only
   `receipt-capture.ts` edit sets capture origin when creating a scan.
   Source predicates read this metadata,
   never record IDs or filename guesses.
7. `finance-record-presentation.ts`: compose owned collection/tag projections.
8. `FinanceMockScreen.tsx`: collection field values and retired-team field fence.
9. `FinanceRecordRows.tsx`: render selection in the existing DataTable record
   cell, keep its full accessible label, isolate selection clicks from row open
   and admit the legacy no-match collection to the same renderer.
10. `MockFields.tsx`: record label suffixes
    through existing shared fields. No second form, renderer, router or overlay.
11. Seven Finance locale files: added controls, validation, decisions and refusal
    descriptions. Existing imported financial prose remains English.
12. `finance-session-receipts.test.ts`: use the public typed collection field
    interface for the two existing join cases; retain the other receipt tests.
    `docs/testing/focused-gates.md` links this local-only verification recipe.

Generated authored inventory, routes, source bytes, root-owned `delivery.md`,
historical probes, supplier modules and report modules are unchanged.

## Verification

Use the same unit-only gate; export a dummy URL explicitly:

```powershell
$env:DATABASE_URL='postgresql://unit:unit@127.0.0.1:1/finance_unit_only'
pnpm exec turbo run test:finance-session --filter=@nessie/admin --only --concurrency=1
```

Current scoped checks: **150 unit cases passed, zero failures/skips**, no database
coverage. Finance-source ESLint, all seven translation catalogs, navigation
classification/tests and source parity (547 desktop/547 phone) pass. The strict
pure transition/presentation/search TypeScript graph passed at the final
exercised source revision. No full admin bundle,
whole-workspace typecheck or unchanged native build is claimed.

The opt-in headless journey is
`node admin/e2e/finance-mock/implementation/filters-bulk.mjs`; it reuses this
worktree's existing source-alias Vite fixture. Set `NESSIE_ADMIN_PORT=6671`,
`CHROMIUM_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe` and an
external `FINANCE_EVIDENCE_DIR`. API port 6666 is unused. Suggested port 6667
was rejected by fetch/browser's restricted-port list; 6671 was checked free.
Heavy compiler/browser jobs acquire `Local\NessieFinanceVerification` in
45-second intervals and release it in `finally`. Initial Maxis load was 42%
with about 13.8 GiB free RAM; later runs checked current load/headroom again.

Final local acceptance passed **82 states/images**, 41 each at **1280×900** and
**390×900**, on Maxis with **headless Chrome 156.0.8078.80**, Node v24.19.0.
It exercised the clean product revision/tree above, with **zero page exceptions,
console errors, fetch/XHR requests and document overflow assertions**. The strict
TypeScript graph passed in the same mutex-protected run before Chrome launched.
The fixture health returned HTTP 200 with `@vite/client`; its server/browser
closed afterward and port 6671 no longer listened.

Observed regular-user flows at both widths:

- Finance menu → Transactions → Filters: default OfficeLab-only result; invalid
  amount and reversed-date rejection; correction to the real EUR cloud record;
  all authored criteria, missing-receipt/not-reconciled predicates, and zero
  matches. Back discarded filter edits and restored the applied snapshot.
- Filtered-row selection → in-context bulk doorway; Search zero/multiple match
  recovery and shared paging; Next/Previous retained selected IDs. Clear search
  retained the other records, and Clear filters restored the collection.
- Euro account / Transfer / October / EUR returned the matching incoming €115
  leg. A separate Transfer fee search returned the actual −£2.50 fee row.
- Bulk category review consumed Other expenses; Cancel left all movements
  unchanged. A controlled category archive between review and Apply was refused
  with an empty category choice and field error; explicitly choosing Travel
  recovered. Rent/cloud changed, while reconciled Train and allocated SP224A
  stayed unchanged. Ordinary Search read back the saved category.
- Receipt selection used Harbour/Eurotrain IDs and changed only Harbour; OfficeLab
  stayed intact. Default triad pairs selected OfficeLab, Harbour and Eurotrain:
  one update and two actual conflict refusals. A repeated matching-category task
  reported zero updates and retained the exact receipt revision/history.
- Eurotrain Use latest retained Travel/Client visit through Ready; Keep retained
  Travel in its own decision. Both left OfficeLab's Studio/November tags intact.
  Source filenames distinguish receipt choices and the pending duplicate is absent.
- Receipt filters returned the canonical OfficeLab row, an absent supplier gave
  zero, and Clear recovered while retaining the saved Harbour classification.
  Email / EUR / Travel returned only Eurotrain from canonical source provenance.
  The legacy no-match Search accepted a real query, recovered two OfficeLab
  movements and cleared without an orphan selector. Fixture content retirement
  reset selection/results and restored seed cash; a cold confirmation returned
  to zero-selection editing instead of claiming a completed update.

The canonical note/tag search, source revision/deletion, stale epoch, no-op and
idempotent command permutations also pass the focused unit gate. The injected
archive is labelled as a controlled fixture race; it uses the real Apply callback.

## External evidence and screenshot pairs

Evidence root:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\filters-bulk`.
No screenshots are tracked. `before/results.json` records the actual integration
base, with 28 captures at 1280×900 and 390×900 before product wiring changed.
Final captures use the same theme and viewports. Their receipt records the
exercised revision/tree and whether the working tree was dirty.

For each width, pair `before/<state>-<width>.png` with
`delivery/<state>-<width>.png` for these visibly changed pages/states:

- `transactions`, `transaction-filters`, `transactions-filtered`,
  `transactions-no-matches`.
- `transaction-bulk`, `transaction-bulk-confirm`, `transaction-bulk-done`.
  The matched pairs select OfficeLab OL-1082 and Studio Power SP224A with Office
  supplies, as the base displayed. Extra successful/mixed selections have their
  own labelled custom-state evidence.
- `receipt-filters`, `receipt-filtered`, `receipt-bulk`, `bulk-category`,
  `bulk-result`. Bulk pairs select OfficeLab, Harbour and Eurotrain with the
  base's default Office supplies choice.
- `eurotrain-conflict`, `eurotrain-latest`.

Additional invalid/range/no-match, filtered selection, paging, custom/mixed bulk,
archive race, Cancel, Keep tags and content-retirement states have no matching
working base state; label that Before cell accordingly when the coordinator
embeds the evidence. Existing untouched navigation/Help screens need no images.
Draft run failures remain under separate `draft*` directories and are not final
acceptance. The first browser replay exposed checkbox clicks opening rows; the
selection owner now stops that propagation. Other early failures were exact
fixture-label corrections. A later no-match replay found that an empty replacement
group inherited a movement ID and received an orphan selection checkbox; selection
now attaches only to actual navigable record rows, with a unit regression. Failed
attempts remain in their logs rather than being reported as passes.
The `after/`, `final/` and `verified/` directories retain earlier clean checkpoints;
`delivery/` is the final acceptance set. Checkpoint contact sheets and the final
source-identity, transfer-account, fee-search and receipt-source-filter frames
were visually inspected, along with confirmation dates/refusals, no-match
recovery and phone controls. Shared table width/Help-rail geometry and compact task layout
remain with their presentation owners; this does not close those layout IDs.

## Limits

Receipt predicates/bulk consume canonical receipt IDs. The base also retains
business-only `credit_note` and `supplier_bill` document doorways in the authored
receipt collection. They have no `receipts.byId` identity at this base, are not
offered to receipt bulk, and cannot be injected into a canonical filtered receipt
result. Their supplier/document association work stays with the supplier owner;
this report does not close C17-003/005/009 or change those business records.

## Self-review

- Security: checked current record existence/revisions, lock/allocation/category
  eligibility, cross-domain result admission and team callback retirement. No
  financial network, storage, SSO authority or privileged dispatcher was added.
- Architecture: canonical cash and receipt selectors remain the authorities;
  selections hold IDs and reviews hold immutable snapshots. No renderer, Help,
  navigation or overlay framework was duplicated.
- Brief and UI: audited the changed-file list against this ownership, retained
  generated inventory and all routes, removed unsupported bulk modes, verified
  seven translations, isolated selection clicks and inspected actual captures.
  The original audits and root delivery ledger remain untouched.

## Remaining acceptance boundary

This is browser-local, frontend-only verification over the admitted finite
Finance fixture. Reload/sign-out/team retirement discard local changes. Archive
concurrency is explicitly injected into canonical fixture state after review;
the real rendered Apply control performs the rejection. It is not a server race
or a live multi-user claim. Unit tests separately exercise changed/deleted source
snapshots, stale epochs and idempotent command replay.

Live SSO, financial APIs/providers/OCR, native apps, database persistence and
Czech/UK accountant readiness were neither implemented nor verified. The
coordinator still owns the unified PR, integration fixes, final benchmark
comparison, shared layout acceptance and accountant review after those fixes.
