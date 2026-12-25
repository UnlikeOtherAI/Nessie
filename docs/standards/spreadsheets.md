# Spreadsheets

A spreadsheet is a knowledge page (`KnowledgePage.kind = 'spreadsheet'`) whose
state is an IronCalc workbook. People edit it in the admin with the real
IronCalc grid and in the iOS and Android apps with a native grid the server
calculates for; agents edit the same workbook through the `sheet_*` tools and
the `nessie_sheet_*` MCP mirror; everybody sees everybody live.

Every rule here was paid for by a measurement. The measurements are in
[`docs/plans/2026-09-15-spreadsheets-ironcalc/decisions.md`](../plans/2026-09-15-spreadsheets-ironcalc/decisions.md)
and its sibling spike records; this file states what follows from them. When a
rule changes, change it here in the same turn.

## Access: a page's rules, never the kind's own

A spreadsheet is a page, so who may open it and who may write it is decided by
the document access model and nothing in this file. In practice that is two
helpers, and every spreadsheet surface goes through one of them:
`accessPageSpace(read|write)` for the page routes and the live lane's connect,
and `accessSpaceForPageCreate` for creating or importing one.

- **Both halves, always.** The space grant *and* every retained version
  readable. A version's disclosure basis is what stops an agent's private
  material reaching somebody the conversation was never shared with, and the
  live lane is not an exception to it.
- **A person-to-person share reaches a spreadsheet** exactly as it reaches any
  other page (`KnowledgePageShare`,
  [documents data-and-api.md §2](../plans/2026-09-16-documents-finder-ui/data-and-api.md)).
  A `view` grant opens bootstrap, catch-up, range, find, export and presence; an
  `edit` grant also opens the write door, the filter routes, save-a-version and
  restore. Publish, move, delete and re-share stay the owner's however
  generously they shared — those routes call `requirePageOwnerWrite`, which
  ignores shares. A share on a **folder** covers the spreadsheets inside it by
  the ancestor walk, never by a row of its own.
- **Three places, not one**, and all three have to agree or the pane is subtly
  broken. The routes' authorization; `bootstrapSpreadsheet`'s `viewer.canWrite`
  (both ways write can be true, or an `edit` grantee opens read-only); and the
  lane's *delivery-time* recheck, `canReadSpaceForDocumentLane`, which is re-run
  on the entitlement gate and must therefore answer the same question the
  connect did — otherwise a grantee connects, stays open and receives nothing.
  Because revocation is a hard delete, that recheck is also what stops an open
  lane within one window.
- **Agents hold no shares.** `viewerHoldsPageShare` refuses any actor that is
  not a person, so the worker's `sheet_*` builtins reach exactly what the space
  rules give them. The MCP `nessie_sheet_*` mirror is different on purpose: a
  credential resolves as the person who approved it, so it inherits that
  person's shares.
- **The batch summary decides none of this.** Access is settled from the actor
  context and the page before `applySpreadsheetBatch` is called, which is why
  the summary travels to the write door as a separate argument the access layer
  never sees.

Spreadsheet inference provenance resolves the owning team through
`resolveKnowledgeSpaceTeamId`, just as document access does: the owner agent
or the project owns the space. A nullable page or space `teamId` is a visibility
field, not evidence that the document has no team. Import, edits, restore and
snapshots use the same scope check and still reject another team's attribution.
Each uploaded CSV creates its own spreadsheet in the selected folder and keeps
its original file attachment.

## Publication is the live workbook

Spreadsheets, including CSV/TSV/XLSX imports, are published from creation. They
have no separate draft or Publish action: human and agent edits already change
the same live workbook. Import progress still reports parsing separately; a
published state does not mean parsing has finished. Every durable workbook
snapshot atomically updates the published-version pointer through the existing
version writer. Metadata edits keep the page published. Save version records a
recovery point, not a publication request.

The migration repairs existing non-deleted draft spreadsheets with a workbook
head, using that head's saved version when present. It leaves archived pages,
ordinary documents, access grants and version disclosure unchanged. An empty
workbook can be published without a saved snapshot and still reports unsaved
indexing state. Existing version-created/indexed events remain the notification
path; this does not manufacture human publication approvals.

Verify through `test:spreadsheet-publication` on `@nessie/knowledge` with
`DATABASE_URL` exported, including import, snapshots, metadata and migration.

## One write door, one lock, one order

`sheet_export` stores its generated attachment for the run's effective requester,
resolved by the same actor-context convention as `send_message`; model arguments
never select its uploader. A run with no person still exports with no uploader,
but cannot post as an invented person. Requested `postTo` delivery reuses the
canonical message doorway, including selected-team visibility, source disclosure
and the transactional claim of that requester's own still-unlinked upload. It
does not admit another person's, an already-linked, or an executor-owned file.
Upload ownership and message authorship are different facts: the export post is
an assistant message attributed to the actual producing agent, with its original
run/source lineage retained. An effective requester does not become its author,
nor a shared agent's PA presence principal. Only an actual Personal Assistant's
existing verified presence principal may populate `onBehalfOfUserId`.
Generated artifact output creates no new human wake, ticket steer, mention alert
or user-authored memory capture. Explicit delegated `send_message` retains its
existing human-message behavior through the same delivery implementation.

