# Shared Finance compact tasks

The shared presentation adapter keeps bounded tasks over their originating page
and reuses the existing financial bodies and commands. It adds no financial
authority, router, navigation controller, form engine or assistant.

## Source and ownership

- Assigned writable checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-3da94093`.
- Branch: `t3/finance-compact-tasks`.
- Confirmed clean starting HEAD and integration base:
  `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`.
- Work performed directly on Maxis with the selected Sol/xhigh. No delegation,
  additional checkout, PR, merge, watch, native build or database.
- Read the supplied standards, UI design and Unslop, navigation/overlays/native
  contract, testing/Finance guides, all twenty layout reports and assignment
  inventory, relevant original/code-round-2 findings and integrated domain
  contracts/reports. Historical probes and the coordinator's delivery ledger
  remain unchanged. No ChatterBox tools were exposed or used.

## Explicit disposition and interfaces

`finance-task-routes.ts` names every one of the 495 assigned financial routes:
87 dialog tasks and 408 retained pages. Its exact route keys are the structured
inventory; tests compare them with `layout/assignments.json`. The 52 review-index
routes remain outside these decisions and are not deleted.

| Prior IDs | Presentation scope |
| --- | --- |
| L01-004 | Overview checklist, short Retail account/setup/capture and team/access decisions. |
| L02-003 | Receipt selection/category/filter, delete, leave decision and bounded results. |
| L03-003; L04-002 | Add receipt line, precision corrections, duplicate/conflict/link decisions. |
| L08-003; L09-003 | Child creation, account edit/balance/archive/restore/card steps; short income/purchase, location, deletion and transfer review. |
| L13-005 | Invoice filters and addressable line-removal feedback. |
| L15-001; L16-001 | Invoice issue/credit/cancel/PDF request; bounded payment/allocation/refund/correction decisions. |
| L17-002 | Customer/supplier pickers, supplier create/edit/merge and payment steps. |
| L18-006; L19-004, partial | Resume, transfer template, category create/edit/archive and dated rate. |

These IDs are implemented in presentation. Browser acceptance is pending in this
first implementation checkpoint; no finding is declared verified here yet.

Page exceptions are deliberate: full receipt review/manual/reviewed editors and
source comparisons; full transaction/transfer/split editors; full account
creation; invoice header/line/design/message editors; recurrence and larger
templates; persistent preferences, report/analysis builders; lists, histories and
readers. `receipt_lines` retains its collection and existing edit/remove controls;
`invoice_lines` retains both lines on a page. No second line form was created.

Unowned compact recommendations in L05/L06/L07/L10/L11/L12/L20 retain their pages
for their domain layout workers. Add their explicit route entries to the shared
table and remove the same IDs from `pageRoutes` when adopting this seam. This is
not approval of their existing layout. Tag creation remains inside its existing
Tags collection; extracting that control needs a separate narrow domain seam.
L13-005's final in-editor feedback placement and L19-004's tag task remain open.

- `FinanceTaskRoute`: `kind`, cold-entry `home`, optional exact `dismissId`,
  original layout-review family. Classification never reads labels or intent.
- `FinanceTaskOrigin`: page/receipt identity, pagination, opening control ID,
  Finance epoch and team-content generation. It carries no copied financial
  record, identity/profile or access grant. Invalid or retired origins are refused.
- `FinanceTaskPresentation`: uses `useOpenRoute`, replaces successive task
  addresses and reconstructs a real page for deep links. Dismissal runs the
  authored Cancel/Back command before returning to the actual origin. Successful
  Save retains the domain reducer's destination. Existing destination guards
  resolve retired/deleted sources before presentation.
- `FinanceTaskDialog`: the existing `Dialog`, fixed action footer and shared
  Help/Chat. It preserves task control IDs, initial safe focus, overlay Back,
  Escape, focus trap and restore. Full editors keep `ScreenHeader`/`PageBody`.
- `financeTaskContent`: lifts existing action nodes into the dialog footer;
  fields, visibility, commands and domain records remain owned by the same code.

## Shared integration changes

1. `FinanceMockScreen.tsx`: compose the adapter; keep current runtime/reducer,
   file callback and team fences; reuse one body for page/dialog; deactivate the
   background header/Help/actions and use blocking attachment viewing in a task.
2. `FinancePage.tsx`: remove its screen-key remount so presentation can retain an
   originating page across an ordinary doorway.
3. `ReceiptRecordActions.tsx`: optional `blocking` for an existing remove/leave
   confirmation inside a task; background records do not create active overlays.
4. `implementation/business-server.mjs`: optional plugin array, default empty.
   The compact fixture reads the three modified existing product modules with
   `git show <base>:<path>` for actual-base evidence, without creating or modifying
   a checkout. New modules are unreachable from those immutable base sources.
5. Navigation overlays guide and focused-gates signposts document this adapter
   and its local-only journey. No route declaration, financial domain authority,
   generated source inventory, locale catalog or historical audit probe changed.

Keep every integrated receipt, ledger, business, intake and settings reducer and
selector. `records.movements` remains overrides/additions; receipt bytes stay on
ReceiptSource; canonical movement IDs and source-task return ownership are intact.
No new visible English Nessie strings were added: shell Cancel/Help/Chat use the
existing seven-locale common catalog; imported financial labels remain English.

## Verification checkpoint

Own frozen `pnpm install --ignore-scripts` completed; executor submodule initialized.
All installs and generated caches belong to this worktree, with no borrowed
node_modules, junction or dist. Host load/free RAM were checked before heavy work.
Heavy browser/type jobs acquire `Local\NessieFinanceVerification` in bounded
60-second waits and release it in `finally`.

- Pure Turbo `test:finance-session`: **134 passed, zero failed or skipped**.
  Dummy `DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/finance_pure_tests`
  was exported; this is explicitly **zero database coverage**.
- Seven-locale translation lint, source parity (547 desktop/547 phone) and
  navigation lint plus seven route/prerequisite checks passed.
- Focused ESLint and strict TypeScript: final rerun pending.
- Browser evidence and image inspection: pending the shared verification mutex.

Evidence destination, outside Git:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\compact-tasks`.
`before` serves immutable base sources; `after` serves the final committed
implementation. `results.json` records revision/tree, source mode, dirty state,
host, viewport, observed path/body and request/runtime outcomes. Matching files
name the state and 1280/390 width; no screenshot is tracked.

## Limits and self-review

Security/architecture review checks no server/provider/API work, no duplicated
financial/SSO authority, explicit route identities, team retirement fences,
existing form/reducer ownership, overlay nesting and one Help/global assistant.
Brief review checks retained routes, large-editor exceptions and no added
mock/prototype/reset/catalog/navigation UI. The user prohibits subdelegation;
that supersedes the UI skill's independent screenshot-review instruction.

Representative captures cannot approve all 495 pages or close unrelated
functional/layout IDs. No live SSO, real native hardware, provider delivery,
financial backend, production inference or accountant-readiness claim is made.
The coordinator owns unified integration, final screenshot attachment pairs,
the delivery ledger, full requested checks and post-fix benchmark/accountant review.
