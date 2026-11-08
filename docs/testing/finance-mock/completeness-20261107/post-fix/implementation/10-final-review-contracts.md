# Final review contract repairs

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

Browser acceptance is pending. The local-only `final-residuals.ps1` journey uses
the actual base `d0f090f852`, current source, headless Chrome and 1280/390 widths.
Evidence is outside Git at
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-final-residuals`.
The broader family replay still has unresolved receipt, scan and statement
checks, plus earlier unaccepted families. No combined acceptance or statutory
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
