# Import and reconciliation page finishing

Groups 11–12 own 41 authored pages. This change finishes their presentation through
the existing Finance projections, shared tables, fields and route-owned Dialog.
It changes no parser, provider, backend, financial reducer, cash calculation,
database, native input or identity authority.

## Source and scope

- Assigned checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-29dacc85`.
- Branch: `t3/finance-statements-import-reconciliation-layout`.
- Required, verified initial HEAD: `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Product implementation and final verification revision: pending verification.
- No checkout was created, another checkout edited, delegate started, PR opened,
  merge performed or watch installed. No ChatterBox tools were exposed.
- Read AGENTS/README, UI-design/Unslop, navigation/overlays/native-shell,
  Finance/testing/focused gates, original L11/L12 and code-round-2 reports,
  ledger and compact/shared-control implementation/integration reports.

The current ordinary reference surfaces were Contacts' `PageBody`/`PageFooter`
composition, `DataTable`/`RowList`, CRM's creation Dialog, shared `FormField` and
`FormActions`, and the existing Finance task presentation. No private renderer,
table, form, dialog, overlay owner, assistant or navigation system was added.

## Implementation

- Each import review has one identified responsive table, including corrected
  or separately reviewed rows. The ready cleaner's existing doorway moves onto
  its table row. Exceptional rows retain their existing review/correction doors.
- Completed import readback shows its immutable reviewed rows and exclusion
  reasons in shared tables, followed by its result actions. A later cash edit
  does not rewrite that snapshot. Undo reads the existing eligibility guard and
  uses the shared danger role; it adds no deletion logic.
- Matching keeps each candidate's existing checkbox ID/callback within the
  shared responsive DataTable. Statement entries use the same record DataTable
  as ordinary Finance lists, retaining stable movement IDs and disclosures.
- Seven import tasks and seven reconciliation tasks use the existing route-owned
  Dialog, inert background, namespaced fields and fixed action footer. Full
  mapping/review/matching/statement readers remain pages.
- Existing rejected submissions are associated with their editable controls.
  The immutable invalid source date remains read-only. New table labels have
  accurate Czech, UK/US English, German, Spanish, French and Italian entries.

Saved-mapping dismissal needs one narrow shared change: its legacy Back target
applies a template whenever the domain receives navigation to mapping. Reproduce
by changing Date format to MM/DD/YYYY, opening Use saved mapping, then closing
without selecting a row. The route's `dismissWithoutCommand` flag makes Dialog
Cancel/Close/Escape/Back return through the existing presentation origin without
dispatching Apply. Selecting a mapping still dispatches its original action.
Other task dismissal and rollback behavior remains on its existing command path.
EUR review also uses that flag: its legacy Back command otherwise starts a new
upload draft and clears the chosen filename. Unsubmitted reconciliation setup
uses it to retain the selected account, including custom account identities.
These tasks have no discard/rollback command to run; their financial actions
remain explicit. Template-name Cancel still runs its existing discard command.

## Page dispositions