A refused requested post is a correctable failed tool result, even though the
export was saved. Its exact cause, attachment ID and download path remain in the
result so the model can correct the destination without claiming delivery.
The focused real-database and IronCalc gate is
`DATABASE_URL=… pnpm exec turbo run test:sheet-export --filter=@nessie/worker --concurrency=2`.

`sheet_structure` resize sizes are pixels for both rows and columns. Its tool
description must state the unit: Excel-style character widths such as 12 or 34
produce unreadably narrow columns here. A single resize can cover an axis span.

`applySpreadsheetBatch` (`packages/knowledge/src/spreadsheet/apply.ts`) is the
only way a spreadsheet changes — browser, worker builtin, MCP tool, import,
restore, engine migration, compaction. Both the API and the worker load
`@ironcalc/nodejs` and call the same function.

Inside it, per batch:

1. `pg_advisory_xact_lock(hashtextextended('spreadsheet:<pageId>'))` — a
   transaction-scoped lock, so COMMIT or ROLLBACK releases it and no path can
   leak it.
2. The process model cache is consulted **and fast-forwarded from the journal**
   to the head read in this transaction (`modelAtHead`). A cache hit is never
   trusted on its own; a hit at a higher seq than the head is treated as
   corruption and rebuilt.
3. `pauseEvaluation()` → apply → `resumeEvaluation()` → `evaluate()`.
4. `seq = headSeq + 1`, the journal row, the head update, the audit row.
5. Publish **after** commit.

The model cache is closure state of `createSpreadsheetService`, never module
scope. It is a cache and never an authority: `packages/knowledge/test/spreadsheet-cache.test.ts`
and `api/test/knowledge-multi-instance.test.ts` both exist to keep it that
way, the second across two real replicas.

### Concurrency

- **`seq` is the order.** IronCalc diffs are absolute and sheet-index
  addressed; applying the same diffs in a different order diverges. The
  journal's order is the truth, and it is assigned under the lock.
- **Cells are last-writer-wins, and there are no cell locks** — Google Sheets
  behaviour, now or ever. Live presence is what makes a collision visible.
- **A structural batch that crossed another on the same sheet is refused**
  (`409`), because the bytes cannot be transformed.
- **A refused client rebases by replaying intent.** The pane undoes its pending
  actions, applies the foreign batches, and re-issues the **method calls it
  recorded** with shifted indexes. It applies only the batches above the seq it
  has already seen and **shifts through all of them**: a structural batch
  normally arrives twice — once on the live lane, once inside the 409's `since`
  list — and re-applying it double-shifts the grid, while skipping its shift
  lands the replayed edit on the wrong row. No CRDT, no operational transform.
- Rebasing rests on a measured engine fact: on `@ironcalc/wasm` 0.8.4
  **`applyExternalDiffs` does not enter the undo stack**. Without that, a
  foreign batch arriving mid-round-trip would have to be held until the
  verdict, because the rollback would undo the wrong person's work.

### A structural batch must carry its intents, or it cannot be rebased across

`SpreadsheetAppliedBatch.structuralIntents` carries the row/column intents a
structural batch performed. Only structural intents travel — the rest of a
summary is the writer's private record and would put one person's keystrokes on
everybody else's wire. A structural batch that arrives **without** them cannot
be rebased across: the client drops its pending intents and shows a notice
rather than replaying blind.

**Current limit, and it is a real one:** every server-built structural batch
carries none by construction. `advisorySummaryForAction`
(`packages/knowledge/src/spreadsheet/writes.ts`) builds its summary without
`intents`, so a `restore`, an import, an engine migration *and every agent
`sheet_structure` insert or delete* reach a person's open pane as an
unrebasable batch. A person typing while an agent inserts a row therefore loses
their pending edit to a notice instead of having it replayed one row down.
Anything that adds a server-built structural path must populate `intents`.

## A client without an engine sends typed changes

The browser runs IronCalc and submits its diff bytes to `/spreadsheet/ops`. The
iOS and Android apps have no engine, and must not grow a second one: they say
what the person did, and the server's engine does it. The contract is
`packages/schemas/src/spreadsheet-edits.ts`; the routes are in
`api/src/routes/knowledge-spreadsheets-edits.ts`, all under
`/api/v1/knowledge/pages/:pageId/spreadsheet`:

| Route | Grant | What it answers |
| --- | --- | --- |
| `GET /layout?sheet` | read | Sheets with colour and hidden state, extent, frozen lines, line sizes that are not the default (0 is hidden), `canWrite`, `canUndo`, `canRedo`, `headSeq` |
| `GET /window?sheet&a1` | read | The cells of one rectangle that hold or look like something, each look once |
| `GET /column-values?sheet&a1` | read | A column's different values, for a filter's list (at most 2 000) |
| `POST /edits` | write | `{clientOpId, baseSeq, ownOpIds, operations, view?}` → the sequence number and the cells of `view` that changed, recalculated ones included |
| `POST /undo` | write | `{clientOpId, direction, view?}` → the same answer |

