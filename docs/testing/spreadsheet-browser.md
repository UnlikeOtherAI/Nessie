# Spreadsheet browser verification

The browser opens the same validated binary snapshot used by the spreadsheet
API and journal. Large-payload validation and grid rendering are separate
checks; a successful import alone proves neither. The wire contract is in
[large binary snapshots](../standards/spreadsheets.md#large-binary-snapshots-and-diffs).

## Large snapshots and Retry

Run `test:collab-presence` on `@nessie/schemas` through Turbo with
`DATABASE_URL` exported. This includes multi-megabyte snapshots and diffs,
accepted padding and alphabet cases, malformed payloads and unchanged base64
validation issues. These schema tests do not require a database connection.

Run the local headless admin `test:e2e:spreadsheet-bootstrap` journey. It opens
a real synthetic workbook with over 8.7 million base64 characters through the
existing shell fixture's Open spreadsheet button. Desktop (1280 px) and phone
(390 px) must render a selectable grid. A malformed first response must show
the existing error; Retry must then open the valid large workbook.

Use `SPREADSHEET_E2E_ENGINE=webkit` for WebKit, or omit it for Chromium. WebKit
must be installed for the current Playwright version; Chromium can use the
existing browser named by `CHROMIUM_PATH`. Verify both engines for transport
changes, since they fail differently on oversized regexp payloads.

Set `SPREADSHEET_EVIDENCE_DIR` to a durable directory outside the checkout.
`--baseline` captures the error state against the base revision for the same
workbook, theme and viewports. The fixture contains no uploaded customer data.

The browser journey needs no API or database. Prepare its workspace dependencies
through Turbo; generate Prisma once before that dependency build, as described
in [testing](../standards/testing.md). Use this worktree's fixed port pair from
[local dev ports](../standards/dev-ports.md), and never adopt another server.

## Floating controls and other entry points

Floating spreadsheet controls use local headless `@nessie/admin
test:e2e:spreadsheet-shell` and local UI `node scripts/run-tests.mjs ui
test/spreadsheet-pane.test.tsx` from `admin/`. `SPREADSHEET_EVIDENCE_DIR` keeps
their screenshots outside the checkout. The folder welcome journey also checks
all three creation doorways and their absence for readers.

In the shell fixture, open Find and replace. Replace all occurrences of
North with Northern. Expect one replacement. Search for SUM, check that
replacement is disabled, then enable formula search and replace SUM with
`SUM(((`. The warning should identify Sheet1!B6, report zero changes and keep
the panel open. These synthetic POST replies cover the result display.
Check journal replay separately in a live workbook.

Select A2:A3 in the same workbook. Open Find with Ctrl+F and choose
Specific range. Searching for `th` should find North and South. Press Enter
in Find to reach South, then Enter on Replace to change only A3. A further
search for North must still find A2. Replace all must send A2:A3. Changing
the Find field disables both writes until the current search completes.

Open the shell with `?open=1&readonly=1&history=retry` and choose History.
The first read fails. Retry should recover three downloadable versions in
the same panel, with no Restore buttons. With `history=empty`, a successful
read should show an empty history without directing viewers to Save version.
Documents and files use the same loading and retry control.

In the unfiltered shell, search for `North[` with regular expressions on.
The alert must explain the incomplete pattern. Both replacement buttons
stay disabled, then switching regular expressions off clears the alert.
Successful and partly refused replacements must announce a status.
Changing the search must clear that status before the next replacement.
On iOS and Android, step to a match and change the term, scope or a search
option with reads delayed. The old cell highlight must clear immediately.
Previous, Next and both replacement actions stay disabled until fresh matches
arrive. Changing only the replacement keeps the current match. Test with
`mobile/test/docs-native/run.mjs` and the Android `DocsSheetFindTest`.

The desktop large-snapshot case finds `Unlabelled entry` in GW21 with
column A blank. It distinguishes exactly 200 matches from 200+ before
searching the 250 synthetic rows for `Synthetic import record` and
choosing Replace all. The bounded result must
show the applied count and say that more matches remain. Check the same
on iOS and Android. Exactly 200 matching cells should finish normally.
When the response includes both refused formulas and `truncated: true`,
keep the refused addresses and show the remaining-matches warning too.

The shell's `?open=1&readonly=1&download=retry` scene refuses version
downloads and the first CSV export. Check that each failure is visible on
the requested version or in the open export dialog. Repeat the CSV export
and check its filename, bytes and sheet index. The file history check in
`knowledge-document-ux` retries a refused download against the original PNG.

In `?open=1&writes=retry`, the first named save and the first restore of
each version fail. Check that the notice stays available, a failed save
keeps the name, and History shows the restore error inside the confirmation.
The next attempt should submit the same name or version ID. The fixture
records writes in memory. Workbook reconstruction belongs to the live suite.

## Classic white workbook

The same local headless `test:e2e:spreadsheet-shell` journey checks that the
workbook keeps white cells, dark text and light native controls across built-in,
uploaded and organisation themes on desktop and phone. It samples an empty cell
on the real canvas and switches themes while a cell edit is open. The edit must
remain open with its text intact. Fullscreen uses the same white workbook;
Nessie's surrounding page and dialogs retain the selected theme.
Check the fullscreen control's name and tooltip change from “Fill the
window with the grid” to “Exit fullscreen” as the pressed state turns on.
Leave with Escape and with the exit button on separate passes. Both must
restore the original action.

Capture matching Before/After screenshots at 1280 and 390 px under a dark theme,
a tinted light theme and an uploaded palette. Keep them in
`SPREADSHEET_EVIDENCE_DIR` outside the checkout and embed the pairs in the PR.
