# Task-set file sources and output artifacts

`@nessie/knowledge` owns deterministic source parsing and artifact writing.
The task-set core owns ingestion checkpoints, item uniqueness, immutable
results, execution and output receipts. Neither adapter invokes an LLM.

## Source contract

A source pins a Documents page and exact version; its current attachment is
never substituted. `resolveTaskSetDocumentSource` checks the current home or
share entitlement and the pinned version's disclosure basis. Ingestion calls
that resolver initially and at every page of at most 200 scanned records;
dispatch must repeat the live check when consuming an already imported item.
The adapter returns classified version/home provenance with each item, and
`consumeTaskSetDisclosure` registers it into a consuming run's source sink.
Ingestion alone does not register a later processor's read.

Items retain the original one-based source ordinal. An identity includes the
page/version, worksheet/table/record path and ordinal. An optional business
key is retained in the locator but never collapses duplicate source rows.
Restart reopens the same version and skips admitted ordinals. The core must
verify identity and input hash when replaying an ingestion page and close
the input only when parsing finishes successfully.

- CSV/TSV use an explicit optional `headerRow`; without it rows are arrays.
  Quoted line breaks count as part of one record. Empty rows are retained.
- XLSX requires a worksheet name. It reads existing cached formula values
  alongside their formula text; an unevaluated/error formula is refused.
  It does not execute formulas, macros or external connections.
- SQLite requires an ordinary table in a consistent uploaded snapshot.
  Views, virtual/generated columns and ambiguous ordering are refused.
  Primary keys define order, with an available rowid as a tie-breaker for
  rowid tables. Integer values are decimal strings, preserving 64-bit values;
  BLOB values retain a base64 encoding marker. Runtime requires Node 22.13+
  for its built-in `node:sqlite`; extensions and writes are disabled.
- JSON arrays stream their entries; a single root value is one item. A nested
  array/value needs an explicit `recordPath`. JSONL gives one value per line;
  malformed/empty records stop ingestion with their locator.
- Field mappings preserve nested JSON. A string selects a literal top-level
  name; strings beginning `/` use JSON Pointer (`/company/name`). A numeric
  selector is a one-based column/array position. Nothing guesses flattening.

The compressed byte limit is 256 MiB per source. XLSX ZIP content has a
separate 1 GiB expansion budget and 32 MiB metadata budget. Selected records are at most 1 MiB with nesting depth at most 64;
tabular records have at most 512 columns. These parser admission limits are
not model-context guarantees. Overflow refuses the input without truncation.
XLSX caches its shared-string/style tables but streams worksheet rows; its
ZIP entries have both declared and actual expansion budgets. A pinned ExcelJS
4.4 XML-parser seam reads explicit ZIP entries in metadata-first order because
its whole-archive reader loses late metadata in ordinary multi-sheet files.
All entry streams close when an iterator stops early, without ExcelJS's
deferred worksheet scratch files. SQLite
uses a read-only disposable disk copy. Scratch files live in the OS temporary
directory and are removed on ordinary completion/failure, never inside a
checkout. Durable bytes remain exclusively in Documents/FileService.

## Output contract

Results remain in the core ledger. `finalizeTaskSetArtifact` consumes a paged
async iterator and creates a new file in the chosen Documents folder: plain
text, JSONL, or XLSX. XLSX includes sequence, item ID, the complete selected
source input as JSON, raw result text and explicitly mapped result fields.
Mapped results must be valid JSON; large cells fail with a JSONL remedy.
`validateTaskSetArtifactRow` applies those same rules before an item is marked
complete, and the writer repeats the check when rendering durable results.
Text resembling an Excel formula is written as text, never an executable
formula object. The original source workbook is untouched.

Each result must carry classified disclosure; the writer unions that basis
and private-source lineage into the new document version. The caller
revalidates current destination authority throughout rendering and before
byte/page persistence. A receiver agent is not needed.