- **It is the same write door.** `editSpreadsheet` (`person-edits.ts`) goes
  through `applySpreadsheetBatch`, and its operations run through the actions in
  `writes.ts` and the style helpers in `agent-edits.ts` that the agents' tools
  use. The automatic version, the audit row, the filter remap, idempotency on
  `clientOpId` and `sheet.ops` on the live lane are therefore the same code.
- **The server moves a stale change, because the app cannot.** `baseSeq` is the
  sequence number of the state on screen. `person-rebase.ts` moves each
  operation across the structural batches since, with the arithmetic the
  browser's own rebase uses. What cannot be moved (the row is gone, the rows
  were sorted, a pasted block was split) is refused with
  `SPREADSHEET_STRUCTURAL_CONFLICT`; it is never applied at the old address.
  `ownOpIds` names this client's own changes after `baseSeq` that the person
  was already looking at, so an offline insert is not shifted over twice.
- **A change to rows, columns, sheets or a sort travels alone in its batch.** A
  journal row has one `structuralKind`, and peers shift by exactly that.
- **Undo lives in the journal, per person.** `recording.ts` runs the change,
  has the engine undo and redo it, and keeps the engine's inverse in
  `undo_diffs`. An undo is one more batch naming the edit it took back
  (`undo_kind`, `undo_of_seq`), so it works from another phone, after a restart
  and on any replica. It is refused with `SPREADSHEET_UNDO_BLOCKED` when
  somebody has since moved rows, columns or sheets under it. A restore, an
  import and an engine upgrade start an empty history. A browser keeps its own
  history and does not see this one.
- **Refusals carry a code for every reason a person can act on**
  (`SPREADSHEET_EDIT_ERROR_CODES`), because the apps say them in the person's
  language and never show the server's English.

`/find` takes `a1` and `regex`. `/replace` takes `scope`, `selection` and
`all`; `all: false` replaces only the match in the first cell of `selection`.

### How the apps hold a sheet

`DocsSheetSession` is the same design in Swift
(`mobile/modules/nessie-chat/ios/Docs/DocsSheet*.swift`) and Kotlin
(`mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/docs/DocsSheet*.kt`).
Change both. The grid and the formula line are `NessieSheetGrid` and
`NessieFormulaLine` from the mobile design system.

- **Cells are read in blocks of 100 rows by 26 columns**, only those the grid
  says it shows. A live batch marks blocks and layout stale; what is on screen
  is read again and the old values stay until the answer comes.
- **What a person typed is drawn at once and marked as waiting.** A formula
  shows its own text until the server answers. The apps calculate nothing.
- **Writes leave one at a time, in order**, each with a `clientOpId` made when
  the person acted, so a retry can never write twice. A lost connection keeps
  the queue and retries after 1 to 30 seconds. The queue is in memory: closing
  the app while offline loses what was not sent.
- **Whatever can change a cell's address (inserting, deleting, moving, sorting,
  most sheet commands, undo of a sent change) is refused offline** and blocks
  further editing until it has landed and been read back, because every address
  on the screen may be about to move. What is being typed is sent first.
- **Refusals are said from the code**, in `DocsSheetRules.refusal`, never from
  the server's text. A new code in `SPREADSHEET_EDIT_ERROR_CODES` needs a case
  there on both platforms and its words in `Sheets.xcstrings`, which both apps
  read. Without them the app only says that the change was not made.

## Evaluation is paused around every apply

`pauseEvaluation()` … `applyExternalDiffs` … `resumeEvaluation(); evaluate()`
is not an optimisation, it is the difference between working and not. The cost
is quadratic in the number of diffs, so it is invisible in a small test and
fatal in production: **200 000 diffs took 2 285 s (38 minutes) un-paused and
164 ms paused**; 20 000 took 24 s un-paused and 15 ms paused. One
pause/resume/evaluate wraps the *whole* catch-up, never one per batch.

## `toBytes()` is not byte-stable; identity is `canonicalHash`

Two models built by the same binding with the same calls in the same order
serialise to different bytes — same length, permuted regions, a hash map's
iteration order reaching the wire — and `fromBytes(toBytes(m))` does not
reproduce `toBytes(m)`. Only re-serialising the same model instance is stable.

So:

- **Never assert that two workbooks are equal by comparing bytes.** The oracle
  is `canonicalWorkbook` / `canonicalHash` / `assertSameWorkbook`
  (`packages/spreadsheet/src/canonical.ts`): sheets, then every non-empty cell
  as content, formatted value, type and normalised style.
- **Never hash `.icalc` bytes into `sourceContentHash`** — an unchanged
  workbook would hash differently on every save. Hash the canonical projection
  or the xlsx rendition.
- Bytes remain fine as transport and storage. They load back faithfully; they
  are useless as an identity.

## Two uncatchable Rust aborts, and the rules that follow

