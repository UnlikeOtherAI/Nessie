# Receipt currency, lines and decisions — page finishing 03–04

Implementation is in progress. Rendered acceptance is pending; previous Finance runs are not evidence for this patch.

- Prepared checkout: `C:/Users/ondre/.t3/worktrees/Nessie/t3-23d3e79e`, branch `t3/finance-receipt-decision-layout`.
- Required base: `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Scope: all 21 IDs in layout groups 03 and 04. No backend, provider, database or native changes.
- Home/doorways: Receipts → receipt → Line items → line row/Add line; Receipts → Tokyo/Kuwait → rejected Mark ready → Check amount. Duplicate decisions retain Receipts → Duplicates → comparison → decision/history.

The existing receipt projection now presents committed line rows and currency-aware net/tax/total facts. One line opens the existing shared Dialog. Existing-line editing retains description, quantity, unit price, explicit net validation and custom tax rates; creation retains tax treatment. The canonical line reducer and `receiptLineTotals` still own validation and amounts. Cancel and Back discard only the line editor, and removal uses the existing blocking confirmation.

JPY/KWD guidance names their permitted precision on the amount field. Rejected amounts offer the existing correction dialog, sharing the same receipt draft. Its action reviews the corrected amount; it no longer promises to restore an original it does not write. Correction saves for review; Mark ready remains a separate action. No automatic rounding is introduced.

The original layout 03/04 and code-round-2 03/04 reports are historical inputs. Currency/line canonical stores, duplicate ownership, conflict selection and ledger matching already exist in the required base; this patch does not repeat those implementations. Shared controls and compact tasks remain the owners.

## Reproduction

Install this checkout's frozen dependencies and initialize `executor/`. On Maxis run the owned `admin/e2e/finance-mock/implementation/receipt-finishing.ps1` with `-Mode before`, `after` or `type`. It holds `Local\NessieFinanceVerification`, waits in 50-second intervals with progress, checks ports 6804/6805, verifies HTTP plus `@vite/client`, and closes its own browser/server in `finally`. `before` loads every Finance TypeScript/TSX and locale module from immutable Git objects at the required base through the existing source fixture. It never rewrites or switches another checkout. Evidence stays outside Git at `D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/03-04-receipt-decisions`.

The focused unit gate is `DATABASE_URL=postgresql://finance:finance@127.0.0.1:1/finance pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=1`; these browser-local tests make no database calls. Rendered flows, screenshots, final source/tree, page dispositions, L-series closure and integration hunks will be recorded after verification.
