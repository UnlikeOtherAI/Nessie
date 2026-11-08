# Final review contract repairs

The automated focused passes below are historical. The screenshot review later
rejected two rendered states; their repairs and final acceptance status are
tracked in [final visual repairs](11-final-visual-repairs.md).

The four final reviews are integrated. Their reports and pinned characterization
probes remain historical evidence; a passing characterization is not acceptance.

| Finding | Repair and focused regression |
| --- | --- |
| AW-01 | Account selects use IDs. Duplicate labels display stable ordinal numbers; ambiguous authored labels are refused. Regression posts, edits and transfers between same-name accounts. |
| AW-02 | Template application retains the explicit destination for new transactions and missed entries. The existing transfer owner reviews and commits the pair. |
| AW-03 | Archive validates a same-currency active replacement, updates every affected future schedule and archives in one transition. Invalid replacement preserves schedules and cash. Readback derives from the canonical schedule. |
| AW-04 | The report reducer refreshes the selected period before agent/export context capture. JSON/CSV regression checks a December handoff after a previously captured November report and frozen old files. |
| AW-05 | Handoff builds its report once and includes every balance account and source movement in its relationship closure. |
| FA01-001 / CZ-AF-01 | Existing supplier obligations have one retained representation used by totals, readback and handoff. SP-224 includes supplier Power, issue/due dates and amount; CN-1082 includes its negative amount and original OfficeLab receipt. Its absent authored date is explicitly disclosed. |
| FA01-002 | Reports and handoff derive current joins through the existing receipt selector. Exported cash links cannot reintroduce the historic evidence pointer after unlink. Cash itself remains unchanged. |
| FA01-003 | Receipt-file preview includes type, sign and signed amounts; downloaded bytes retain the original typed values and sign. |
| CZ-AF-02 | Both invoice and credit writers and candidate numbering share symmetric reference admission. Rejected saves preserve the editable draft. |
| CZ-AF-03 | The rate-direction label supports interpolation in all seven catalogs. |

Maxis focused Turbo gate: 387 tests pass, zero failures or skips, with no database
coverage claimed. Strict Finance source/test types, seven-language translations,
navigation declarations and prototype-source parity pass. Scoped lint passes
after wrapping the long assertions and option-label expression.

Focused browser acceptance passes. The local-only `final-residuals.ps1` journey uses
the actual base `d0f090f852`, current source, headless Chrome and 1280/390 widths.
Evidence is outside Git at
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-final-residuals`.
The broader family replay remains incomplete. No combined acceptance or statutory
readiness is claimed.

The base replay completed both widths and reproduced the account-ID, transfer
destination, false schedule replacement and stale report-period defects. The
first current replay reached all those flows at both widths, then a phone
assertion incorrectly asked for a desktop table-cell accessible name. Its image
inspection also caught a real positive credit total in the summary beneath the
signed table; that summary now uses the document sign. This run is not accepted.
The journey's optional `-Documents` tranche covers reference rejection/recovery,
unlink followed by export, and the Czech rate label through language settings.

Recovery harness corrections follow existing product contracts: receipt
net/tax/total mismatches mark Total; a locked-entry test first completes its
statement; nested reconciliation Cancel returns to setup before account Cancel;
the home journey retires the actual Finance tasks before using background menus.

Further image inspection replaced internal account IDs in duplicate labels with
stable ordinal numbers, corrected transfer guidance to display the current fee,
and named every schedule whose future account changes. The new copy is translated
in all seven catalogs. A regression also checks the credit table, summary and
typed export retain the same negative meaning.

The first three-check batch accidentally sampled Git's exit code after each
browser invocation. Its original summary is preserved externally as
`final-residual-results-incorrect-status-preserved.json`; the corrected summary
marks all three failed. Their logs and incomplete outcome records remain the
evidence. No acceptance relies on the original zero statuses.

## Accepted focused browser evidence

Maxis, headless Chrome, 1280×900 and 390×900; product revision
`13376a1c087c915b43cdf88051af99d36149daa4`, actual baseline
`d0f090f85296fe6566bb5a4026c9b1b9c4865e59`:

- Main tranche: 18 captured states, ten flow receipts, JSON and CSV actual byte
  downloads, no runtime errors or financial API calls. Final capture was clean.
  Same-name account posting/edit, transfer-template destination and commit,
  canonical schedule replacement and retained cash, December handoff account/
  movement/document closure, and signed receipt-credit table/summary all pass.
- `-Documents`: six captured states and six flow receipts. Credit-first numbering,
  rejected invoice-reference collision and editable recovery, ordinary unlink
  followed by report/handoff export, and Czech language choice followed by dated
  rate save pass. The single dirty file was the journey's corrected footer Save
  locator; no product source differed from the recorded revision.
- Images inspected include desktop duplicate-account choice and phone duplicate
  selection, transfer destination/current fee, archive confirmation, December
  handoff, credit table plus signed summary, duplicate-reference recovery and
  Czech rate direction. No clipped values or horizontal viewport overflow were
  found in those inspected states.

Main evidence remains in `integration-final-residuals/{before,after}`; document
evidence is in sibling `integration-final-documents/{before,after}`. Their
`results.json` files have explicit completed outcomes. Latest check status is in
`final-document-results.json` and `final-residual-results.json`; earlier failed
images are superseded only where the accepted run rewrote the same state.

The serial broader replay is running in
`D:/BuildArtifacts/nessie/finance-completeness-20261107/final-acceptance-replay-20261108`.
Receipt decisions passed (46 observations, 24 captures). Home/access reached a
read-only details return failure; its helper now waits for the shared navigation
settlement before interacting. Receipt review exposed the current label
`Total amount`; the harness now asserts the rejected mismatch on that actual
field. These two harness corrections still need replay. No product acceptance
is inferred from them.

## Current accepted checkpoint

All 16 families now have accepted desktop/phone receipts. The [current integrated
acceptance](12-integration-acceptance.md) records exact revisions, flows, counts,
superseded failures and scope limits. Earlier pending statements in this report
describe its historical checkpoint. Final PR/CI delivery is tracked separately.