A Rust panic inside a napi call takes the **whole replica**, not just the
request. `try`/`catch` cannot see it. Two are known:

1. **`saveToXlsx` into a missing parent directory panics and aborts the
   process.** Therefore **every engine file call goes through the
   temp-directory helper** (`withTempDirectory` in
   `packages/knowledge/src/spreadsheet/engine.ts`: `mkdtemp` 0700, a
   `randomUUID()` name, cleanup in `finally`). The call also refuses to
   overwrite, appends no extension, and blocks the event loop — about 4 s for a
   million cells.
2. **A failing stdout write during import chatter aborts the process.**
   `fromXlsx` plus `evaluate()` on a foreign file prints one
   `Unexpected type (empty) in <Sheet>!<Cell>` line per affected cell — tens of
   thousands — straight to fd 1 from a Rust thread nobody controls. Twice
   during Phase 1 that ended in `fatal runtime error: failed to initiate panic,
   error 5, aborting`.

Therefore:

- **Imports belong on the worker, never on an API request path.** The API
  stages the upload and enqueues `spreadsheet.import`; it never parses a
  workbook. Whatever collects worker logs must drain fd 1 and never close it
  under a running import.
- **Large exports belong on the worker** for the same blocking reason. At
  Nessie's caps a live export is tens of milliseconds and the request path is
  the right place for it; see "Known gaps" for where the threshold is not yet
  enforced.
- **`@nessie/spreadsheet` runs its test files one at a time**
  (`--test-concurrency=1`). Run concurrently, the memory-heavy xlsx fixtures
  and the engine-pair suite produced a panic-while-panicking that killed the
  runner with no failing assertion to explain it.
- `fromXlsx` **does not evaluate**: formulas read `#ERROR!` until `evaluate()`,
  and an un-evaluated model exports those errors as cached values.
- Import caps are by **uncompressed size and cell count**, never file size:
  sheet XML expands about 11:1, so 1 M cells is a 3.27 MB file and 864 MB RSS.

## The live lane

A per-document SSE lane, `GET /pages/:pageId/live`, fanned out by
`api/src/realtime/document-lane.ts` from an ephemeral NOTIFY. Never the ws
lane: `filterAuthorizedScopes` treats an unknown kind as `agent`, and an old
replica rejects a whole subscribe frame.

- **The `document` envelope carries `scopes: []`, and that field is deploy
  compatibility, not payload data.** It is what keeps a replica running the
  previous build from crashing on this payload during a blue-green swap. It may
  be flattened — the field removed — once no replica older than **2026-09-16**
  can still be running, which in practice means after the first production
  deploy that carries this feature has fully replaced its predecessor. Until
  then, every new realtime kind must be inert to the previous build.
- Everything on the lane is ephemeral: no `Last-Event-ID`, no hydration, no
  pending buffer. A saturated socket **drops** rather than queues, because
  events carry a `seq` and a client that sees a gap re-reads from the catch-up
  route anyway.
- `sheet.ops` over the NOTIFY cap arrives with `diffs: null` rather than being
  dropped in silence, so the client fetches that `seq`.
- Entitlement is asked per event and memoised per connection for
  `REALTIME_ENTITLEMENT_TTL_MS`. **Absent means deny** — a `pageId` is an
  opaque id, never a grant. Delivery-time rechecks have no request session, so
  they authorize through the stored-identity arm; `loadUserViewer` will not
  infer a viewer from persisted membership and returns the denied one.
- The recheck asks the same question the connect asked, share arm included
  (see "Access" above). It also builds its space through `mapSpace`, never a
  raw row: `canReadSpace` reads `memberUserIds` for every visibility but
  `organization` and `project`, and a bare `findFirst` has none — the
  resulting TypeError lands in an unawaited promise, which on Node 22 ends the
  process.
- The lane and the write door are **two connections, not one**. A proxy that
  refuses a POST while an SSE stream it opened minutes ago keeps flowing is
  ordinary, so the send path has its own jittered retry ladder, reset by a
  successful write and by a lane that comes back. A lane whose *first* connect
  was refused must say so — not only one that dropped after connecting.

### Presence is stateless

Spreadsheet presence is collaboration presence — one layer shared with
documents, whose invariants live in
[collaboration presence](collaboration-presence.md): the `collab.*` events, the
publish door, the lane, the strip, the agent publisher and `kb_page_presence`.
What stays here is about cells: the anchor is `{kind: 'cells', sheet,
selection, cursor}` with a `sheetName` the server stamps from the head; the
`spreadsheet` detail carries a `draft` that only a write grant may show; the
grid overlay draws peers' selections and ghosted drafts; and an agent's write
plays `planAgentPresence`'s bounded cell-by-cell draft choreography (at most
20 cells, 2.5 s) through the shared publisher.

## Versions, compaction and the sweeps

**There is no version-retention policy, and nothing may add one.** Versions are
the entire safety net for agent writes, which have no approval gate. What the
housekeeping bounds is replay cost and index staleness, never history.

