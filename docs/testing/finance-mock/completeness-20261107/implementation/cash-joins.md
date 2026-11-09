# Cash and evidence handoffs

Receipt tasks now retain their owning receipt, return route, selected cash and
draft identity. Dated corrections retain the original expense and a separate
reviewed adjustment. Allocated cash cannot be deleted or reduced below its
allocation until the person makes an explicit allocation decision.

## Source and scope

- Only writable checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-53e71c42`.
- Branch: `t3/cash-evidence-joins`.
- Confirmed clean prepared base: `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`.
- Base tree: `df3ae2b01e7d52cd4e78931ad8cc291e26bfbbb1`.
- Accepted source: `489734a100f84c3eafbc08f22de2d7c0161e791e`.
- Accepted tree: `00249cef761ed0dc11676f3f56ca1ae7f4c4a47c`.
- The final report commit changes documentation only. External `handoff.json`
  records the delivery head/tree, every pushed commit and exact changed paths.
- Maxis, Windows, own frozen pnpm install with ignored scripts; executor initialized
  at unchanged `18f9051fbad098de9f39a99696b58ff88c334729`. No borrowed dependencies,
  checkout creation, delegation, PR, merge, watch, database, native or provider work.
- Read the requested AGENTS, UI design, Unslop, navigation/overlay/native-shell,
  testing, Finance, original/code/layout reports and integrated domain contracts.
  Historical probes, generated inventory and root-owned `delivery.md` are unchanged.
  ChatterBox tools were not exposed; no board use is claimed.

| Prior IDs | Fixed and verified in this tranche | Open or outside scope |
| --- | --- | --- |
| C02-009, C04-006 | Receipt-owned Create/Save commits once. Search/Choose confirms the actual existing cash; receipt readback opens that cash. Cancel/Back discard only the task. | Broader receipt review/duplicate decisions stay with their owner. |
| C06-006, C16-002 | Reviewed dated adjustment, validation and Confirm; retained original, statement and evidence; reciprocal original/correction doorways and history. | Dated report aggregate consumption/acceptance stays with reporting/root. |
| C07-001/002, new-transaction portions | Committed receipt prefill; evidence choice/attachment and detours preserve draft values; unsaved tasks cannot mutate another cash record's evidence. Cancel/history Back and stale Save are guarded. | Receipt-only editors and broader file/capture findings stay with the integrated receipt/intake owners. |
| C10-007 | Calendar invoice, calendar/tag supplier payment and refund aliases use the owning payment's current allocations and recovery controls. | No filter/layout framework or supplier identity/default/merge work. |
| C16-003, cash/business join | Stable new/existing cash relations, account/currency choices, integer allocation capacity and explicit recovery before deletion/shrink. | **Partial overall:** aggregate reports remain open in the reporting/root tranche. |
| C16-008 | New cash selectors exclude archived accounts, store account identity/currency and revalidate at confirmation. Historical cash remains reusable. | No real bank/provider account verification. |
| C18-009 | Historical rent uses actual `rent` cash; generated scope retains actual movement IDs, transfer legs, return route and query identity. Deleted entries cannot fall back to OfficeLab. | Other schedule/template/default/rate work stays settings-owned. |

Supplier identity/default merge, report aggregates, filters, layout framework,
home/agent consumers, source benchmarking and accountant review are outside this
handoff. Root owns final integrated acceptance and the unified PR.

## Typed seams

- `selectLedgerMovement(session, movementId, taskOrigin?)` writes canonical
  `records.ledger.selectedMovementId` and the derived authored selection together.
  Receipt/schedule/business opens invoke it after their reducers. Typed origin
  carries its kind, owner ID and return route.
- `receipts.movementTask` adds optional `selectedMovementId` and `draftId` to the
  existing owner/mode/return/evidence contract. Create consumes the actual
  committed receipt and an active account in that currency. Choose retains a
  candidate until Link. Save consumes the task once; Cancel/Back retire its draft.
  `cancelledDraftIds` refuses stale Save. `useCashTaskRetirement` observes the
  existing overlay-layer lifecycle when history Back reveals a retained owner.
- `cash-handoff.ts` runs after domain reducers; it reads canonical ledger selectors,
  never the override map as all cash. Receipt relations stay solely in `byId`.
  Credit notes prefill positive expense refunds. Picker rows distinguish the
  legitimate OfficeLab PDF and email receipts by their actual source filenames.
- Route adapters retain `receipt`, `movement` and `schedule` IDs, including explicit
  existing query values. `intake.sourceView.movementId` scopes source selection.
  Bytes remain on `ReceiptSource`. Multiple linked receipts have independent
  unlink decisions. Missing/deleted identities cannot choose an ambient sibling.
- `cashMutationBlocked` guards the ledger commit primitive and editor. Recovery
  opens the existing owning payment, using existing confirmed unlink/reallocation.
  Relink checks live cash, currency, sign and capacity. Capacity uses integer
  ledger minor units, including GBP/EUR 0.29. Refund recovery selects CN-1082,
  never an unrelated ambient invoice allocation.
- `canUndoLedgerImportMovement` supplies both import Undo review and mutation
  eligibility. Canonical receipt, allocation and statement protection agree with
  the review count and actual removed/retained IDs.
- `CashCorrection` retains original snapshot/ID, prior effective total, corrected
  total, date, reason and stable adjustment ID. Review and Confirm are separate.
  `correctionOf` records use original account/currency/category and signed delta,
  with `kind: adjustment`; they are not provider refunds. Original statement and
  sources remain intact. Retained correction/original amounts resist destructive
  mutation. Original purchase reference is shown in the review.
- Historical November rent is explicitly the `rent` occurrence; it cannot create
  another £800 cash record. Generated history reads `financeMovement`, both
  transfer legs and tombstones. Software's missing occurrence stays independent.
- `replaceFinanceBody` retains only actual header/optional divider, avoiding an
  authored first body node beside canonical replacements on divider-free pages.

## Exact shared patches

The following filenames are relative to
`admin/src/components/features/finance/` unless a repository path is shown.
Preserve other reducers/fields when integrating these seams.

| Files | Integration requirement |
| --- | --- |
| `ledger-model.ts`, `ledger-identity.ts`, `ledger-record.ts`, `ledger-transactions.ts` | Canonical selection, typed origins, cloned snapshots, retired draft IDs and commit-level allocation/correction guards. |
| `ledger-imports.ts`, `ledger-import-presentation.ts` | Shared Undo eligibility and honest review/removal counts; receipt-linked cash remains protected. |
| `receipt-model.ts`, `receipt-record.ts`, `receipt-editor.ts`, `receipt-files.ts` | Optional movement task IDs and canonical receipt associations; preserve existing file callback/team/source fences. |
| `receipt-route.ts`, `intake-model.ts` | Explicit receipt/cash/schedule route identity and optional source-view movement ID; no copied source bytes. |
| `business-model.ts`, `business-record.ts`, `business-projection.ts`, `business-settlement.ts` | Stable account IDs, integer capacity, live candidates and payment aliases. Keep sibling supplier data/defaults. |
| `schedule-record.ts`, `schedule-form.ts`, `settings-model.ts` | Actual historical rent ID, generated movement scope, active accounts and post-reducer selection. |
| `finance-transition.ts`, `finance-record-presentation.ts`, `finance-records.ts` | Compose owned modules last, add `correctionOf`, preserve actual header boundary. |
| `FinanceMockScreen.tsx`, `FinanceRecordActions.tsx`, `MockNodes.tsx`, `MockFields.tsx` | Scoped callbacks, existing-layer retirement, existing confirmations, translated label interpolation/select options. |
| `admin/src/pages/FinancePage.tsx`, `admin/src/navigation/finance-surfaces.ts` | Pass and retain the three query IDs in the existing route framework. |
| `admin/src/i18n/locales/{en-GB,en-US,cs,de,es,fr,it}/finance.json` | Keep all cash control/error/help translations; picker title reuses `intakeFiles.receiptEvidence`. |
| `admin/test/finance-session-{business,receipts,settings}.test.ts` | Narrow fixture migrations: canonical selection, explicitly archived choice and explicitly missing occurrence. Original assertions remain covered. |

Owned additions: `cash-handoff.ts`, `cash-handoff-presentation.ts`,
`cash-allocation-policy.ts`, `cash-correction.ts`, `cash-integrity-presentation.ts`,
`useCashTaskRetirement.ts`, `admin/test/finance-session-cash-joins.test.ts`,
`admin/e2e/finance-mock/implementation/cash-joins.mjs` and
`admin/e2e/finance-mock/implementation/cash-joins-verify.ps1`.
No domain module was mass-rewritten.

## Checks and environment

- Focused Turbo `test:finance-session`: **155 pass**, zero failures/skips; includes
  24 owned regressions. Dummy exported `DATABASE_URL`; **no DB coverage**.
- Focused ESLint: Finance modules, FinancePage, owned test and browser runner pass.
- `pnpm lint:translations`: all seven locales pass.
- `pnpm lint:navigation-surfaces`: pass, including seven root regression cases.
- Source parity: all 547 desktop and 547 phone screens/routes retained; the
  inventory/hash/navigation checks also run in the focused unit gate.
- Strict pure graph type check passes, rooted at transition, record presentation
  and owned test: `--noEmit --strict --skipLibCheck --target ES2022 --module ESNext
  --moduleResolution Bundler --esModuleInterop --resolveJsonModule`.
- Every changed code file is below 500 lines. `git diff --check` passes.
- Full admin typecheck/build, production bundles and native builds were not run.

```powershell
$env:DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/finance_pure'
pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=2
pnpm lint:translations
pnpm lint:navigation-surfaces
pnpm exec eslint admin/src/components/features/finance admin/src/pages/FinancePage.tsx admin/test/finance-session-cash-joins.test.ts admin/e2e/finance-mock/implementation/cash-joins.mjs
```

Heavy type/browser jobs use `Local\NessieFinanceVerification`, waiting in at most
60-second intervals and releasing in `finally`. Host load/free RAM are checked
on acquisition. The accepted run acquired at 23% CPU/about 18.5 GiB free RAM.

## Browser acceptance

Evidence root outside Git:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\cash-joins`.
Accepted set is **only `rendered/`**; earlier attempts remain as diagnostics.

