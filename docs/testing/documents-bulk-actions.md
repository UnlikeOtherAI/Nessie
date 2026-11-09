# Bulk document actions

Documents → open a folder → **Select documents** opens the shared checkbox
picker. The same header doorway serves columns, list and tree views, project
Docs and embedded agent Docs. On phones it belongs to the visible folder's
header and may appear in its More menu. Latest and Shared with me remain
virtual discovery lists; open the item's folder to select a batch there.

The picker selects the current folder's visible rows, with Select all and a
selected count. Download ZIP works for readers. Move and Delete require write
access; published-only selections cannot mutate. Items already transferring
cannot be selected. All operations retain server access checks. The existing
Move to destination picker and Delete confirmation are shared with context
menus; deleting two or more items asks twice, as
[documents context menu](documents-context-menu.md) describes. Deletion stops on failure and offers only the uncompleted remainder
for retry; successful deletions are not repeated. Same-space moves retain their
successful receipts and retry only the uncompleted remainder, with current
revisions. Both actions leave the current folder open. Cancelling a confirmation
or destination picker returns to the existing checkbox selection.

ZIP downloads use a fresh entitled space listing. Selected folders include
readable descendants and empty folders; a selected ancestor includes a selected
child only once. Uploaded files retain their bytes, documents export their
readable current body as Markdown or HTML, and spreadsheets export the selected
version as XLSX. Wireframe packages retain their `.wf.zip` export. Paths are sanitized and duplicate names receive suffixes.
File downloads use the latest readable version, matching the viewer; the server
projects read-only records onto their published version. Original single-file
context-menu Download still saves the original file.
That action now uses authenticated byte fetching and the shared download owner,
including file rows in virtual lists. It never opens a bare API URL in a new
window, which omitted the bearer token and could land on the hosted sign-in
session error page. List view is wired to the same context-menu owner.

An archive is prepared entirely before download, with at most 500 items and
60 MiB of source bytes. A failed read or exceeded bound produces an error and
no partial ZIP. Each binary read enforces the remaining byte budget while
streaming, including responses without Content-Length. Selected-team retirement
aborts requests and prevents stale bytes from being saved. Generated archives
use the same browser download/native byte-export owner as attachments. ZIP
packing is lazy-loaded and uses stored entries to avoid recompressing uploads.

## Verification

Run the admin `test:document-workflow` task through Turbo with `DATABASE_URL`
exported. Its selected unit cases do not access Postgres. They cover archive
subtrees, safe names, collisions, invalid selections and bounds, plus existing
Finder menus, selection, confirmations, editor navigation and native byte-export contracts.

Run local headless `pnpm --filter @nessie/admin test:e2e:documents-bulk` with
`DOCUMENTS_BULK_EVIDENCE_DIR` outside the worktree, this worktree's fixed
`NESSIE_API_PORT`/`NESSIE_ADMIN_PORT`, and `CHROMIUM_PATH` where needed. It starts
the hot-reload admin and uses synthetic HTTP fixtures. It verifies checkbox
selection, downloaded ZIP entries and bytes, refused downloads, moves and
confirmed deletions on desktop and phone, including project Docs. It verifies
that single-file Download carries authorization, preserves the original bytes
and filename, and does not create another window. Partial move/delete failures
retry only unfinished items; the URL remains in the original folder. Read-only
folder exports include their descendants and offer no mutation controls. It does not
claim installed native OS picker verification or new server authorization tests.

## Independent review

An Anthropic CLI review requested Opus and inspected the scoped source and
synthetic screenshots. Adopted: preserve the current folder after deletion;
retain successful move receipts when another item fails; retain selection when
cancelling a dialog; name the folder in the picker; distinguish destructive
Delete; show each item's kind and explain read-only selections. Archive names
now normalize Unicode, avoid reserved Windows names and truncate at code-point
boundaries before trimming trailing dots/spaces. Follow-up review corrected
phone footer alignment and made uploaded-file downloads use the displayed latest
version when an older version is published; the browser fixture covers this.

The suggestion to silently omit busy descendants was not adopted: the selected
folder must not yield an apparently complete ZIP with missing items. A refusal
produces no archive. Sequential deletion still stops on refusal; the person
can return to the retained selection and deselect the refused item. Source
bytes remain capped at 60 MiB, including streaming enforcement; metadata sizes
are not treated as authoritative. There is no single-document context-menu
Download entry to regress;
original uploaded-file Download remains an ordinary file rather than a ZIP.

The final local journey passed at 1280 px (columns, list, tree and project Docs)
and 390 px (Documents and project Docs), plus a read-only recursive folder
export. Ninety-one focused unit cases passed without skips. Admin typecheck, all
seven locale catalogs, changed-source ESLint, navigation, layer, copy and
Markdown checks passed. Screenshots were visually inspected at both widths.