The stable output operation key derives one internal page UUID. FileService
stores the rendered stream, then the core persists the returned attachment
receipt before page creation. A retry reuses that receipt, and a completed
page is recovered by the same UUID after a crash before acknowledgement.
Moved, edited or deleted outputs produce a conflict rather than a second
visible file. The core must fence simultaneous finalizers and retain the
receipt in durable state. An abrupt process death between FileService store
and receipt persistence can leave an unlinked blob; it cannot create a
duplicate visible document. Normal destination/storage failures preserve
completed item results for retry.

The parser/output tests include synthetic 80,000-record JSONL restart and
80,000-row XLSX iteration, SQLite ordering and rejection, disclosure refusal,
formula-safe output and replay after receipt persistence. These exercise
deterministic file handling, not 80,000 model calls or measured Ollama speed.

## Worker completion and delivery

The worker finalizes only sealed input with every item completed or explicitly
skipped. A fenced, expiring claim in `TaskSet.outputState` coordinates replicas;
short row-lock transactions persist the claim and receipts, and no lock spans
file I/O. Results are read 200 rows at a time, with current owner/source checks
and complete classified disclosure before each page is rendered. A paused or
replaced claimant cannot persist a later boundary. Source and output operations
also require the processing agent's knowledge permissions, including the
humans-only restricted-content rule. Setup validation by a human grants no
machine exemption.

An optional receiver gets one `AgentMailboxMessage`, identified by
`task-set:<id>` and the explicit `taskSetId` foreign key. It carries the original
human's captured identity, full scope basis and private authors; peer-delegation
depth is unrelated and stays unset. Both enqueue and delivery revalidate the
recipient binding, current requester and source access, and destination scope
containment. A private conversation whose only human member is the task owner
can imply that owner's user scope. Membership alone never exports a narrower
source to a shared conversation. The receiver reads results through bounded
task-set tools or the output document instead of receiving 80,000 inline rows.

Delivery waiting/failure is independent from item execution. Retrying delivery
reuses the same mailbox row and stored artifact; completed items never run
again. Output persistence completes the task set before delivery; a pending or
blocked receiver is tracked separately and never changes completed items.
Delivery retries use the persisted disclosure and artifact receipt without
resolving the processor or requiring its former output permissions. Current
owner/source and receiver authority still apply.
The receiver's own source knowledge permissions are checked both before enqueue
and immediately before mailbox dispatch; the original processor's grant is
never inherited by the receiver. A blocked delivery persists
its remedy and one owner alert per health transition; retry is explicit.
Mailbox admission stamps the same lineage on the hidden prompt and run.
A delivery that reaches a busy receiver pends, then drains alone
(`task_set.delivery` is in `DRAINS_ALONE_PURPOSES`,
`packages/db/src/thread-serialization.ts`). It is never folded into a batch,
where only the latest message drives the run and its hidden notice would be
lost, so each delivery runs under its own owner and `task-set:<id>`
correlation.
Database regressions cover completion gates, replica takeover, receipt recovery,
destination/source refusal, and mailbox lineage through real run enqueueing.

## Original workbook previews

An uploaded `.xlsx` remains a Documents file, with its exact original download
and version history. Opening it displays the selected worksheet in bounded row
pages, with Excel row and column positions, a worksheet picker and a row jump.
Changing worksheet or page clears the row-jump draft. Empty worksheets show an
explicit empty state and disable the row jump.
In all three previews, a temporary read failure retries the same worksheet, row
and page size. If the requested worksheet cannot be opened (400 or 413),
retry returns to the default worksheet at row 1. A sparse page still offers
the row jump. On mobile, jump to rows 26, 50 and 51 in order and check that
the middle jump keeps the loaded page. The native Docs tests cover the
range, retry and empty-sheet decisions. If a web link starts beyond
the last known row, the pager shows an empty range and Previous takes the
reader straight to the last page.
The pane's **Process rows** action opens the existing Batch Job setup pinned to
that exact page/version; importing into an editable IronCalc workbook remains a
separate action with its own smaller limits. Previewing never evaluates a formula,
runs a macro, opens a cell link or contacts an external data source. Cached formula
values are displayed; formulas without a cached result are shown as formula text.

