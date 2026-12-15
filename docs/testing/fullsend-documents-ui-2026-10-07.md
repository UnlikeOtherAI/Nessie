# FullSend Documents and spreadsheet UI evaluation — 7 October 2026

## Proof scope

Supporting production UI evidence plus a separately sourced, read-only
production persistence check recorded below. This does not complete an
agent-authored research workflow or close the primary acceptance items in
[`fullsend-production-evaluation-2026-10-07/overview.md`](fullsend-production-evaluation-2026-10-07/overview.md).
All entered supplier names and figures were synthetic and explicitly labelled
fictional for UI testing. No prompts were sent to a model, no external service
was contacted, and no existing draft was changed.

## Session and doorway

- Opened `https://app.nessie.works` in a newly created IAB tab.
- The visible account menu identified **Ondrej Rafaj**; the team switcher
  identified **FullSend** before any write.
- Used the visible **Knowledge** navigation item. Its owning surface was
  **Documents**; the **FullSend** project folder was the in-context destination.
- The folder initially contained the unrelated draft `FullSend — Personal
  Assistant evaluation`. It was left intact.

## Supplier comparison document

- Created `FullSend QA - supplier comparison` through **FullSend → New →
  Document**, then used **Save as draft**.
- Body included the note “All values below are fictional for UI testing.” and
  the fixed Alpha/Beta/Gamma quantities, GBP unit prices, line totals, and
  combined total (100 × GBP 2.50 = GBP 250.00; 100 × GBP 2.20 = GBP 220.00;
  100 × GBP 2.75 = GBP 275.00; combined GBP 745.00).
- Reopened the draft after a full page reload. The reader rendered the note and
  all supplier values; the Edit view also retained the complete body. The item
  remained labelled **Draft**.
- Visible URL for the owning FullSend folder:
  `https://app.nessie.works/knowledge-base/spaces/aa25e7cd-107c-4b30-8ec6-946ff6222177`.
  The UI exposed the parent space ID in the URL, but did not expose a separate
  document ID or document-specific URL.

## Supplier costs spreadsheet

- Created `FullSend QA - supplier costs` through **FullSend → New →
  Spreadsheet**.
- Entered a visible grid with supplier, quantity, unit-price, and total
  columns. D2:D4 use `=B2*C2`, `=B3*C3`, and `=B4*C4`; D5 uses
  `=SUM(D2:D4)`. A7 says “All values are fictional for UI testing.”
- Formatted A1:D1 bold and the price/total range C2:D5 as British Pound (GBP).
  The grid displayed £250.00, £220.00, £275.00, and £745.00.
- Reloaded the page and reopened the spreadsheet. The values, formulas,
  formatting, and fictional-data note remained. Selecting D5 showed
  `=SUM(D2:D4)` in the formula entry area.
- Export menu offered **Excel workbook (.xlsx) — every sheet** and **CSV
  (.csv) — one sheet, values as displayed**. Selected the default Excel
  workbook option and clicked **Download**; the modal closed and returned to
  the sheet. In a follow-up, opened the same sheet in a new Chrome tab
  (`816881763`), registered the documented download-event wait before clicking
  **Download**, and waited 30 seconds. The tool returned
  `Timed out after 30000ms waiting for download.`; it did not return a path.
  The browser event did not capture a path. Root subsequently found and
  independently verified the downloaded file, as recorded below.
- Visible URL was the same owning FullSend folder URL above. The UI did not
  expose a separate spreadsheet ID or spreadsheet-specific URL.

## Independent production persistence check

Root performed a separate read-only production transaction at 13:16:58 UTC on
7 October 2026. This is database evidence, separate from the UI interaction
above; no production write was performed by that check.

- Owning FullSend project: `c968a031-8a7f-4252-8a80-8c57a84b42cc`, mapped to
  team `d7d7a245-a47a-48d2-bd82-fd505faae303`. The page/space has no direct
  `teamId`; ownership comes from the project.
- Document `FullSend QA - supplier comparison`: ID
  `9c7693c5-1791-45ed-a441-5136c0f1db30`; draft v1 ID
  `3b6ffb4c-13fe-4343-b93c-c2baf2507a5d`. The stored body matched the
  synthetic content entered through the UI.
- Spreadsheet `FullSend QA - supplier costs`: ID
  `48b60ef1-5d22-4ccd-89d8-aa165a452269`; draft revision 7, with `headSeq=7`,
  `snapshotSeq=7`, engine `0.8.3`, and version 2 ID
  `86765f89-0a8a-454c-945b-0951a424f0e0`. Its text projection showed £250,
  £220, £275, £745, and the fictional-data note.

## Independent XLSX inspection

Root located `FullSend QA - supplier costs.xlsx` in Downloads and preserved an
unchanged copy outside the worktree. SHA-256:
`c2f337189fecbfcfc5ce960e1c5c716275a35761bfea1163fe1927095c3caf08`;
6,729 bytes. A read-only ZIP/XML inspection and separate Artifact Tool import
both recovered the four formulas in D2:D5, values 250, 220, 275 and 745, bold
headers, GBP number formats and the fictional-data note. The raw cached B3*C3
result is `220.00000000000003`, correctly displayed as £220.00. The grand total
reconciles to 745. No original or exported workbook was modified.

The independent render preserved the amounts but clipped labels at the saved
default column widths. This is a presentation limitation of this manual fixture;
no native Excel session was exercised, and no export-specific width defect has
been established. The browser event timeout is therefore a capture limitation,
not proof that export failed. The unchanged workbook, raw inspection and render
are archived under `fullsend-evidence/spreadsheet-export` outside the worktree.

## Limits

This verifies the normal production UI creation, reopen, reload, rendered
formula results, GBP formatting, and the database state independently read by
Root, plus the actual exported XLSX contents. It does not prove agent-authored
research, automatic document/tool selection or native Excel compatibility.
Artifact IDs above came from Root's read-only production transaction; no hidden
API or browser fetch was used in the UI evaluation to discover them.