- `rendered/before/results.json`: clean actual pinned base above, **34 captures**.
- `rendered/after/results.json`: clean accepted source above, **60 captures and
  30 observed flows**, 15 at each viewport. Zero recorded Finance API requests,
  console/page runtime errors and horizontal overflow; final context assertions pass.
- MAXIS Windows, Node **24.19.0**, headless installed Chrome **156.0.8078.80**,
  **1280 × 900 / 390 × 900**, **en-GB**, **Nessie** theme, admin **6661**.
- No API fixture or database. Ports 6660/6661 were checked before starting only
  the owned Vite fixture; HTML contained `@vite/client`. Both ports are closed
  after verification.
- `capture-index.json` gives every path/PNG SHA-256, **34 matched Before/After
  captures** and observed flows. `pr-pairs.json` omits unchanged source/data-only
  journey readbacks. New task outcomes/recovery states identify the missing
  functioning base equivalent. Root must upload images and embed labelled
  side-by-side Before/After cells; no screenshots are tracked.
- `rendered.log` records serialized type/base/final results. Latest lightweight
  check outputs are `checks/final-{unit,lint,translations,navigation}.log`.
- Wrapper: `admin/e2e/finance-mock/implementation/cash-joins-verify.ps1 -Mode evidence`.
  Set `FINANCE_EVIDENCE_DIR` to a fresh external directory. It runs strict type,
  pinned base then final under one mutex. `-Mode type` and `-Mode browser` remain
  available. Base source is read through Git/Vite, without a checkout switch.

