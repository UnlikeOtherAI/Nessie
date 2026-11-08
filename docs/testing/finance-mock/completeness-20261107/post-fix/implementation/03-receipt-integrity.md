# Receipt arithmetic and retained-original integrity

This tranche owns PF01-002, PF01-004 and the confirmed Group05 invalid-upload
Cancel owner. It does not change receipt-list identity, tax-document records,
accountant exports, card-payment presentation or page-family composition.

## Source and authority

- Prepared checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-03e5c87d`.
- Branch: `t3/finance-receipt-integrity-fixes`.
- Confirmed clean required base: `dd698b89b23f20b625c31f68298fd201045b7304`.
- Maxis, Windows, Node 24.19.0; own frozen dependencies and source aliases.
- No checkout creation, delegation, child PR, merge, watch or ChatterBox call.
  Historical reports, delivery.md and both supplied reference repositories are
  unchanged. No financial API, provider, OCR, inference, native or database work.

The four post-fix reviews inspected `9d63a5afad`; that revision is historical.
Acceptance here must exercise the required base and the committed final source.
A probe that confirms a failure is reproduction evidence, not a product pass.
No tax-policy or statutory-readiness claim is made by this arithmetic rule.

## Contracts

`receipt-decimal.ts` is a local exact-decimal primitive, not a shared package.
`receiptDecimal` parses unsigned decimal text into a BigInt numerator and power
of ten denominator. `roundReceiptMinor` rounds a positive ratio half-up and
refuses results beyond the canonical safe-integer minor-unit range. For each
receipt line, price is already in the owning currency's minor units; quantity
has at most six decimals. Round line net once, then round tax from that rounded
net and the exact percentage (at most four decimals), then add integer net and
tax. Document comparisons sum those line minor units exactly. GBP/EUR/USD/CZK
have two places, JPY zero, KWD three under the existing currency contract.
Unknown treatments remain unresolved. Future invoice work can reuse these local
exports after explicitly choosing its own rounding boundary; this does not
implement an invoice tax policy.

`selectReceiptOriginal(session, {receiptId, sourceId, page?}, screens)` is the
explicit original-byte selector for later consumers. Page is zero-based. It
checks the actual receipt/source identity and deletion/availability, returns the
retained File/Blob or explicit missing bytes, and never substitutes a primary or
another document. It reads the sole `ReceiptRecord.sources` store. Picked files
remain opaque originals with `pages: ['file']`; the shared viewer renders them.
Only known authored SVG pages have authored byte fixtures.

The receipt remains the home. Its detail/Duplicate view lists retained source
IDs; duplicate comparison binds each side to its committed fields, filename and
active source. View original opens the existing original surface and shared
viewer; Download uses the same exact selector and download owner. Replaced
sources remain individually reachable. Viewing an older source never changes
the receipt's primary `sourceId`. Confirm duplicate selects the alternate ID
for its Duplicate readback and retains the canonical movement association.

`?receipt=…&source=…&sourcePage=…` retains the exact original address through
the existing route ledger and task origin; `sourcePage` is one-based in URLs.
`sourceView.page` is zero-based. Missing pages offer Previous/Return/replacement
without fake bytes. Source attachment tasks retain the original address on
return; replacement intentionally selects the new primary and requires review.

Explicit Cancel on `upload_invalid` clears its actual `upload:<owner>` draft.
Choose files again and Back/Escape on that validation page do not discard it.
Late picker callbacks cannot revive a canceled selection token.

## Shared integration edits

- `receipt-model.ts`: exact line totals/comparisons; optional source-task view.
- `receipt-lines.ts`: exact validation/net formatting; existing line IDs and
  edit/remove/Cancel ownership remain.
- `receipt-source.ts`: explicit selector, comparison projection and retained
  originals on Duplicate. `receipt-files.ts`: source page navigation, attachment
  return identity, explicit invalid-upload Cancel owner.
- `receipt-decisions.ts`: committed alternate selection after Confirm.
- `intake-model.ts`: optional source page in the existing source-view address.
- `receipt-route.ts`, `FinancePage.tsx`, `finance-surfaces.ts`: declared source
  query state and source/page scoping. No competing router is introduced.
- `FinanceMockScreen.tsx`: scope source query inputs and route exact comparison
  downloads through the existing attachment/download owner.
- `FinanceTaskPresentation.tsx`, `finance-task-navigation.ts`: preserve and
  validate source/page in the existing origin address. Shared primitives,
  finance-search, EmptyState and page-family layouts are untouched.
- Existing translated original controls/recovery text are reused; there are no
  new product strings. All seven locale catalogs must still pass verification.

## Verification

Focused unit coverage is `finance-session-receipt-integrity.test.ts`, discovered
by the existing Turbo `test:finance-session` task. Export a dummy DATABASE_URL;
this unit-only gate provides no database coverage. Headless local acceptance,
actual-base Before/final After pairs and revision/environment receipts are
recorded by `receipt-integrity.mjs` under the external evidence directory.
Root recovered both pushed commits into the integration branch. At clean
`82a2e0927e47d387dd6779aa7f88f2c7b3a86470` on Maxis, the combined Turbo gate
passed 265 cases with no failures or skips. Scoped ESLint passed. The strict
Finance UI graph passed at integration commit `d99d549db2`; the later source
doorway repair still needs the next combined typecheck.

The headless browser replay passed 12 states and 12 downloads at 1280/390.
Picked-original downloads were checked against the selected bytes; authored
original downloads recorded their size and SHA-256. The ordinary flow covers
fractional line validation, Cancel, save/Ready/readback, line edit/removal,
replacement, duplicate comparison/canonical choice, retained alternate access,
missing-page recovery, stale WebMCP reference rejection and invalid-upload
Choose again/Escape/Cancel. Each viewport asserts no runtime errors or API calls.
Root inspected desktop and phone comparison, duplicate readback and the actual
replacement in the shared attachment viewer.

The matching immutable-base replay at `dd698b89b23f20b625c31f68298fd201045b7304`
records eight states and reproduces all three original failures at both widths:
the penny mismatch, fixed comparison artwork after replacement and retained File
references after explicit validation Cancel. Final-only source/viewer states
have no equivalent base doorway. Evidence lives outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-receipt-integrity`.

The recovered browser runner needed active-task field locators and the existing
named recovery actions. Its combined replay also exposed duplicate current-source
controls in receipt review. The source projection now emits that doorway once,
with a focused regression, while older originals remain reachable. No database,
provider, native or statutory acceptance is claimed. Later page-family changes
require their own combined replay.
