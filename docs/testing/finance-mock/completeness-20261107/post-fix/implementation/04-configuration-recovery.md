# Configuration-reference recovery

Root recovered the uncommitted tracked patch and five new source/test files from
`t3/finance-configuration-integrity`, worktree `t3-261840e3`, at base
`dd698b89b23f20b625c31f68298fd201045b7304`. The original worktree is untouched.
Recovery was applied in the integration worktree after all sixteen page-family
branches, preserving their field errors, recurrence facts and template review
rows.

Income forms now select and validate canonical active category IDs. A category
rename does not rewrite posted cash. Schedules and templates keep stable account
and category references; renaming an account changes the displayed label without
breaking an occurrence. An archived account stays invalid until the person
chooses an active one. The existing shared validation result drives both the
save rule and rejected controls, including missed-entry and template forms.

Dated manual rates support all six existing report currencies, exact pair/date
selection and integer-minor conversion. Unsupported, nonpositive, nonfinite and
equal-currency rates are refused. Conversions outside safe integer bounds retain
the report's invalid-amount exclusion. Financial-year metadata includes a start
day; annual February 29 is refused rather than choosing a leap-day policy. Manual
report From/To values remain authoritative. No country tax policy is inferred.

The combined Turbo gate passes 345 cases with no failures or skips and no
database coverage. Scoped Finance/session-test ESLint passes. Strict types pass
over both the Finance UI graph and every Finance session test with Node and Vite
types. This also repaired two recovered chart test calls that omitted analysis
IDs and a nullable table-row assertion.

The local Maxis browser run passed at
`27f4443415d46543148becd0a6a9628cc6704c07`, with 34 capture/result records
across desktop (1280) and phone (390), no runtime errors and no API requests.
It exercised category creation/rename, account rename and missed-occurrence
posting, dated GBP→CZK rate save/reopen/Cancel and report conversion, invalid
annual days, a saved 6 April start, Back discard and spanning-date metadata.
The matching baseline replay loaded
`dd698b89b23f20b625c31f68298fd201045b7304` and recorded 24 observations.
Screenshots and machine-readable results remain outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-configuration-recovery/{before,after}`.
Baseline observations characterize the old behavior; they are not acceptance.

The owning doorways remain Transactions → New transaction/Income, Scheduled
entries → a schedule → Edit/Review missed entry, Preferences → Categories,
Templates, Exchange rates and Reporting preferences. The local-only
`configuration-integrity-verify.ps1` runner exercises ordinary entry, validation,
Cancel/reopen, account rename/occurrence, exact rates and the year-start day at
1280/390. No backend, live provider, native, OCR, SSO or statutory acceptance is
claimed. Invoice/ledger recovery and dependent tax, credit and joined-export
contracts remain open.
