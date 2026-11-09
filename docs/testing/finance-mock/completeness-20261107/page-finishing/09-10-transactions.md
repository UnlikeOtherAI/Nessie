# Transaction page-family finishing — groups 09 and 10

The transaction family uses the existing shared controls and financial commands.
This change finishes filter labels, editor decisions, calendar/tag sentences,
compact refund/bulk review and field-associated validation. It does not add a
financial authority or change record mutations, calculations or storage.

## Source and ownership

- Assigned checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-f533eced`.
- Branch: `t3/finance-transactions-layout-finish`.
- Required, confirmed clean starting revision:
  `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Maxis; no delegation, other checkout writes, PR, merge or watch. No ChatterBox
  tools were exposed. The coordinator retains the final PR and delivery ledger.
- Read AGENTS, README, UI design and fetched Unslop, navigation/overlays/native
  shell, design-system/list/form primitives, Finance/testing/focused gates,
  original layout and code-round-2 groups 09/10, and the integrated ledger,
  filters, compact-task, cash/evidence and shared-rendering contracts.
- Historical audits are inputs, not evidence that this revision renders correctly.
  They and other family reports remain unchanged.

## Presentation changes and homes

`transaction-family-presentation.ts` runs through the existing record projection
seam, after domain projections. Its explicit route/node identities limit it to
the assigned family. It never cleans customer prose or rewrites the inventory.

- Transactions → Filters → Apply shows named account/type/category/tag/date,
  separate absolute amount bounds and original-currency facts. Boolean criteria
  remain beside that summary. It reads the committed filter snapshot.
- Transactions uses `ListToolbar`; its authored search guidance becomes the
  placeholder. Existing search callbacks and row selection stay intact. The
  older-page alias keeps the shared footer and drops its duplicate body Previous.
- New/Edit transaction publishes its existing Save once in `ScreenHeader`.
  Receipt evidence precedes the remaining end-of-editor decisions. The existing
  evidence detours, explicit Cancel, template and split actions retain their IDs.
- Transaction → Add location retains its Place field and explanation and removes
  the empty map illustration. Save and Remove still call the owning reducer.
- Calendar/day and travel-tag metadata retain their bound value in one sentence.
  Calendar dates remain the same seven-column controls and select the same day.
- Credit note or a transaction/day row → refund; and selected transactions → bulk
  review use the existing `Dialog` route adapter. The existing origin, namespace,
  inert background, Help, focus and dismissal owners are retained. No new
  confirmation step is introduced.
- Template → consulting income, Accounts → Business accounts → child purchase,
  and Transactions → transfer associate existing rejection messages with fields.
  Transfer feedback reuses `ledgerMinor` and the selected canonical accounts;
  valid neighbouring amount fields are not marked invalid.

New summary labels are translated in en-GB, en-US, cs, de, es, fr and it. Imported
financial prose stays English. No banner, reset/catalog, state selector, Studio
escape, duplicate Help/chat or implementation explanation is added.

## Every assigned page

There are 12 group-09 pages and 42 group-10 pages. A retained page gets no invented
code change or screenshot merely because a journey visits it. The current source
composition was inspected for each row against `CommsContactsPage`, shared
`ScreenHeader`, `PageBody`/`PageFooter`, `DataTable`/`RowList`, `KeyValueList`,
`FormField`, `FormActions`, `ListToolbar` and `Dialog`.

