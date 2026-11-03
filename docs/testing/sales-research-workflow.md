# Sales research workflow verification

The source workbook remains an ordinary saved Documents file. Its paged viewer
can link a separate native progress spreadsheet and download a selected-sheet
value copy with progress columns. Native spreadsheet import keeps its existing
cell limit. The original download preserves formatting, formulas and other
worksheets; the annotated value copy does not reproduce them.

## Browser evidence

The integrated browser exercised the actual shared file viewer and task-set form
against deterministic API fixtures on Maxis. The baseline is the original file
viewer at `620653da19`; screenshots use matching titles, theme and dimensions:
1280 × 900 desktop and 390 × 844 phone. The fixtures contain synthetic companies,
not the uploaded customer dataset. Images are in
[`assets/sales-research-workflow/`](assets/sales-research-workflow/).

The complete changed journey covers:

- Original file, paged preview, final row, alternate worksheet and empty sheet.
- Phone action menu and its Process rows doorway.
- Progress chooser, selected progress file, failed save and successful retry.
- Linked status and CRM/dossier links, unavailable progress, loading and source
  failure with retry and the original download still reachable.
- Annotated download preparation and failure.
- Existing task-set input before/after, then output with Keep original columns
  absent before and disabled/enabled after.

The same picker implementation serves task sets and newsletter import; this
refactor does not change newsletter import controls or behavior. New workbook
states have no prior screen equivalent; the paired original file is their
baseline. Browser UI tests remain local and are not added to CI.

## Focused checks

Maxis ran bounded Turbo checks with dedicated migrated PostgreSQL databases and
zero skipped database tests. The authority and route gates passed 43 tasks;
core recovery, billing project routing, human authority and worker receipts
passed their focused gates. Folder creation passed 28 tests and its worker build.
Workbook parsing, progress, exports, exact-version access and agent reading
passed their focused gates. Final integration lint, typecheck, workbook-read
and worker build results are recorded in the pull request.

A real-file parity check processed 73,580 worksheet rows including the header,
with 147 original columns. Every scalar value and row/column order matched the
annotated output; the original 52,832,550-byte file was unchanged. Export took
57.4 seconds with 729 MiB peak RSS on Maxis. This checks values, not workbook
formatting fidelity. Only counts and hashes were logged.

## Live acceptance

Before enabling recurring research, verify the signed-in selected-team flow:
original file preview; a saved and linked native progress sheet; original-row
and source-id verification; one real nested helper; saved CRM company/contact
and dossier with reciprocal links and read-back; then four coordinators and a
five-minute tick in one persistent thread. A configured target of 100 verified
profiles per Prague day does not establish measured daily throughput.

Unknown ownership or operator fields remain explicit research findings. Only
successful, deduplicated CRM and dossier saves count toward daily completion.
No outreach, posting, purchase or subscription is part of this verification.