- A durable version is an **`.xlsx` rendition** on `KnowledgePageVersion` (the
  format of record: `bitcode` bytes are version-coupled and undecodable outside
  the exact crate version), with the `.icalc` bytes kept beside it as the fast
  load path and the text projection in `body` for search.
- Automatic versions fire every `compactEveryBatches` (200) batches, after
  `compactAfterIdleMs` (5 min) of quiet with unsaved batches, before every
  destructive operation by anyone, at an agent run's first write to a page,
  after an import and after a restore. Creating a page writes no version (no
  xlsx write on the request path); the idle sweep gives a page that has none
  and no unsaved batches — created and never edited — its first version on its
  next tick, because no batch ever would. Until then the page has no xlsx of
  record, and folder sync, which mirrors versions, has nothing to put on disk.
- **Search is stale between versions**, bounded by those two triggers. The
  pane's find and `sheet_find` read the live model, so a person never sees the
  stale projection; retrieval can.
- The write door stores the saving request's scoped inference origin on the
  spreadsheet head in the same transaction as its new sequence. The snapshot
  reads that origin and the workbook under one page lock, then gives it to the
  shared version-indexing hook. Background compaction therefore uses the
  author who saved those bytes, even when another person or a worker takes the
  snapshot later. A write without admitted UOA identity clears the preceding
  origin; missing or legacy origins do not authorize automatic paid embedding.
  The shared indexing hook receives explicit null for such a snapshot, so a
  later saver cannot be substituted as the writer. An import
  carries its staged author's origin to the parsed head only after checking
  the actor and refusing a page edited before parsing. An unattended engine
  migration clears it. Indexing still
  checks the saved page's current team and the normal admission/revocation
  path before calling a provider; the stored claim is never a credential.
- `worker/src/control/spreadsheet-sweeps.ts` runs three bounded passes under one
  `withSweepLock` tick every 60 s, each isolating its errors per page:
  **idle compaction** (enqueues `spreadsheet.compact`, keyed by head seq, not by
  the cadence step), **journal pruning** (deletes batches at or below
  `LEAST(snapshot_seq, hot_snapshot_seq)` older than `opsRetentionDays`; a
  client below the remaining journal is answered `SPREADSHEET_CATCH_UP_EXPIRED`
  and re-bootstraps), and **engine migration**.
- The write door answers `{batch, replayed, noop, headSeq, sheetNames,
  safetyNetVersionId}`; the catch-up route answers a page. `safetyNetVersionId`
  is what gives the writer the same "Saved a version before …" line their
  colleagues get from `sheet.snapshot`.
- `'restore'` is one of `SPREADSHEET_STRUCTURAL_KINDS`. It has to be: the
  restore path publishes it, and the event schema throws after the restore has
  already landed otherwise.

## Large binary snapshots and diffs

The shared spreadsheet schemas validate base64 with a single alphabet/padding
scan and a separate four-character length check. Do not replace this with
Zod's grouped `.base64()` expression: valid multi-megabyte snapshots exhaust
WebKit's regexp limit or V8's regexp stack before the grid can open. Empty
payloads and both padding lengths retain the existing wire contract; invalid
characters, misplaced padding and truncated quartets remain rejected.

`test:collab-presence` on `@nessie/schemas` covers large snapshots, journal diffs
and malformed payloads. The local headless admin
`test:e2e:spreadsheet-bootstrap` journey opens a real workbook with a snapshot
over 8.7 million base64 characters at desktop and phone widths, and exercises
Retry after an invalid response. It uses synthetic records, needs no database,
and writes comparison screenshots to `SPREADSHEET_EVIDENCE_DIR`.

## Serving it: the admin CSP must carry `'wasm-unsafe-eval'`

The browser engine is WebAssembly, so the policy that serves the admin decides
whether the grid can start at all. `workbook-engine.ts` imports
`@ironcalc/wasm/wasm_bg.wasm?url` and hands it to `init()`, which compiles it
with `WebAssembly.instantiateStreaming`. Under a bare `script-src 'self'` every
engine refuses to compile WebAssembly, and the pane renders "The spreadsheet
engine could not start" with the CSP violation as its reason. So
`infrastructure/docker/admin-nginx.conf` lists `script-src 'self'
'wasm-unsafe-eval'`, and re-hardening it back to `'self'` alone takes the
spreadsheets down with it.

- **`'wasm-unsafe-eval'`, never `'unsafe-eval'`.** The narrow token grants
  WebAssembly compilation and nothing else; `'unsafe-eval'` would also re-open
  `eval()` and `new Function()` on JavaScript, on the one origin that holds
  session tokens and renders attacker-supplied email HTML.
- **`connect-src` already covers the fetch.** The wasm is a same-origin
  fingerprinted `/assets/` file, so `'self'` is enough — only the compile step
  ever needed a new token.
- **This is the whole product surface, not just the web app.** The desktop
  shells load the hosted admin (`desktop/src-tauri/tauri.conf.json` →
  `frontendDist: https://app.nessie.works`, `security.csp: null`), so they
  inherit this header verbatim. One wrong policy breaks web, macOS and Windows
  identically, and one fix repairs all three.