At both widths, ordinary Finance menu → Receipts → OfficeLab → review → Ready
worked. The changed main/invalid/cancel/recovery paths observed were:

1. Receipt Create, edited £84/`CASH-JOIN-84`, evidence detour, Save, exact receipt
   cash reopen. Credit note created positive refund. Choose/Search retained
   Harbour's actual £24.60 cash, original file and independent evidence unlink.
2. EUR prefill and active account, rejected NaN, header Back, explicit Cancel,
   fresh €49 Save. Retained split/single history Back discarded a €666 draft and
   reopened €49. Actual PNG attachment stayed task-owned; Cancel retained saved
   cash/evidence. OfficeLab PDF/email choices were distinct and each appeared once.
3. Historical rent scoped to actual £800 cash; calendar invoice/power/tag/refund
   aliases showed owning allocations and recovery controls. CN-1082 delete guard,
   review, Cancel, confirmed unlink and explicit restoration worked.
4. Real November reconciliation, locked expense, rejected date in closed statement,
   then £110 corrected total on 9 November/reason. Confirm retained −£120 original
   and separate +£10 adjustment; reciprocal original/correction doors worked.
5. Allocated £450 deletion blocked, owning INV-014 review/unlink confirmation,
   explicit deletion/list absence. Team retirement restored fresh state. Existing
   £0.29 payment left INV-013 £299.71 due. Archived Main was absent; selected
   Reserve bank owned newly created cash.
6. Existing finite CSV review imported six rows. Receipt Search/Choose linked
   OfficeLab to Studio Cleaners. Undo offered five eligible removals, retained
   that receipt-linked cash and let its receipt reopen the retained entry.

Actual desktop/phone images and text were inspected, including candidate/source
filenames, created cash, EUR error, receipt/cash confirmation, later correction,
original/adjustment doors, alias controls, allocation guards, archived account and
import Undo. Final aliases have settled page content and navigation. All final
text receipts were checked for unfinished loading output. Earlier screenshots
with loading content, locator errors or partial flows are not accepted evidence.

## Self-review and limits

Security/architecture: no server identity/profile store, new API/provider/OCR
operation or mirrored Finance authority. Bytes remain on ReceiptSource; existing
file/team fences remain. Canonical typed references, snapshots, replays,
tombstones and selected-team retirement have regressions. Allocation recovery is
an explicit confirmed decision; paid history is never silently rewritten.

Brief/UI: authored inventory, existing navigation, shared Help, assistant, overlay
and confirmation framework remain. Added Nessie controls/errors/help use seven
locales; imported financial prose remains English. No reset/catalogue or visible
mock/prototype announcement was added. State remains frontend-only in the existing
selected-team session lifecycle.

No live SSO, financial API/backend persistence, provider/OCR, native installation,
statutory accounting, DB coverage or accountant readiness is claimed. Report
aggregate consumers and unified post-integration/browser/accountant/source
benchmark review remain root work. The assigned checkout/branch remain available
for integration. No PR, merge or other checkout cleanup was performed.
