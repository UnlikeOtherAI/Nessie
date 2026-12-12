# Task Documents containment

The shared `TaskDocuments` section uses zero-minimum grid tracks and shrinkable
header, action and document-row containers. Long document names truncate inside
the ticket body column; the status badge retains its width. Upload file, New
spreadsheet and New note wrap together without hiding any action.

The existing Task dialog overflow fixture includes a long published document
alongside all three enabled actions. Its browser assertions measure each button
against the Documents section, check the section's scroll width and confirm the
status remains inside its document row. The deployed baseline failed this check
at 1024 pixels before the component repair.

Verification runs on Minis in the isolated checkout:

- `node admin/e2e/task-dialog/overflow-run.mjs`: ticket cases at 1024×954,
  390×844 and 1280×954; existing embedded document readers at 1220 and 390.
- `node admin/e2e/task-dialog/run.mjs`: existing full Task dialog browser
  suite passed, including document uploads, retries and details at 1280/390.
- Admin task-dialog layout and knowledge-document path tests: 12 passed,
  zero skipped.
- Changed-file ESLint and Admin typecheck passed.

Screenshots and command logs are retained separately from Git. The optional
`document-review-badge` UI test has an unrelated existing exact-markup assertion
failure in the document wake event row (four passed, one failed); its test and
rendered event component are unchanged by this repair. The same command,
`node scripts/run-tests.mjs ui test/document-review-badge.test.tsx`, reproduced
the identical line-107 assertion at deployed baseline `61ee3324c` on Minis
(four passed, one failed). The candidate component was restored afterward;
raw baseline and candidate receipts are retained with the layout evidence.