Preview and Batch Job ingestion share the same temporary-file owner and streaming
Excel row reader. Compressed source bytes remain limited to 256 MiB; expanded XLSX
entries have a separate 1 GiB declared and actual byte budget, and workbook metadata
(shared strings, styles and workbook relationships) is separately capped at 32 MiB.
These are parser admission budgets, not editable-workbook limits. A selected row
range stops the reader when it reaches the range's end. Preview responses contain
at most 100 rows and 4 MiB of cell text, and repeat the page, exact-version and source
disclosure checks used by downloading the same file. Original bytes are unchanged.
The shared reader carries partial UTF-8 characters between inflater chunks before
handing text to ExcelJS, preserving non-ASCII values at every chunk boundary.
The pinned ExcelJS patch removes two redundant streaming-reader XML decodes:
Saxes already decoded these values, so decoding them again corrupts literal
entity text on each read/export. Shared, inline and cached-formula text have
round-trip regressions; no alternate spreadsheet parser is introduced.
The patch belongs to `packages/knowledge/patches`; partial frozen-install image
contexts must include that workspace-declared dependency patch even when they do
not build the knowledge package.

## Annotated original columns

Spreadsheet output can set `appendToSource: true` (the **Keep original columns**
switch in Batch Job output). It requires a pinned XLSX source, selected worksheet
and header row. Finalization reopens that exact authorized original, streams all
its rows in order, copies every source column as literal values, and appends
`Research status` and the mapped result columns. Completed/skipped source rows
are matched by their persisted original worksheet locator; every other source
row says `Not started`. It is a full copy of the selected worksheet, including
rows outside this job's selected input range. It is not an aggregate of results
from other jobs.

The deterministic writer reads source columns omitted from `selection.fields`
only while rendering the output. They are not added to the processor's input or
sent to a model. Source and result disclosure are unioned into the artifact, and
current source/destination/processing-agent authority is rechecked throughout
rendering. Missing or out-of-order row matches refuse finalization rather than
silently losing a result. The normal stored receipt and deterministic page key
still own recovery, so a retry does not make a second output.

This new workbook copies cell values from the chosen worksheet, using cached
formula results and literal text. It does not copy other worksheets, original
formatting, macros or executable formulas. The original uploaded file and its
version remain unchanged and downloadable with full original fidelity.

## Sales agents and a linked progress ledger

An ordinary saved agent that writes CRM records uses a native Documents
spreadsheet as its editable progress ledger. This is distinct from a Batch Job
processor's research results. The original Excel file's **Link progress
spreadsheet** action selects the native sheet through the shared Documents
picker. The reference is tied to the original file version and selected
worksheet. It grants no access to either document. A new original file version
requires an explicit link; old row annotations are never silently applied to it.

The ledger's first worksheet has `Source row` and `Research status` headers.
Rows are sparse: unlisted source rows remain `Not started`. Optional columns are
`sharpgrid_id`, `CRM record URL`, `Research dossier URL`, `Researched at`,
`Completed day`, `Coordinator`, `Claimed at`, `Lease expires at`, and `Retry note`.
Source row is the one-based original Excel row, including the header. Accepted
statuses are `Not started`, `Researching`, `Completed`, `Duplicate`, `Retry`,
`Blocked`, and `Skipped`. Duplicate source rows, invalid statuses, and mismatching
`sharpgrid_id` values are refused. A nonempty key requires the original sheet
to have a matching `sharpgrid_id` column; omit this optional key for row-only
progress on another workbook. Agents use the existing spreadsheet write and
save-version tools; a saved XLSX version is the immutable read boundary.

Ordinary agents read the original file through `kb_workbook_read`, which uses
this same preview parser, FileService and exact-version authority. A call without
`columns` returns worksheet/header discovery only. Subsequent calls select up to
16 exact header names or one-based column indices and at most 25 original Excel
rows, pinning the returned version and worksheet. Responses are bounded to
28,000 characters (below the shared 32,000-character transcript limit) and record
the exact admitted version, home scope and retained
disclosure in the run's consumed sources. Unselected original columns never reach
the model; agents should select business fields and exclude credential-bearing
links. The focused real-database gate is `test:workbook-read` on `@nessie/worker`.

