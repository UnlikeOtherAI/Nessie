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

The shared presentation root is fixed and verified for the scoped routes.
These are presentation dispositions, not new closure of financial C-series
findings. L13-005 and L19-004 remain partial for the reasons below. The browser
checks cover representative families; they do not approve every route's pixels.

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

Exact remaining layout IDs are L03-004 (collection presentation), L05-003,
L06-004, L07-003, L10-006, L11-003, L12-005 and L20-004 (other domain adoption),
the inline-feedback portion of L13-005, and the tag-creation portion of L19-004.
Other row, field, chart, icon and destructive-tone findings remain with their
layout owners, including L08-001. C01-004/006/007/008 and C08-006 are not repaired
by moving their existing controls into a dialog. No financial C-series status
is changed by this worker report.

- `FinanceTaskRoute`: `kind`, cold-entry `home`, optional exact `dismissId`,
  original layout-review family. Classification never reads labels or intent.
- `FinanceTaskOrigin`: page/receipt identity, pagination, opening control ID,
  Finance epoch and team-content generation. It carries no copied financial
  record, identity/profile or access grant. Invalid or retired origins are refused.
- `FinanceTaskPresentation`: uses `useOpenRoute`, replaces successive task
  addresses and reconstructs a real page for deep links. Dismissal runs the
  authored Cancel/Back command before returning to the actual origin. Successful
  Save retains the domain reducer's destination. Explicit Back-to-details actions
  keep their authored step; Cancel/Escape/Close leave the whole task. Existing
  destination guards resolve retired/deleted sources before presentation.
- `FinanceTaskDialog`: the existing `Dialog`, fixed action footer and shared
  Help/Chat. It preserves task control IDs, initial safe focus, overlay Back,
  Escape, focus trap and restore. Each new route step reacquires safe focus;
  return focus waits for the shared stack and ignores inert retained layers.
  Full editors keep `ScreenHeader`/`PageBody`.
- `financeTaskContent`: lifts existing action nodes into the dialog footer;
  primary actions remain rightmost. Fields, visibility, commands and domain
  records remain owned by the same code.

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
   This override list covers this branch's three existing product files only;
   extend it against the combined product diff before using it for unified
   integration evidence from other workers.
5. Navigation overlays guide and focused-gates signposts document this adapter
   and its local-only journey. No route declaration, financial domain authority,
   generated source inventory, locale catalog or historical audit probe changed.

Keep every integrated receipt, ledger, business, intake and settings reducer and
selector. `records.movements` remains overrides/additions; receipt bytes stay on
ReceiptSource; canonical movement IDs and source-task return ownership are intact.
No new visible English Nessie strings were added: shell Cancel/Help/Chat use the
existing seven-locale common catalog; imported financial labels remain English.

## Verification and observed results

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
- Focused ESLint over every changed product module, unit test and both journeys
  passed. `git diff --check` passed.
- Strict no-emit UI graph rooted at `FinanceMockScreen.tsx` and `FinancePage.tsx`
  passed with a bounded 5 GiB heap and this worktree's executor-protocol and
  billing-protocol source aliases. The exact config/command is retained in
  external `typecheck-config-receipt.json`. This is not a full admin/workspace build.
- Headless Chrome 156.0.8078.80, Node 24.19.0, pnpm 10.22.0 on Windows Maxis;
  fixture 6677, unused API port 6676. Health checks returned Vite HTML with
  `@vite/client`. Every owned fixture/browser closed; no listener remains on 6677.
- Main journey: **38 base and 40 final receipts** at 1280/390, with 36 matched
  images per revision. Both final viewports advertise all eight supported
  foreground supplier-dialog controls, no unnamed controls, and accept the real
  shared WebMCP fill operation. Runtime errors and `/api/` requests are empty.
- Decision journey: **20 base and 20 final receipts**, with 18 matched images
  per revision. It checks Close returning to the owner for overview, team choice,
  location, invoice filters/issue, transfer template and receipt deletion, plus
  existing-line editing and the blocking removal-confirmation Escape path.
- Total: **118 receipts and 54 matching Before/After pairs**. PNG dimensions and
  SHA-256 values are checked in external `paired-evidence.json`; old `failure.*`
  captures are excluded from acceptance.