Evidence root, outside Git:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/09-10-transactions`.
For each changed state below, `before/<state>-<width>-<segment>.png` pairs with
`after/<state>-<width>-<segment>.png`, at widths 1280 and 390 and height 900 in the
Nessie theme. Segment 0 is the top; subsequent segments cover the remaining body.
The two `results.json` files list the exact files and observed flows. Final
rendered acceptance is pending until those receipts pass and images are inspected.

| Assigned page | Current disposition and concrete reason | Changed state / pair prefix |
| --- | --- | --- |
| `child_transaction_new` | Changed: existing required/amount rejection is associated with its two shared fields; bounded Dialog already existed. | `child-invalid` |
| `child_transactions` | Retained: selected-child canonical rows and one balance sentence already replace the fragmented prose; parent doorway remains, no pager needed. | — |
| `income_new` | Changed: required/amount/date feedback belongs to its existing fields; compact Dialog and duplicate-payment warning remain. | `income-invalid` |
| `income_saved` | Retained: canonical saved income facts in shared KeyValueList and Transactions return; no extra summary needed. | — |
| `transaction_delete` | Retained: shared Dialog, safe Keep focus, named consequence and actual danger action already exist. | — |
| `transaction_edit` | Changed: one header Save, evidence before final Cancel/Remove decisions; full editor retained. | `transaction_edit`, `edit-invalid` |
| `transaction_location` | Changed: compact Place task no longer reserves a blank map; retained Save/Remove/Cancel paths. | `transaction_location` |
| `transaction_new` | Changed: one header Save and evidence before template/split decisions; full editor and aligned fields retained. | `transaction_new`, `new-invalid` |
| `transaction_split` | Retained: two shared allocation groups, live remaining amount and canonical saved split; substantial page remains. | — |
| `transfer` | Retained: shared responsive account/movement table, date/rate readback and account/edit doorways already exist. | — |
| `transfer_confirm` | Retained: existing shared review Dialog and three movement records; explicit Edit amounts remains distinct from recording. | — |
| `transfer_new` | Changed only on rejection: amount errors are attached to the refused canonical-currency fields; full paired editor remains. | `transfer-invalid` |
| `calendar_invoice_payment` | Retained: canonical allocation readback, invoice/account/correction doorways; no additional table/card needed. | — |
| `calendar_main_refund` | Retained: short refund/account/category facts and matching return already fit the owning record page. | — |
| `calendar_power_payment` | Retained: canonical supplier obligation totals and payment allocation with supplier invoice doorway. | — |
| `calendar_refund` | Changed: bounded refund task uses shared Dialog with the selected day as origin; cash/evidence controls retained. | `calendar_refund` |
| `calendar_rent_transaction` | Retained: schedule origin, dated expense and account return already form one short record. | — |
| `calendar_transaction` | Retained: canonical movement facts and shared evidence rows; full editor is reached through Edit. | — |
| `eur_cloud_transaction` | Retained: original EUR amount, exact missing-rate date and rate doorway already explain the exclusion. | — |
| `eurotrain_conflict` | Retained: shared responsive comparison, retained-version warning and two explicit choices already exist. | — |
| `eurotrain_latest` | Retained: committed tag decision readback and continuation; cold entry correctly requires the decision first. | — |
| `filtered_transaction` | Retained: same canonical facts/evidence projection as the owning movement; filter origin remains. | — |
| `harbour_history` | Retained: two chronological receipt facts and linked movement doorway; no pager or additional frame needed. | — |
| `harbour_source` | Retained: canonical original viewer and source actions replace the old inline-image composition; authored SVG cleanup precedes projection. | — |
| `harbour_transaction` | Retained: compact dated canonical amount/category and shared receipt row with split/account doorways. | — |
| `main_refund` | Retained: short refund/category/account facts and matching doorway already fit. | — |
| `office_split` | Retained: full two-line shared form and remaining total; allocations/evidence justify a page. | — |
| `power_payment` | Retained: canonical payable totals, allocated cash reference and invoice/correction doorways. | — |
| `refund` | Changed: existing link/readback task uses shared Dialog; linking is still an explicit command. | `refund`, `refund-linked` |
| `rent_transaction` | Retained: dated movement, schedule origin and account return are already concise. | — |
| `tag_november_harbour_transaction` | Retained: Harbour's canonical facts and shared evidence, with tagged origin intact. | — |
| `tag_november_transaction` | Retained: OfficeLab canonical facts/evidence and tagged origin, no duplicate detail renderer. | — |
| `tag_studio_power_payment` | Retained: shared supplier/payment projection and original allocation reference. | — |
| `tag_studio_transaction` | Retained: same movement facts and shared evidence as its owning detail. | — |
| `transaction` | Retained: one canonical movement detail, labelled facts and existing in-context editor/split/location/evidence doors. | — |
| `transaction_bulk` | Retained: selected record table, shared category field, selection controls and final Review already use the correct page. | — |
| `transaction_bulk_confirm` | Changed: shared Dialog retains immutable reviewed records, refusals, Apply and Cancel. | `bulk-confirm-selected` |
| `transaction_bulk_done` | Retained: persistent result and per-record reasons, with unchanged-entry recovery; no transient-only toast. | — |
| `transaction_calendar` | Changed: selected day remains with its label in one sentence; existing seven-column date geometry retained. | `transaction_calendar` |
| `transaction_filters` | Retained: all criteria precede the existing final Apply/Clear row; shared fields already associate invalid ranges. | — |
| `transaction_history` | Retained: current movement's small ordered history; unrelated import doorway is suppressed. | — |
| `transactions` | Changed: shared ListToolbar aligns search/Filters without the old helper-driven offset; canonical table/footer retained. | `transactions` |
| `transactions_calendar_day` | Changed: complete selected date is one paragraph before canonical scoped rows or its empty result. | `transactions_calendar_day`, `calendar-day-2`, `calendar-day-17` |
| `transactions_day` | Retained: one explicit dated scope and canonical rows with Calendar return. | — |
| `transactions_empty` | Retained: useful first-record/import actions in the existing simple first-time state; no extra decorative UI. | — |
| `transactions_filtered` | Changed: field-labelled committed criteria with separate amount bounds, currency and boolean conditions. | `transactions-filtered-applied` |
| `transactions_no_matches` | Retained: shared canonical query, computed results and Clear recovery already work. | — |
| `transactions_page_2` | Changed: removes duplicate body Previous; real PageFooter owns page/range/size state. | `transactions_page_2` |
| `transactions_tag` | Retained: complete Studio set uses shared record rows; bounded set needs no artificial pager. | — |
| `transactions_tag_november` | Retained: complete eight-record mixed-currency set uses shared rows without a synthetic total. | — |
| `transactions_tag_travel` | Changed: selected tag reads with its label; canonical three-row collection remains. | `transactions_tag_travel` |
| `travel_bus` | Changed: expense metadata and the bound tag form one naturally wrapping sentence. | `travel_bus` |
| `travel_taxi` | Changed: same inline association, retaining its Company card identity. | `travel_taxi` |
| `travel_train` | Changed: same inline association, retaining its Main-account identity. | `travel_train` |

## Historical layout IDs and overlap

| ID | Disposition in current source |
| --- | --- |
| L09-001 | Existing shared danger semantics, safe dismissal and receipt-retaining removal guard; no new confirmation implementation. |
| L09-002 | Existing shared fields/actions; this change finishes compact field feedback and the owning list toolbar. |
| L09-003 | All five compact tasks already use the integrated Dialog seam; retained. |
| L09-004 | Existing shared field-row/subgrid geometry aligns Amount/Date; retained. |
| L09-005 | Existing canonical selected-child rows and concise balance replace old prose; retained. |
| L09-006 | Existing one-body responsive shared transfer table replaces the old phone paragraphs; retained. |
| L09-007 | Removed the source-less map placeholder from the location presentation. No map provider or image generator added. |
| L09-008 | Existing evidence actions precede final decisions and the single Save lives in the shared header. |
| L10-001 | Existing collection adapter already places Apply/Clear after every criterion; retained. |
| L10-002 | Existing canonical footer retained; duplicate older-page body Previous removed. |
| L10-003 | Existing facts/DataTable responsive composition retained. |
| L10-004 | Existing canonical shared RowList/DataTable records retained; no copied row implementation. |
| L10-005 | Shared fields/actions retained; compact and transfer validation association completed. |
| L10-006 | Refund, calendar refund and bulk confirmation adopt the same shared Dialog route adapter. Larger bulk/filter/split pages remain. |
| L10-007 | The six exact bound metadata nodes now render one complete paragraph each. |
| L10-008 | Already addressed by immutable authored SVG cleanup and canonical original projection; no asset/raw-data edit here. |
| L10-009 | Existing authored/header entity-icon metadata retained; no money-prefix icon logic restored. |

These IDs overlap the integrated shared-controls, compact-task, filters, ledger,
cash/evidence and chrome tranches. This report does not reopen their financial
C-series ownership, rerun external accountant reviews or approve unrelated pages.

## Verification

Own frozen dependencies installed with `--ignore-scripts`; executor initialized.
No dependencies/dist were borrowed. Heavy browser/type jobs run only on Maxis
under `Local\NessieFinanceVerification`, with 50-second acquisition waits,
host-load checks, progress and `finally` release. The local fixture uses admin
6815 and unused API placeholder 6814; it starts no API/worker/database/native job.

- Focused Turbo `test:finance-session`: 258 passed, zero failed/skipped.
  `DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/finance_pure_tests` was
  exported. This is explicitly zero database coverage.
- Source parity: 547 desktop and 547 phone screens; all routes resolved.
- Seven-language translation lint passed.
- Navigation lint and seven route/prerequisite tests passed.
- Scoped lint passed before the final field-feedback refinement; final rerun pending.
- Strict UI types, headless base/final flows and individual visual inspection pending.

The owned local-only runner is
`node admin/e2e/finance-mock/page-finishing/09-10-transactions.mjs`.
Use `09-10-transactions-verify.ps1 before|after|type` to acquire the mutex and
configure the source aliases/ports. Before mode reads every modified product
module and Finance locale from the required Git base through the immutable
loader; unchanged shared shell/CSS and raw inventory remain identical. It never
substitutes copy-only historical captures. Runtime/request receipts and complete
scroll segments stay outside Git. No final rendered approval is claimed yet.

## Exact shared integration hunks

1. `finance-record-presentation.ts`: import and final call of the assigned-family
   presentation module; preserve every existing projection and its order.
2. `mock-types.ts`: one `toolbar` presentation variant.
3. `MockNodes.tsx`: import shared ListToolbar and handle that explicit row
   presentation, preserving the existing search callback and real controls.
4. `finance-field-errors.ts`: imports of existing canonical transfer field/account
   validators; compact income/purchase field associations; refused transfer-amount
   field selection. No validation rule or reducer is replaced.
5. `finance-task-routes.ts`: add only `refund`, `calendar_refund` and
   `transaction_bulk_confirm` to dialogs and remove those same three from L10's
   page list. All other families' classifications stay untouched.
6. Seven `finance.json` locale files: append only `transactionPresentation.filters`.
7. `focused-gates.md`: one link to this family report and its scoped runner.

Keep all new owned module/test/runner files and this report. Do not replace the
coordinator's delivery ledger or historical reports. Final commits, exercised
source/tree, evidence manifest and remaining limitations will be recorded after
the rendered verification completes.