Evidence root **E** is
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/11-12-statements`.
For a changed state **S**, matching pairs are `E/before/S-W-N.png` and
`E/after/S-W-N.png`, with `W=1280,390`; each phase manifest enumerates every
scroll segment `N` and its position. The base loader reads the complete Finance
module/locale graph from the required immutable Git revision; module hashes are
recorded. It never substitutes old copy-only captures. Verification is pending;
the table below names intended evidence, not an approval before those captures pass.

| Assigned page | Disposition and exact changed-state evidence / concrete existing reason |
| --- | --- |
| `import_confirm` | Changed: one identified table; S=`import_confirm`. Meaningful multi-row review stays a page. |
| `import_confirm_corrected` | Changed: corrected row is in the six-row table; S=`import_confirm_corrected`. |
| `import_corrected` | Changed: one six-row corrected set; S=`import_corrected`. |
| `import_currency_error` | Changed: compact recovery Dialog; S=`import_currency_error`. Both choices retained. |
| `import_debit_credit` | Already conforming: three shared fields, explicit right-aligned debit/credit columns, bounded interpretation table, content-sized ordered actions. Substantial mapping substep stays a page. |
| `import_duplicate_done` | Result alias already normalizes to the retained canonical `import_result`; changed canonical result S=`import_result` covers the table composition. Distinct-reference ordinary flow is separately exercised. |
| `import_duplicate_included` | Changed: all six reviewed entries share one table; S=`import_duplicate_included`. |
| `import_duplicates` | Already conforming: two ordinary RowList disclosures, shared decision Select, primary review and secondary Cancel. No extra compact confirmation added. |
| `import_errors` | Changed: row correction Dialog and associated date error; S=`import_errors`, `import-errors-invalid`. Source stays read-only. |
| `import_eur` | Changed: compact existing single-row confirmation; S=`import_eur`. Cancellation does not import. |
| `import_eur_done` | Result alias already normalizes to `import_result`; canonical S=`import_result`. Ordinary EUR commit and account identity are exercised separately. |
| `import_excluded_confirm` | Changed: one identified reviewed set; S=`import_excluded_confirm`. |
| `import_excluded_done` | Result alias already normalizes to `import_result`; canonical S=`import_result`. Ordinary row-exclusion commit is exercised separately. |
| `import_mapping` | Normal composition already conforms: aligned six-field form, example table and shared actions. Changed rejected submission S=`import-mapping-invalid`; valid fields are not marked invalid. |
| `import_preview` | Changed: one ready set, one cleaner doorway, retained exception records; S=`import_preview`. |
| `import_result` | Changed: retained row/exclusion tables precede result actions; S=`import_result`. |
| `import_result_corrected` | Result alias already normalizes to `import_result`; canonical S=`import_result` is captured after the actual six-row correction/commit. |
| `import_row_excluded` | Changed: identified five-row table; S=`import_row_excluded`. |
| `import_saved_mapping` | Changed: existing mapping RowList in Dialog; S=`import_saved_mapping`. Cancel is distinct from Apply. |
| `import_sheet` | Changed: compact worksheet Dialog and associated header-row error; S=`import_sheet`, `import-sheet-invalid`. |
| `import_template` | Changed: compact name Dialog and required-name error; S=`import_template`, `import-template-invalid`. |
| `import_uncertain` | Already conforming: useful recovery Notice, retained reference explanation, Check/return actions. Unknown recovery refuses fabricated completion. No new decorative state or screenshot. |
| `import_undo` | Changed: compact retained-entry/danger decision; S=`import_undo`, after a real import and later protected edit. Keep and Remove remain distinct. |
| `import_undo_result` | Already conforming: truthful removed/retained summary, canonical retained-record RowList and return action. Exercised through actual Undo, not a fresh success deep link. |
| `import_upload` | Normal page already conforms: shared account/format/native file fields, useful import explanation and content-sized primary. Existing rejected preparation maps to its owning control. No mock-state section is rendered. |
| `imported_cleaner_locked` | Existing legacy address reads the selected canonical movement facts; Undo's current doorway opens the exact retained movement through `transaction`. No additional detail renderer or copied lock state. Existing illustrated-import cleanup is already immutable-input-only. |
| `reconcile` | Changed: existing account setup Dialog and amount error; S=`reconcile`, `reconcile-invalid`. Optional file and Import branch retained. |
| `reconcile_card` | Changed: signed-GBP setup Dialog and date error; S=`reconcile_card`, `reconcile-card-invalid`. |
| `reconcile_card_ready` | Changed: existing concise finish decision in Dialog; S=`reconcile_card_ready`. No extra confirmation. |
| `reconcile_difference` | Already conforming: current difference Notice, canonical candidate RowList, correction/add/match actions. This substantial investigation remains a page. |
| `reconcile_eur` | Changed: EUR setup Dialog and amount error; S=`reconcile_eur`, `reconcile-eur-invalid`. |
| `reconcile_eur_ready` | Changed: existing finish decision in Dialog; S=`reconcile_eur_ready`. |
| `reconcile_match` | Changed: one responsive shared matching table with existing checkbox callbacks; S=`reconcile_match`. No fake row disclosure. |
| `reconcile_paused` | Already conforming: retained account/date/balance/match summary with Continue/Back actions. Pause/resume selection is exercised. |
| `reconcile_ready` | Changed: existing three-fact decision in Dialog, with Review and Finish retained; S=`reconcile_ready`. |
| `reconcile_reopen` | Changed: reason Dialog, Keep/Reopen/Edit actions, associated required error; S=`reconcile_reopen`, `reconcile-reopen-invalid`. |
| `statement` | Changed: one shared record DataTable, canonical movement identity and numerical lane; S=`statement`. |
| `statement_card` | Already conforming: concise retained statement status/account/date/closing summary and Back to account. No unnecessary table added to an empty candidate summary. |
| `statement_eur` | Already conforming: concise retained EUR summary and account return. |
| `statement_october` | Changed: existing retained record set uses shared DataTable; S=`statement_october`. Previous statement snapshot stays authoritative. |
| `statements` | Already conforming: phone header already uses compact accessible Reconcile action; two shared RowList records retain closing/matched/difference/status and disclosures. No pager for two rows. |

## L-series closure and overlap

| ID | Current disposition |
| --- | --- |
| L11-001 | Shared responsive table was already integrated; this change consolidates each reviewed set and verifies all scroll segments. Pending current rendered acceptance. |
| L11-002 | Implemented: merged corrected/distinct sets and moved the duplicate ready doorway onto its identified row. |
| L11-003 | Implemented: seven bounded import tasks adopt existing Dialog. |
| L11-004 | Existing shared fields/buttons/actions retained; this change associates scoped errors and applies Undo danger styling. |
| L11-005 | Existing numeric table metadata retained; consolidated/result tables explicitly declare the numerical column. |
| L11-006 | Existing RowList adoption retained. Ready-row disclosure now uses DataTable; mapping and retained-entry rows preserve identity. |
| L11-007 | Already repaired before this branch by the immutable authored-copy adapter; no customer prose rewrite. |
| L12-001 | Already repaired before this branch: compact labelled header action. Current inspection required; no duplicate header change. |
| L12-002 | Implemented: matching controls and statement entries use shared DataTable; statement objects/difference candidates keep the useful small RowList. |
| L12-003 | Existing FormField/Input retained; this change associates date/balance/reason errors and uses existing namespacing/inert contracts. |
| L12-004 | Existing shared action roles retained; compact tasks place their actions in Dialog's fixed footer. |
| L12-005 | Implemented: seven setup/ready/reopen tasks adopt existing Dialog. |

L11-001/002/005/006 share the same table adoption, rather than four independent
repairs. L11-003/004 and L12-003/004/005 overlap the shared task/form work. Historical
C11/C12 financial findings belong to the integrated domain implementation and
current independent reviewers; this report does not reopen or independently
approve those authorities from source inspection or old test totals.

One current identity limitation stays with that review: a fresh
`/finance/statement_october` projection reads the selected statement rather than
binding October before projection. The ordinary Statements row explicitly selects
the retained October ID and opens the canonical statement reader. October pairs
use that actual doorway; this branch does not claim to repair the legacy cold link.

## Verification and evidence

Pending: this section will record actual unit/type/lint/gate results, browser
revision/tree, failures, screenshot inspection and limitations after execution.
The prior 254-unit and other-family browser totals do not verify this UI.

The local runner is `admin/e2e/finance-mock/page-finishing/statements-verify.ps1`:
`before`, `after`, `types`, `unit`, `gates`. It requires Maxis, acquires
`Local\NessieFinanceVerification` in 50-second waits with progress, reports load,
checks ports 6816/6817, verifies HTTP and `@vite/client`, uses own frozen
dependencies/source aliases, and closes its own browser/server in `finally`.
The unit command exports a dummy `DATABASE_URL`; no database coverage is claimed.
No API, worker, native or production build is started.

## Integration hunks

1. `mock-types.ts`: table row identity/control/action metadata and explicit record-table intent.
2. `FinanceTable.tsx`: feed those optional intents into the existing shared DataTable; default tables keep their path.
3. `MockNodes.tsx`: pass the existing runtime/node renderer into FinanceTable.
4. `FinanceRecordRows.tsx`: accept the owning projection's explicit table intent alongside existing list routes.
5. `finance-task-routes.ts`: fourteen group-11/12 entries move from page dispositions to existing Dialog metadata; add the saved-picker dismissal flag.
6. `FinanceMockScreen.tsx`: four-line command-free dismissal branch for that flag, using its existing presentation opener.
7. `finance-field-errors.ts`: associate the owning family's existing errors with affected editable fields only.
8. Seven locale files: append only `statementPresentation` table labels.

The owning projections `ledger-import-presentation.ts`,
`ledger-reconciliation-presentation.ts` and cohesive
`ledger-statement-presentation.ts` contain all family composition. Reducers,
route entries, generated inventory, other family reports and root delivery
remain untouched. Integrate every pushed commit in order; combine the explicit
route entries/error mappings and optional table metadata with other workers'
additions rather than replacing their files.

Homes remain Transactions → Import a statement and Accounts → selected account
→ Statements/Reconcile. Mapping, correction, duplicate/exclusion review, result,
history/Undo and matching/difference/locked-entry actions are their in-context
doorways. No new menu, Studio escape, Help renderer or developer surface exists.
