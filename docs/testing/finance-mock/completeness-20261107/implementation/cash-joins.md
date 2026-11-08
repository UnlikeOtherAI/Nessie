# Cash and evidence handoffs

Receipt tasks now carry their owning receipt, return route, selected cash and
draft identity. Cash corrections retain the original expense and a separate
dated correction. Cash supporting an allocation cannot be deleted or reduced
below the allocated amount until the person reviews that allocation.

## Ownership and source

- Prepared checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-53e71c42`.
- Branch: `t3/cash-evidence-joins`.
- Confirmed clean base: `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`.
- Maxis, Windows, Node 24.19.0, own frozen pnpm install with ignored scripts;
  executor initialized at the existing pin. No borrowed dependencies, checkout
  creation, delegation, PR, merge, watch, database, native or provider work.
- Read the requested instructions, integrated domain contracts, original reports,
  assigned code findings and relevant layout reports. Historical probes and
  generated inventory are unchanged. Unslop and the UI design guidance apply.
  ChatterBox tools were not exposed; no board use is claimed.

## Scoped findings

This implementation addresses C02-009/C04-006, C06-006, the new-transaction
handoffs in C07-001/002, C16-002/003/008, C10-007 and C18-009. Browser acceptance
is pending at this first implementation checkpoint; none is yet claimed closed.
C16-003's report aggregates belong to the reporting tranche. Supplier identity,
defaults and merge remain with the supplier tranche. Layout framework changes,
home/agent consumers, accountant review and source benchmarking remain outside
this handoff scope.

## Typed seams and integration

- `selectLedgerMovement(session, movementId, taskOrigin?)` is the canonical
  selection mutation. It writes `records.ledger.selectedMovementId` and the
  derived authored selection together. Receipt/schedule/business opens invoke it
  after their reducers. `taskOrigin` retains kind, owner ID and return route.
- `receipts.movementTask` adds optional `selectedMovementId` and `draftId` to its
  existing owner/mode/return/evidence contract. Create consumes committed receipt
  values and the active account in that currency. Choose retains a candidate
  until Link. Save consumes the task once; Cancel/Back discard its draft.
  The original-file callback/team fences and source authority remain intact.
  Credit notes prefill a positive expense refund, with a translated type choice.
  `discardCashTask` retires the draft identity and its owned file selection;
  `cancelledDraftIds` refuses stale Save replays. `useCashTaskRetirement` observes
  the existing navigation layer when history Back reveals a retained owner.
  Existing evidence views retain receipt and movement query IDs together.
  `intake.sourceView.movementId` scopes the existing source selection; selecting
  another linked receipt cannot read the first source by accident. Multiple
  linked receipts have explicit per-receipt unlink decisions.
  Import Undo also consults the canonical receipt association, preserving cash
  linked by a receipt task even when its old `evidenceId` field is empty.
  `canUndoLedgerImportMovement` supplies both the review count and mutation
  eligibility, including allocation, statement and receipt protection.
- `cash-handoff.ts` runs after all domain reducers. It never reads the override
  map as a complete ledger. `cash-handoff-presentation.ts` reuses the existing
  lists, forms, rows and route inventory for evidence and candidate selection.
  `replaceFinanceBody` retains only the actual header and optional divider;
  divider-free evidence pickers cannot retain an authored candidate beside the
  canonical choices. OfficeLab's PDF and email receipt remain distinct choices;
  filenames distinguish their otherwise identical financial details.
- `cash-allocation-policy.ts` guards the ledger commit primitive and editor
  decisions. Allocation recovery opens the owning existing payment surface.
  Unlink/reallocation use its existing confirmation; refund-supported allocations
  remain protected. Relink revalidates live cash, currency, sign and capacity.
  Refund allocations use that same confirmation and stable allocation selector,
  including the CN-1082 calendar alias. A cash-deletion guard cannot trap the
  person on a refund surface without its unlink recovery.
  Capacity uses integer ledger minor units: the retained GBP/EUR `0.29` case
  cannot be rejected because binary floating arithmetic produces `28.999…`.
- `CashCorrection` retains the original movement snapshot, prior effective total,
  reviewed corrected total, date, reason and stable correction movement ID.
  Review and Confirm are separate. Correction movements use `correctionOf`, the
  original account/currency/category and signed difference. They are adjustments,
  not provider refunds. The original statement and source bytes remain intact.
- Rent's actual seeded November movement is linked explicitly as `rent` in the
  schedule occurrence. It is no longer described as a missed entry. Software's
  missing occurrence remains independent. Generated history reads actual IDs
  through `financeMovement`, including both transfer legs and tombstone checks.
- The existing route adapter retains `receipt`, `movement` and `schedule` query
  identities. Missing movement queries resolve to the list instead of OfficeLab.
  The shared surface registry declares these query keys; no router was added.

Shared integration patches are confined to the existing Finance composition:
`finance-transition`, `finance-record-presentation`, `finance-records`, ledger
model/identity/transactions/imports/import-presentation/facade, receipt model/editor/record/files/route and intake model,
business model/record/projection/settlement, schedule record/form/settings seeds,
`FinanceMockScreen`, `FinanceRecordActions`, `MockNodes`, `MockFields`, `FinancePage`, the Finance
surface query declaration and seven Finance locale catalogs. These patches
preserve all other domain fields/reducers. The existing translation path accepts
label interpolation and translated select options. Three foundation tests now use canonical
selection, an explicitly archived choice and an explicitly missing occurrence;
their original assertions remain covered.

## Verification checkpoint

- Focused Turbo `test:finance-session`: **155 pass**, zero failures/skips, with
  exported dummy `DATABASE_URL`. These are pure frontend tests, **no DB coverage**.
- Translation lint: all seven locales. Navigation declaration/action gate: pass,
  including seven root regression tests. Source parity retains all 547 desktop
  and 547 phone screens. Focused ESLint and strict pure-module TypeScript are
  rechecked before the browser acceptance revision.
- Heavy type/browser jobs acquire `Local\NessieFinanceVerification` in at most
  60-second intervals, print waiting progress and release in `finally`.
- Owned browser runner: `admin/e2e/finance-mock/implementation/cash-joins.mjs`;
  wrapper: `cash-joins-verify.ps1 -Mode browser`. Suggested ports 6660/6661 are
  checked first; only the owned Vite fixture starts and verifies `@vite/client`.
- Evidence root, outside Git:
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\cash-joins`.
  The actual-base mode reads the pinned base directly through Git/Vite without
  switching or writing a checkout. Final Before/After paths, revision receipts,
  observed flows and image inspection are recorded after the accepted replay.

An initial baseline attempt stopped on an incorrect harness expectation:
the existing evidence Return opens the transaction editor. Its failure artifact
is retained and is not a product failure or acceptance receipt.

No live SSO, financial API, backend storage, provider, OCR, native installation,
statutory accounting or accountant readiness is established by these checks.