- The marketing site (`web-nginx.conf`) serves no workbook and keeps the strict
  `script-src 'self'`.

## GBP number-format literals

The pinned engines parse bare `£#,##0.00` as an invalid display format even
when the underlying numeric input or formula is valid. Explicit `num_fmt`
mutations share a bounded GBP literal guard: bare unquoted/unescaped `£` is
refused before style mutation, with quoting guidance. Quoted `"£"#,##0.00`,
escaped `\£#,##0.00` and bracketed currency forms remain unchanged. Quoted
labels, doubled quotes, outside-string escapes and spacing tokens retain the
pinned parser's meaning. Formatting actions validate before an optional clear
or any durable batch; no value, formula or existing journal is normalized.
This is a demonstrated currency-literal guard, not comprehensive number-format
validation, an engine upgrade or a repair of historical imported workbooks.
The paired raw-binding regression lives in `packages/spreadsheet/test/number-format.test.ts`.

## Engine pinning, and an upgrade is a data migration

`SPREADSHEET_ENGINE_VERSION` pins one exact version across the API, the worker
and the browser (`@ironcalc/nodejs` 0.8.3 + `@ironcalc/wasm` 0.8.4, exact).
`packages/spreadsheet/test/engine-pair.test.ts` proves the pair converges in
both directions in CI. Production is greenfield, so there is **no** dual-engine
alias, no format shim and no compatibility layer.

Bumping the pin, in order:

1. **From the previous release, as the last step of its own deploy:** snapshot
   every live page without a version or with `snapshot_seq < head_seq`. Hold
   writes during the final pass and verify the saved version covers the head
   before switching the engine. The old engine can render outstanding edits
   from its hot snapshot and journal. A missed page stays read-only on the new
   engine until the old engine has exported that head.
2. The new release rebuilds each page from that xlsx:
   `UserModel.fromXlsx` → new `hotSnapshot`, new `engineVersion`, `headSeq + 1`
   with a `restore` batch, older batches pruned, caches evicted. This is the
   `spreadsheet.engine-migrate` job, enqueued by the sweep.
3. Until a page is migrated the write door answers `409
   SPREADSHEET_ENGINE_MISMATCH` and the pane says "being upgraded, read only",
   so a blue-green swap is safe.
4. Anything the xlsx cannot carry is lost at that point. That is by design. The
   filter model is ours and lives on the head, so it survives untouched.

## The UI: wrap, do not fork

CSV imports and workbooks use the documents' shared floating bottom action bar,
including its responsive More menu. Sort, filter, find, history, export and the
phone formatting toggle use labelled icons; fullscreen and Save version retain
visible text. Find and filter keep live button anchors for their popovers.
The grid reserves bottom space so the bar does not cover sheet tabs. Find steps
by matched cell coordinates, so presence updates cannot reselect the same match
in a render loop.

- **Nothing in the repo modifies the library.** All three IronCalc packages are
  plain version references (`@ironcalc/workbook` 0.8.3, `@ironcalc/wasm` 0.8.4,
  `@ironcalc/nodejs` 0.8.3), there is no `patches/` directory and no
  `pnpm.patchedDependencies`. Everything Nessie needs that the package does not
  publish is done from outside it.
- **The repaint: one synthetic `Escape`** (`WorkbookHost.tsx` → `repaintGrid`).
  `IronCalcHandle` has `setLanguage` and nothing else, and the only thing that
  paints the canvas from the current model is a re-render of the widget's
  **`Workbook` subtree** — `Worksheet` rebuilds `WorksheetCanvas` and calls
  `renderSheet()` in a dependency-free effect. `Workbook` drives that from a
  private `useState` counter, every keyboard action it handles bumps that
  counter, and Escape is the one whose handler changes nothing else worth
  keeping. So `redraw()` is
  `container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', … }))`
  aimed at `.ic-workbook-container`.
- **Aiming it at that element is the whole safety argument.** The widget's key
  handler starts with `event.target !== root` → return, so targeting the
  container is both what makes it run and what keeps the event away from the
  cell editor's `<textarea>` handlers below it: a peer's batch landing while
  somebody is typing leaves their editor open with its text. React's synthetic
  `stopPropagation()` calls the native one, so the event dies at React's root
  container — measured: 0 listeners reached on `document`, `body` or `window` in
  the bubble phase. Capture-phase listeners still see it, which is why
  **`SpreadsheetPane`'s fullscreen Escape requires `event.isTrusted`**; without
  that line every peer batch threw the person out of fullscreen.
- **What it costs, exactly.** Escape also clears the cut outline and disarms the
  format painter (`WorkbookState.clearCutRange()` / `setCopyStyles(null)`). Both
  are drawing state: a paste reads `type: "cut"` off the clipboard payload, so
  paste semantics do not ride on `cutRange`. That is the only measured
  difference from the patch this replaces.
