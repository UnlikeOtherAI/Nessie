# Integrated Finance acceptance

All 16 page families have accepted local headless browser receipts at 1280×900
and 390×900 on Maxis. The 348 historical finding rows retain their IDs and
item/family dispositions in the delivery ledger. [Delivery PR #1652](https://github.com/UnlikeOtherAI/Nessie/pull/1652)
records the embedded screenshot pairs, required CI checks and merge state.

## Revision and verification boundary

The final behavioral product revision is `e606216f65689bc08f67422d323656073428a2bf`. Later
commits through `0da2c0e907` change acceptance scripts only; `git diff e606216f65
0da2c0e907 -- admin/src` is empty. Earlier families retain their recorded source
revisions below; later changes were replayed through their affected flows. This
is a scoped receipt matrix, not a claim that every family ran at one Git SHA.
Delivery lint also wraps acceptance-script and FinancePage lines and removes
unused probe bindings. Integration adopts main's isolated Remember preparation
and removes the temporary image compiler additions. These edits change no
rendered Finance behavior.

The focused Turbo gate passes 391 units without failures/skips or database
coverage. Strict Finance types, scoped lint and seven-language translation checks
pass. Browser receipts report no runtime errors or financial API calls. Final
root guards pass in `final-merged-root-lint.log`. CI is checked separately from
these local receipts on the linked delivery PR.

All evidence is outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107`. Family paths below are
relative to its `page-finishing/` directory. The final accepted three-check index
is `final-accepted-checks.json`; it supersedes failed runs only by check name.
Original failures and incorrect early summaries remain preserved.

## Final contract and screenshot-review repairs

The focused final-residual run passes at `6fa5fd334b`: 18 captured states and
12 flow receipts, including real JSON/CSV bytes and desktop visible-text geometry
with no clipped values. The document tranche passes at `bd0e2c8fad`: six states
and six flows for numbering/clash recovery, unlink-to-handoff joins and Czech
rate entry. Their matching baseline is `d0f090f85296fe6566bb5a4026c9b1b9c4865e59`.
See [contract dispositions](10-final-review-contracts.md) and
[the completed screenshot review](11-final-visual-repairs.md).

Payment/refund selectors now retain stable account IDs through review, cash
posting and allocation readback. Ambiguous legacy labels are refused; options
follow the addressed invoice currency. The browser creates a second Reserve
bank, chooses its #2 label, posts £123.45 and verifies both the allocation label
and saved cash account ID. Per-invoice Preview Back and all three travel-tag
doorways pass through ordinary controls.

## Group 01

**Home/access/Retail — bd0e2c8fad.** 86 inspected compositions; 22 captured states; 18 flows. Overview decisions, recovery, team switch, Retail account/receipt creation and source availability.

Receipt: `01-home-access/after/manifest.json`.

## Group 02

**Receipt review — bd0e2c8fad.** 42 inspected layouts; 14 captured states; six flows. Amount rejection, original viewing, Save/reopen, delete/Keep/Escape and first-receipt doorways.

Receipt: `02-receipt-review/after/manifest.json`.

## Group 03

**Receipt currency/lines and duplicate/conflict decisions — 13376a1c08.** Groups 03–04 share 46 observations and 24 captures. Precision, committed lines, source/canonical decisions and recovery use retained receipt identities.

Receipt: `03-04-receipt-decisions/after/results.json`.

## Group 04

**Duplicate/conflict decisions — 13376a1c08.** Uses the group 03 shared receipt; its observations are not counted twice.

Receipt: `03-04-receipt-decisions/after/results.json`.

## Group 05

**Intake/upload — 13376a1c08.** 42 inspected layouts; 54 captures; four flows. Actual file selection, per-file rejection, rule cancellation and upload recovery.

Receipt: `05-intake-upload/after/manifest.json`.

## Group 06

**Scan/damaged/locked recovery — a476c60332.** 60 inspected layouts; 60 captures; 18 flows. Manual/extracted review, invalid amounts, replacement bytes, page order and unavailable camera.

Receipt: `06-scan-recovery/after/manifest.json`.

## Group 07

**Originals and cash evidence — 6fa5fd334b.** 72 captures; eight flows with original-byte downloads and explicit unavailable-file outcomes. Original viewer, evidence linking/unlinking, cancellation and page navigation.

Receipt: `../implementation/source-evidence/after/after/2026-11-08T10-34-59.652Z/manifest.json`.

## Group 08

**Accounts — 05fcce9e71.** 31 captures and 12 flows. Creation/validation, adjustment history, archive/restore, canonical schedule replacement, child accounts and language settings.

Receipt: `08-accounts/after/manifest.json`.

## Group 09

**Transaction editors/lists/calendar — 0da2c0e907.** Groups 09–10 share 108 inspected compositions and 56 flow checks. Evidence detours preserve drafts; tag/calendar returns, bulk decisions, income/child cash, validation and WebMCP search pass.

Receipt: `09-10-transactions/after/results.json`.

## Group 10

**Transaction lists/calendar — 0da2c0e907.** Uses the group 09 shared receipt; its observations are not counted twice.

Receipt: `09-10-transactions/after/results.json`.

## Group 11

**Imports/statements/reconciliation — 4ef9bf676a.** Groups 11–12 share 94 receipts covering reviewed imports, row identity, corrections, selection, pause/finish/reopen, retained snapshots and shared Help/WebMCP.

Receipt: `11-12-statements/after/results.json`.

## Group 12

**Reconciliation — 4ef9bf676a.** Uses the group 11 shared receipt; its observations are not counted twice.

Receipt: `11-12-statements/after/results.json`.

## Group 13

**Invoice editors/design/remainder — e606216f65.** Groups 13–14 share 40 captured states and 40 flows. Independent invoices, preview return, notes/lines, removal/Restore/discard, issue, delivery approval, payment and Help/WebMCP.

Receipt: `13-14-invoice-editors/after/results.json`.

## Group 14

**Invoice design/remainder — e606216f65.** Uses the group 13 shared receipt; its observations are not counted twice.

Receipt: `13-14-invoice-editors/after/results.json`.

## Group 15

**Invoice issue/delivery — d50dcfb89f.** 74 receipts; 73 captures. Credit decisions, PDF requests, sending/reminder recovery, invoice settings, nested dismissal and shared Help/WebMCP.

Receipt: `15-invoice-delivery/after/results.json`.

## Group 16

**Payments/credits/refunds — 8d871f96a5.** 92 captured observations; 16 flows. Same-name account posting/readback, partial and full payments/credits, new/existing refunds, correction recovery, all seven locale layouts and shared Help/WebMCP.

Receipt: `payments-refunds/after/results.json`.

## Group 17

**Suppliers — 8d871f96a5.** 44 captures; 54 observations. Supplier editing/merge, scoped documents/defaults, payables and new/existing payment review with parent cancellation. Both widths pass at one unchanged revision.

Receipt: `17-suppliers/after/results.json`.

## Group 18

**Schedules/templates — a476c60332.** 92 receipts. Recurrence ending choices, required/amount/account/date rejection, retained templates/destinations, ordinary generated entries and dismissal/reopen.

Receipt: `18-schedules-templates/after/results.json`.

## Group 19

**Reports/preferences — a476c60332.** 66 inspected compositions; 28 captured states. Required immutable baseline and final source both pass: tags, balances/activity, source transactions and saved None/Account/Tag analyses.

Receipt: `19-reporting-settings/after/manifest.json`.

## Group 20

**Agents/scenarios — b072a59a24.** 54 inspected compositions; 28 captures; 14 flows. Actor handoffs, exact messages/access, selected proposals, local approval/export outcomes, shared Help and WebMCP.

Receipt: `20-agents-scenarios/after/manifest.json`.

## Limits

The four final source/accountant reports and their probes are integrated; legal
citations were not independently rechecked where their authors marked them as
inherited. A passing characterization probe reproduces observations and is not
browser acceptance. The repairs above have their own product checks.

No financial backend/provider, OCR, durable accounting store, live SSO, native
build, VAT entitlement, filing service or statutory-readiness verification is
claimed. Imported wireframe prose remains English where the brief permits it;
new controls use the seven supported catalogs.