The main journey starts from the ordinary Finance menu. Invalid supplier/account
submits remain in their task; corrected Save reaches retained ordinary readback;
cancelled supplier editing leaves the saved name unchanged. Line cancellation
adds nothing, while Save retains a second identified line. Payment review keeps
the entered 125.00 after Back; Cancel/Escape return to the invoice, and explicit
confirmation retains exactly one 12,500-minor-unit allocation. Category creation
works at a 480px-high viewport with reachable actions; an invalid zero rate stays
editable and Cancel commits no rate. Team retirement removes the pending supplier
value. A retained phone/split stack restores the opener after Cancel and Back.

Images were inspected, including desktop account validation/action ordering,
supplier creation, receipt-line entry; phone supplier/retained state, 125.00
payment review, short-height category form, invalid rate, duplicate confirmation,
overview checklist, transfer template, invoice issue and nested confirmation.
The issue review scrolls inside the dialog while its closing actions stay fixed.
These checks use the Nessie theme and CSS viewports; they do not emulate a real
phone keyboard or establish native installation behavior.

Manual shared-browser inspection additionally opened Paper from its actual row,
opened Remove line, pressed Escape, and observed focus return to Remove line with
the editor unchanged. At 390px the existing Assistant opened above the task;
Escape closed it before the task and returned to the unchanged Paper row.
The local assistant connection-recovery state was visible, not live inference.
`manual-inspection.json` records those observations; the owned tab and server closed.

Evidence destination, outside Git:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\compact-tasks`.
`before` serves immutable base sources; `after` serves the committed implementation.
`decisions/before` and `decisions/after` contain the additional task families.
Each `results.json` records exercised revision/tree separately from checkout
revision/tree, source mode, dirty state, host, viewport, observed path/body and
request/runtime outcomes. Matching files name state and 1280/390 width; no image
is tracked. `paired-evidence.json` joins only accepted states and proves the
final browser runs share one `admin/src` Git tree despite test-only follow-ups.

Run `node admin/e2e/finance-mock/implementation/compact-tasks.mjs` with
`FINANCE_COMPACT_BASE=1` or `0` for each side. Run
`node admin/e2e/finance-mock/implementation/compact-task-decisions.mjs` for its
paired base/final pass. Set the ports, fixture flag, Chrome path and external
evidence directory described above; acquire the named mutex around heavy work.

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

## Revisions and pushed commits

Verified integration head before this report-only update: `d7468fb0fe2810a003406628eb269fe3f4a1cc1d`.
Repository tree: `e29978e8a6291d1b759087f07df4e9bfceda3886`.
Verified admin source tree: `b7eba5bd08fc733f12da509bf7cabb6b98a83b62`.
Base tree: `df3ae2b01e7d52cd4e78931ad8cc291e26bfbbb1`.
Main paired replay used `1117d75f1ce839dc96acfe0adfdaa03c31267119`;
the decision replay used `d7468fb0fe2810a003406628eb269fe3f4a1cc1d`.
Their admin source trees match; subsequent report/gate prose changes do not alter product code.
All scoped implementation/test commits were pushed immediately, in this order:

```text
c9279b52362b2d747216528542724e85a2aaa38c
fc5bcc385d05b7d54dd81c4a7876faaf0bafe848
f6f672f35eb566669c123e4c7b6b19c2adaad3f1
38f414685374ede97af0e7b242c8fa33e4e4b722
811349bec530a6dfd585cec6acdb71239cb5e7b0
86378b45c6a38a79e8b6daaecf0d9bbfad723701
d8aa8803681dce7dc3152265a0381e31fbf7047f
eede646007b0b2c9942fa9383e09aefb5e3581d7
3952ccbf671d5313181d9a7093fcf4225d779b2e
95ae851cf89b71955aae535f970bf024ed421427
e7248fc93507ffa97f3c0ead1e1cfd6506dc17ac
fde36ec096620a388a81a39cc155af1910b89dea
9f531e827355f65a55c4a64e89a241d6ebc63876
48c7b2a459dab02c46c713ab3648c1c98e0f1b83
1117d75f1ce839dc96acfe0adfdaa03c31267119
d7468fb0fe2810a003406628eb269fe3f4a1cc1d
```

The final handoff also names the report-only commit and final repository tree.
The assigned worktree and remote branch are preserved for coordinator integration.