- **Two cheaper nudges do not work** and the measurement is in
  [the spike record](../plans/2026-09-15-spreadsheets-ironcalc/spike-cd-render-touch.md):
  a `window` `resize` and a synthetic `scroll` on `.ic-worksheet-wrapper` both
  repaint the canvas, but they only re-render `Worksheet`, so the address box,
  the formula bar and the sheet tab bar stay stale — which breaks find/replace
  stepping, whose whole job is to move the selection and show where it went.
- **An upgrade must fail loudly**, which is what a patch file did for free and a
  DOM reach-in does not: `admin/test/spreadsheet-repaint-contract.test.ts` pins
  the version, the container class, the `target !== root` guard, Escape's route
  to `onEscape`, that `onEscape` still bumps the counter and gained no side
  effect worth keeping, and `Worksheet`'s dependency-free repaint effect. If it
  goes red, do not loosen it — re-read the new `dist/ironcalc.js`, and check
  first whether upstream has published a repaint on `IronCalcHandle`, because a
  published method beats a synthetic key press.
- The rest is own-property wrappers on the wasm `Model` instance (52 of them,
  no fork) for intent recording, flush and selection frames; a delegated
  `input` listener on the editor textarea for drafts; our own presence overlay;
  our own action bar.
- **`IronCalc` builds `WorkbookState` in its root render body**, so a parent's
  re-render discards in-cell editing state even with referentially stable
  props. Memoising the element is what makes React skip the subtree. The
  synthetic Escape is safe because it re-renders the subtree rather than the
  root.
- **An empty send queue flushes as one `0x00` byte**, so a naive flush loop
  burns a `seq` per microtask. `isEmptyDiffPayload` is the guard.
- **The workbook stays classic white in every app theme.** The grid wrapper
  scopes the existing Daylight palette to the canvas, row/column headers,
  formula bar, formatting controls, sheet tabs and column filter buttons.
  `WorkbookHost` resolves IronCalc's variables from that local surface rather
  than the document root. The surrounding page and Nessie dialogs keep the
  selected theme, including uploaded and organisation palettes. Theme changes
  with identical workbook variables preserve an in-progress cell edit.
  `--palette-common-black` is a **foreground** token — mapping it to a surface
  erased the toolbar, and only a screenshot caught it.
- The grid chunk is lazy: 667 kB JS (173 kB gzipped) + 72 kB CSS + 1.97 MB wasm
  (675 kB gzipped), proven lazy on a production build. `LiveSpreadsheetPane` is
  the lazy entry point.

## Current-page Site agent

`WorkbookHost` registers `workbook_inspect`, `workbook_select`, `workbook_write`
and `workbook_format` through the shared Site agent capability registry. This
also works when the browser has no native `document.modelContext` API. The
registry indexes only generic tool metadata; sheet names, cell values and
selection data remain ephemeral current-page results.

Inspection returns at most 100 fully visible cells and 12 KiB of cell data from
the selected sheet. Hidden sheets, zero-height rows, zero-width columns and
offscreen cells are excluded. Only the selected cell's formula-bar input is
returned; truncation is explicit. Selecting a visible tab or an explicit A1
range is navigation, followed by another inspection before any edit.

Writes and formatting require the observation from that inspection. The adapter
rechecks the active workbook, viewport, selection and observed cell contents and
styles. A changed document, hidden grid, revoked write permission or pending
cell/formula-bar draft refuses the action. It never commits or discards a
person's draft. IronCalc's always-visible formula-bar textarea is a read
surface while idle; draft detection uses the cell editor's rendered edit-state
class, which reflects an active edit from either editor even after focus moves.
Formatting reuses the existing currency-literal guard
through the browser-safe `@nessie/spreadsheet/engine` export.

Edits call the mounted model through `applyIntent`, with evaluation paused,
then use its existing journal bridge, flush and repaint. A result says
completion only after IronCalc's React render/effects and the next animation
frame, so the next inspection observes the new viewport rather than racing its
redraw. An edit result says
`applied_locally` with `persisted: false`; the ordinary live lane still owns
server admission, retry, conflict handling and durable completion. No new API
or workbook cache is introduced. The local-only Site agent workbook fixture
checks the actual IronCalc host and this shared registry at 1280 and 390 px;
focused unit tests use the real wasm engine and journal bridge. The browser
fixture applies a CSP permitting WebAssembly while forbidding JavaScript code
generation; argument validation uses the SDK's shared interpreted validator.

## Honest feature gaps

IronCalc 0.8 has formulas, styles, number formats, frozen panes, defined names,
named styles, conditional formatting and hyperlinks. It does **not** have:

- **Merged cells.** The string `merge` does not appear in either binding or in
  `wasm_bg.wasm`. Merges cannot be added in our layer — the grid is IronCalc's
  own canvas renderer and the model has nowhere to store them. Owner decision,
  2026-09-16: stay on IronCalc and accept the gap. A merged range **survives an
  xlsx round trip** (it is preserved in the file and invisible to the API), so
  an imported workbook does not lose its merges on save; it simply cannot show
  or edit them. The import warning list says so.