The original's paged preview overlays status and CRM/dossier links from the
latest authorized saved ledger version. Refresh reads a new exact version;
missing access shows progress unavailable while the original remains readable.
File editors can still choose **Link progress spreadsheet** and **Unlink
progress** on that worksheet. Refresh and Unlink use the preview's `ready` or
`unavailable` state. Another worksheet or file revision reports `none` and
offers neither action. The API checks the stored source version, draft revision,
worksheet and expected page revision before removing a link. A mismatch returns
409. Unlinking does not read or change the target spreadsheet.
On web, iOS and Android, a temporary unlink failure keeps the dialog open
for another attempt. A revision conflict disables both writes in that dialog.
Reopen the file to check the current link before deciding whether to change it.
The ledger title and Open link also require its native page's retained-history
metadata authority; an accessible latest rendition cannot expose private history.
**Download annotated copy** pins both exact versions, rechecks their independent
source permissions during rendering, and feeds the same deterministic value-copy
writer used by Batch Job output. It retains every original row and column in the
selected worksheet and appends the combined ledger's statuses and fields. It
does not copy formatting, executable formulas or other worksheets. Original bytes
and the agent-editable native ledger remain unchanged by this download.

The opt-in attachment-viewer fixture's `?workbook=1` scenario exercises the raw
workbook pane. `scene=linked`, `unavailable`, `error`, and `loading` expose its
saved-ledger and recovery states without real customer data. Browser evaluation
uses this fixture at desktop and phone widths, plus the API's real-database
version/authority and annotated-file tests; it is never a CI browser job.
`scene=link-error` refuses one link save before a successful retry.
`scene=unlink-error` refuses an unlink once and checks the same request on
retry. `scene=link-conflict` returns 409. Check that the alert has keyboard
focus, that Escape closes the dialog and that the original link remains
visible with no second write. Escape during a pending save keeps it open.
`scene=link-switch` opens a workbook linked in Sales. Switch to Operations
and check that the old spreadsheet clears before selecting its replacement.
The first save is refused. The selected spreadsheet remains until the space
changes again. The document-preview journey adds `hold=1` to inspect the
locked controls before the refusal, then checks both exact requests and the
new Open progress link at 390 and 1280 px.

In `scene=named-first` the second worksheet is named `first`. Refuse an
annotated download on the default worksheet. Switching to `first` must
load Branch 2 and hide both the Sales progress link and the download error.
Switching back restores the original rows, link and retry. In `link-switch`,
replacing Sales with Operations must also clear the Sales download error,
even though the annotated download URL stays the same.

At `scene=error&workbookSheet=Documentation&workbookRow=3&workbookRows=1`
retry the temporary refusal and check two identical reads. With
`scene=unavailable`, try a missing sheet and a direct link to row 90000
at one row per page. The former recovers to the first worksheet. Previous
from row 90000 goes to 73580, with no link writes in either case.

`download-pending` and `download-error` exercise the real download helper through
an opt-in Vite-only fixture route, gated to the exact fixture IDs and bearer.
The pending request refuses after ten seconds; these states never generate a
fake successful export or intercept another document's downloads.

The opt-in `test:workbook-file` Turbo task on `@nessie/knowledge` accepts
`NESSIE_WORKBOOK_CHECK_INPUT`, `NESSIE_WORKBOOK_CHECK_OUTPUT`, and
`NESSIE_WORKBOOK_CHECK_SHEET`. It reaches the final original row, renders a
local verification-only annotated copy, hashes all original cell values/row
positions in both files, and confirms the original byte hash is unchanged.
It prints counts, sizes, timing and hashes-as-booleans only, never source cells
or credential-bearing links. This local file proof makes no model calls and
never counts a source row as production research.