- **Data validation.** Absent. Imported, warned about, not editable.
- **Cell comments / notes.** Absent.
- Charts, images, drawings and pivot tables. Absent.
- An imported **autofilter** is read into `Table` and never written back, so
  that one is genuinely lost on a round trip.

**Sort, filter and find/replace are ours, not the engine's.** Reference-preserving
sort (formula meaning kept under Excel/Sheets copy semantics via `getTokens`), a
persisted per-sheet filter model applied as engine row hiding and visible to
agents, and find/replace across sheets all live in `@nessie/spreadsheet` and
`@nessie/knowledge`. Do not look for them in IronCalc, and do not assume the
engine will enforce anything about them.

Two more measured surprises worth knowing before writing code against the
bindings: **hidden is not queryable as a boolean** (a hidden row or column
reports size 0; there is no `getRowsHidden`), and **`pasteCsvString` is TSV**,
not CSV — it also needs `setSelectedCell` placed first and treats the area as
an anchor, so we parse CSV ourselves.

The standing rule for every behavioural question this file does not answer:
**do what Google Sheets does.** Check it in Sheets before choosing, and record
the answer in the plan's `decisions.md`.

## Verification

- `pnpm --filter @nessie/admin test:e2e:spreadsheets` — two real browsers, two
  real accounts, one API and one database, nothing stubbed: a live batch, the
  presence overlay and draft ghost, the structural rebase, the offline queue and
  phone touch selection. CI runs `node admin/e2e/spreadsheets/ci.mjs` in
  Navigation Transitions, which **starts and stops its own servers** rather than
  adopting a listening one — a run that adopted another worktree's API seeded
  into the wrong database and said nothing about it. The suite raises its own
  API's login rate limit, or a local re-run fails at 10 sign-ins per IP per
  10 minutes.
- `api/test/knowledge-multi-instance.test.ts` — two replicas over one
  database: ops cross, collaboration presence crosses and re-announces, the cache is fast-forwarded.
- `worker/test/db/spreadsheet-sweeps.test.ts` — the three sweeps against real
  rows.
- `packages/knowledge/test/spreadsheet-person-edits.test.ts` — typed changes and
  undo against the real engine and database, including a browser replaying the
  resulting journal; `spreadsheet-person-pure.test.ts` beside it covers the
  history fold and the rebase without either.
- `api/test/spreadsheet-sharing.test.ts` — the sharing matrix above, end to
  end through the routes, plus the live lane under a revoked share.
- `packages/knowledge/test/spreadsheet-documents.test.ts` — a spreadsheet in a
  folder: its indexing state, the Latest listing, and the move rules.

- `mobile/test/docs-native/sheets.swift` and `DocsSheetRulesTest.kt` — what the
  apps work out themselves: the clipboard, number formats, the write queue, the
  cells drawn before the answer, refusals and filters.

## Known gaps

- **The apps do not have everything the browser grid has.** Missing: a fill
  handle, pinch to zoom, suggestions while a formula is typed, and a preview of
  borders before the server answers. Undo covers the person's own changes made
  in an app, not those made in a browser, and not filters.
- **An agent cannot colour a sheet tab.** Both bindings have `setSheetColor`, and
  the apps use it; `sheet_tabs` still refuses the action.
- **Server-built structural batches carry no intents** (see above). Every agent
  structural write is unrebasable by an open pane.
- **A spreadsheet cannot be copied by a transfer**, only moved
  (`TRANSFER_COPY_SPREADSHEET`). A move keeps the page id, so the head, the
  journal and the filters follow it; a copy writes a new page, and nothing in
  `planTransferCopy` writes the `SpreadsheetHead` that makes one a workbook, so
  the copy would be a row that says `spreadsheet` and throws on `loadHead`. The
  implementation this is waiting for is the one the import pipeline already is
  — the copied version's `.xlsx` staged and parsed by the worker — which needs
  an asynchronous per-page state the transfer contract does not have yet.
- **`sheet_export` renders synchronously on the API, with no threshold, and
  that is a measured decision rather than an oversight.** `exportXlsxBytes`
  costs about 1.2 µs a cell on this hardware — 22 ms at 20 000 cells, 97 ms at
  100 000, 465 ms at 400 000 — so the largest importable workbook (~2 M cells)
  blocks one replica's event loop for roughly two to three seconds, not the
  four seconds a million cells that the plan feared. Refusing above a cap would
  stop a person downloading their own spreadsheet; an asynchronous export would
  change the tool's contract and the download flow for a two-second stall
  nobody has hit. Both were judged worse than the stall. What is genuinely open
  is the adversarial case: nothing rate-limits an agent calling
  `nessie_sheet_export` in a loop against a large sheet. Revisit with the
  numbers above when there is a workbook big enough to make it matter.

A format call that clears formatting and then applies a style uses separate,
deterministic operation IDs for those two batches. The clear step cannot cause
the style step to be mistaken for its replay. Replaying the complete call adds
neither batch and preserves the final style; a clear-only call keeps its
original operation ID. Number-format preflight still precedes the clear.
