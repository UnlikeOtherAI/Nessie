# Spreadsheets

**Scope:** IronCalc workbooks (`KnowledgePage.kind = 'spreadsheet'`), browser grid (`@ironcalc/workbook`/`wasm`), mobile grid (`DocsSheetSession`), live SSE, `sheet_*`/`nessie_sheet_*`, Site agent, imports/exports/compaction.
**Gate:** `pnpm --filter @nessie/admin test:e2e:spreadsheets` (`node admin/e2e/spreadsheets/ci.mjs`) · `test:spreadsheet-publication` (`@nessie/knowledge`) · `test:sheet-export` (`@nessie/worker`) · `test:collab-presence` (`@nessie/schemas`) · `test:e2e:spreadsheet-bootstrap` (`@nessie/admin`)

Design measurements: `decisions.md` in `docs/plans/2026-09-15-spreadsheets-ironcalc/`.

## Access: a page's rules, never the kind's own

- Every surface calls `accessPageSpace(read|write)` (routes + live lane connect) or `accessSpaceForPageCreate` (create/import).
- **Both halves required:** space grant AND every retained version readable (disclosure basis applies to live lane too).
- **Shares (`KnowledgePageShare`):** `view` grants bootstrap, catch-up, range, find, export, presence; `edit` adds write, filters, save version, restore. Publish/move/delete/reshare call `requirePageOwnerWrite` (ignores shares). Folder shares apply via ancestor walk.
- The web version notice stays visible and dismissible for viewers. Restore appears there and in History only when the workbook is editable, including after an engine migration finishes.
- A failed restore leaves its notice or History confirmation available for retry. Save version keeps the comment until cancellation or a successful write. Workbook Find must not replace an open dialog.
- **First filter.** Editors select a block with a header and at least one data row. A single selected cell uses the sheet's used extent. The web picker reads `GET /layout` only when the sheet has no saved filter. Cancel discards the draft, OK saves it, and subsequent column changes keep that range. Viewers see the active criteria without editing controls.
- **3 places must agree:** route auth, `bootstrapSpreadsheet` `viewer.canWrite`, delivery-time lane recheck `canReadSpaceForDocumentLane` (hard-delete revocation stops open lane within 1 window).
- **Agents hold no shares:** `viewerHoldsPageShare` rejects non-person actors (`sheet_*` = space rules only). MCP `nessie_sheet_*` resolves as approving person (inherits shares).
- Batch summary travels separately (never seen by access layer). Provenance uses `resolveKnowledgeSpaceTeamId` (nullable `teamId` is visibility, not missing team; rejects cross-team attribution). Each CSV upload creates its own spreadsheet keeping original attachment.

## Publication is the live workbook

- Spreadsheets (incl. CSV/TSV/XLSX imports) are published from creation — no draft/Publish action (import parsing progress is separate).
- Every durable snapshot atomically updates published-version pointer via version writer; metadata edits stay published; Save version records a recovery point.
- Migration repairs non-deleted draft spreadsheets w/ a head (using head's saved version if present; empty publishes w/ unsaved indexing state); leaves archived pages, normal docs, grants, disclosure unchanged.
- Gate: `test:spreadsheet-publication` on `@nessie/knowledge` with `DATABASE_URL`.

## One write door, one lock, one order

- **`sheet_export`:** Uploader = run's effective requester (same actor convention as `send_message`; never model arg; no person = no uploader, cannot post). `postTo` reuses canonical message doorway (selected-team visibility, source disclosure, tx claim of requester's own unlinked upload only).
- **Export authorship:** Assistant msg attributed to producing agent w/ run/source lineage (`onBehalfOfUserId` only for real PA's verified presence principal); zero new wake, ticket steer, mention alert, or user memory. Refused `postTo` returns correctable error + saved attachment ID + download path. Gate: `DATABASE_URL=… pnpm exec turbo run test:sheet-export --filter=@nessie/worker --concurrency=2`.
- **`sheet_structure` resize:** Pixel units for rows & columns (description must state pixels, not Excel char widths). Format clear+style uses separate deterministic op IDs (clear-only keeps original ID; number-format preflight runs before clear).
- **`applySpreadsheetBatch` (`packages/knowledge/src/spreadsheet/apply.ts`):** Sole mutator (browser, builtin, MCP, import, restore, migration, compaction; API & worker call `@ironcalc/nodejs`):
  1. `pg_advisory_xact_lock(hashtextextended('spreadsheet:<pageId>'))` (tx-scoped).
  2. Consult `createSpreadsheetService` closure cache (never module scope) + fast-forward from journal to tx head (`modelAtHead`); cache seq > head = corruption → rebuild.
  3. `pauseEvaluation()` → apply → `resumeEvaluation()` → `evaluate()`.
  4. `seq = headSeq + 1`, journal row, head update, audit row.
  5. Publish **after** commit.

### Concurrency

- `seq` (assigned under lock) is canonical order (IronCalc diffs are absolute, sheet-index addressed).
- Cells = last-writer-wins (no cell locks; presence shows collisions). Crossing structural batch on same sheet → `409`.
- Refused client rebases via intent replay: undo pending, apply foreign batches `> seenSeq`, shift recorded calls across *all* structural batches (incl. lane + 409 `since` duplicates). Relies on `@ironcalc/wasm` 0.8.4: `applyExternalDiffs` does not enter undo stack.

### A structural batch must carry its intents, or it cannot be rebased across

- `SpreadsheetAppliedBatch.structuralIntents` carries row/column intents only (never keystrokes). Missing intents = unrebasable (client drops pending + warns).
- **Current limit:** `advisorySummaryForAction` (`packages/knowledge/src/spreadsheet/writes.ts`) emits no `intents` — restore, import, engine migration, and agent `sheet_structure` insert/delete are unrebasable. New server structural paths must populate `intents`.

## A client without an engine sends typed changes

Browser submits diffs to `/spreadsheet/ops`. Apps send typed ops (`packages/schemas/src/spreadsheet-edits.ts`, `api/src/routes/knowledge-spreadsheets-edits.ts`, under `/api/v1/knowledge/pages/:pageId/spreadsheet`):

|Route|Grant|Behavior|
|---|---|---|
|`GET /layout?sheet`|read|Sheets (color/hidden), extent, frozen lines, non-default sizes (0 = hidden), `canWrite`/`canUndo`/`canRedo`/`headSeq`|
|`GET /window?sheet&a1`|read|Non-empty/styled cells in rectangle (deduped styles)|
|`GET /column-values?sheet&a1`|read|Distinct values for filter (≤2,000)|
|`POST /edits`|write|`{clientOpId, baseSeq, ownOpIds, operations, view?}` → `seq` + changed/recalculated `view` cells|
|`POST /undo`|write|`{clientOpId, direction, view?}` → same|

- Same `editSpreadsheet` (`person-edits.ts`) → `applySpreadsheetBatch`, reusing `writes.ts` & `agent-edits.ts` (idempotent on `clientOpId`).
- `person-rebase.ts` shifts stale ops across structural batches since `baseSeq` (skipping `ownOpIds`); unshiftable → `SPREADSHEET_STRUCTURAL_CONFLICT`. Row/col/sheet/sort travel 1/batch (`structuralKind`).
- Per-person journal undo (`recording.ts` stores inverse in `undo_diffs`; undo batch carries `undo_kind`/`undo_of_seq`; blocked after structural moves → `SPREADSHEET_UNDO_BLOCKED`; reset on restore/import/upgrade; separate from browser undo).
- Refusals emit `SPREADSHEET_EDIT_ERROR_CODES` (localized, never server English). `/find` takes `a1`, `regex`; `/replace` takes `scope`, `selection`, `all` (`all: false` replaces first cell match only).
- For `/replace`, a single match (`all: false`) and an explicit range both require `sheet` and `selection`. An explicit sheet scope requires `sheet`. Incomplete targets return `400 VALIDATION_ERROR` before any write. Omitting the scope and sheet together still searches the workbook for a multi-cell request.

### How the apps hold a sheet

- `DocsSheetSession` in Swift (`mobile/modules/nessie-chat/ios/Docs/DocsSheet*.swift`) & Kotlin (`mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/docs/DocsSheet*.kt`) — change both. UI: `NessieSheetGrid`, `NessieFormulaLine` (`packages/mobile-ui`).
- Reads `100 × 26` blocks on screen; live batch invalidates + refetches keeping stale cells. Edits render optimistically (formulas show raw text; apps calculate nothing).
- Serial in-memory write queue w/ `clientOpId` (retry 1–30s offline; close drops unsent). Structural ops (insert/delete/move/sort/most sheet commands/undo of sent op) refused offline & block edits until landed + refetched.
- Map `SPREADSHEET_EDIT_ERROR_CODES` in `DocsSheetRules.refusal` (both platforms) + `Sheets.xcstrings`.

## Evaluation is paused around every apply

- Wrap whole catch-up in one `pauseEvaluation()` → `applyExternalDiffs` → `resumeEvaluation(); evaluate()` (quadratic unpaused: 200k diffs = 2,285s vs 164ms; 20k = 24s vs 15ms).

## `toBytes()` is not byte-stable; identity is `canonicalHash`

- `.icalc` `toBytes(m)` permutes across instances (`fromBytes(toBytes(m))` ≠ `toBytes(m)`). Never compare bytes or hash `.icalc` into `sourceContentHash`. Use `canonicalWorkbook` / `canonicalHash` / `assertSameWorkbook` (`packages/spreadsheet/src/canonical.ts`) or xlsx rendition.

## Two uncatchable Rust aborts, and the rules that follow

1. **`saveToXlsx` missing parent dir panics replica:** route every engine file call through `withTempDirectory` (`packages/knowledge/src/spreadsheet/engine.ts`: `mkdtemp` 0700, `randomUUID()`, cleanup in `finally`; refuses overwrite, no ext, blocks loop).
2. **Stdout write failure on `fromXlsx` + `evaluate()` aborts Rust thread:** drain fd 1 (never close during import).

- **Rules:** imports run on worker (`spreadsheet.import`), never API path; large exports belong on worker; `@nessie/spreadsheet` runs `--test-concurrency=1`; call `evaluate()` after `fromXlsx` (else `#ERROR!`); cap imports by uncompressed size & cell count (XML expands ~11:1; 1M cells ≈ 3.27 MB file, 864 MB RSS).

## The live lane

- Ephemeral SSE `GET /pages/:pageId/live` (`api/src/realtime/document-lane.ts`, `NOTIFY`; never WS — `filterAuthorizedScopes` treats unknown kind as `agent`, breaking old replicas).
- `document` envelope keeps `scopes: []` for deploy compat until no replica predates `2026-09-16` (new realtime kinds must stay inert to prior build).
- No `Last-Event-ID`/hydration/buffer; saturated socket drops (clients refetch by `seq`). Oversized `sheet.ops` sends `diffs: null` (client fetches `seq`).
- Per-event entitlement memoized `REALTIME_ENTITLEMENT_TTL_MS` (absent = deny; delivery uses stored-identity arm — `loadUserViewer` denies without session — and builds space via `mapSpace`, never raw `findFirst`, or `canReadSpace` throws on `memberUserIds` killing Node 22 for non-`organization`/`project` visibility).
- Lane & write POST are separate connections; send path runs jittered retry ladder (reset on write success or lane reconnect); initial connect refusal must surface.

### Presence is stateless

- Shared layer: [collaboration presence](collaboration-presence.md) (`collab.*`, `kb_page_presence`). Cells anchor: `{kind: 'cells', sheet, selection, cursor}` + server-stamped `sheetName`. `draft` requires write grant. Agent writes play `planAgentPresence` (≤20 cells, 2.5s).

## Versions, compaction and the sweeps

- **No version-retention policy** (safety net for ungated agent writes). Durable version = `.xlsx` on `KnowledgePageVersion` (not version-coupled `bitcode`); `.icalc` kept beside it, text projection in `body`.
- Auto-version triggers: every `compactEveryBatches` (200), after `compactAfterIdleMs` (5m idle), pre-destructive op, agent's first write, post-import, post-restore (create writes none; idle sweep adds first). Search stale between versions (pane find & `sheet_find` read live model).
- Scoped inference origin stored on head in same tx as `seq`; snapshot reads origin + workbook under 1 page lock for version-indexing hook. Non-UOA write / unattended migration clears to explicit `null` (never substitutes later saver; import transfers after actor/head check; claim is never a credential).
- `worker/src/control/spreadsheet-sweeps.ts` (60s `withSweepLock`): idle compaction (`spreadsheet.compact`, keyed by `headSeq`), journal pruning (`<= LEAST(snapshot_seq, hot_snapshot_seq)` older than `opsRetentionDays`; expired client gets `SPREADSHEET_CATCH_UP_EXPIRED` → re-bootstrap), engine migration.
- Write response: `{batch, replayed, noop, headSeq, sheetNames, safetyNetVersionId}` (matches `sheet.snapshot` toast). `'restore'` must stay in `SPREADSHEET_STRUCTURAL_KINDS`.

## Large binary snapshots and diffs

- Validate base64 via single alphabet/padding scan + 4-char length check (never Zod `.base64()` regexp — crashes WebKit/V8 on multi-MB snapshots). Gates: `test:collab-presence` (`@nessie/schemas`), `test:e2e:spreadsheet-bootstrap` (`@nessie/admin`, >8.7M-char snapshot, `SPREADSHEET_EVIDENCE_DIR`).

## Serving it: the admin CSP must carry `'wasm-unsafe-eval'`

- `workbook-engine.ts` loads `@ironcalc/wasm/wasm_bg.wasm?url` (same-origin `/assets/`) via `init()` / `WebAssembly.instantiateStreaming`. `infrastructure/docker/admin-nginx.conf` MUST carry `script-src 'self' 'wasm-unsafe-eval'` (never `'unsafe-eval'` / `eval()`). `connect-src 'self'` suffices. Desktop (`desktop/src-tauri/tauri.conf.json` → `https://app.nessie.works`, `security.csp: null`) inherits verbatim. `web-nginx.conf` keeps strict `script-src 'self'`.

## GBP number-format literals

- Pinned engines reject bare `£#,##0.00`. Explicit `num_fmt` mutations run bounded GBP guard (refuse unquoted/unescaped `£` pre-clear/pre-batch w/ quoting guidance; allow `"£"#,##0.00`, `\£#,##0.00`, bracketed forms). No value/formula/journal rewrite. Gate: `packages/spreadsheet/test/number-format.test.ts`.

## Engine pinning, and an upgrade is a data migration

- `SPREADSHEET_ENGINE_VERSION` pins exact versions (`@ironcalc/workbook` 0.8.3, `@ironcalc/wasm` 0.8.4, `@ironcalc/nodejs` 0.8.3; no `patches/`, no `pnpm.patchedDependencies`, no shims). Convergence: `packages/spreadsheet/test/engine-pair.test.ts`.
- Bump order: (1) old release snapshots every live page w/ missing version or `snapshot_seq < head_seq` (hold writes final pass); (2) new release runs `spreadsheet.engine-migrate` (`UserModel.fromXlsx` → new `hotSnapshot`, `engineVersion`, `headSeq + 1` `restore` batch, prune older batches, evict caches); (3) unmigrated page returns `409 SPREADSHEET_ENGINE_MISMATCH` (read-only); (4) filter model on head survives.

## The UI: wrap, do not fork

- Shared floating bottom action bar + More menu (reserves grid bottom space); labelled icons for sort/filter/find/history/export/phone format toggle, text for fullscreen & Save version; find steps by cell coords.
- **No library patches.** `IronCalcHandle` exposes only `setLanguage`; `WorkbookHost.tsx` → `repaintGrid` / `redraw()` dispatches synthetic `KeyboardEvent('keydown', { key: 'Escape' })` at `.ic-workbook-container` (guard `target !== root` avoids cell `<textarea>`; `onEscape` bumps `Workbook` `useState` counter so `Worksheet`/`WorksheetCanvas` calls `renderSheet()`; clears only `WorkbookState.clearCutRange()`/`setCopyStyles(null)` — paste reads `cutRange` from clipboard; `resize`/`scroll` on `.ic-worksheet-wrapper` leave bars stale).
- `stopPropagation()` dies at React root (capture phase still fires), so `SpreadsheetPane` fullscreen Escape MUST require `event.isTrusted`. Pinned by `admin/test/spreadsheet-repaint-contract.test.ts` (check `dist/ironcalc.js` + `IronCalcHandle` on upgrade).
- 52 own-property wrappers on wasm `Model`; delegated `input` listener for drafts; memoize `IronCalc` element (builds `WorkbookState` in render body). Empty send queue guard: `isEmptyDiffPayload` (blocks `0x00` seq burn).
- Daylight scoped locally on grid wrapper (`--palette-common-black` is foreground, never surface); identical vars preserve live edit. Lazy chunk: `LiveSpreadsheetPane` (~667 kB JS / 72 kB CSS / 1.97 MB wasm).

## Current-page Site agent

- `WorkbookHost` registers `workbook_inspect`, `workbook_select`, `workbook_write`, `workbook_format` on shared Site agent registry (no `document.modelContext` required; sheet/cell data never indexed).
- Inspect: ≤100 visible cells, ≤12 KiB active sheet (skips hidden sheets, 0-size rows/cols, offscreen; selected cell formula only; explicit truncation). Select: visible tab or A1 range (re-inspect before edit).
- Write/format require observation; recheck workbook, viewport, selection, observed values/styles; refuse on change/hidden/no write/active draft (never commit/discard draft; checks cell editor edit-state class). Format reuses GBP guard from `@nessie/spreadsheet/engine`.
- Applies via `applyIntent` (paused eval) → journal bridge/flush/repaint; resolves post-React effects + next rAF as `applied_locally` (`persisted: false`; live lane owns durability). Fixture checks CSP + shared validator at 1280/390px.

## Honest feature gaps

- Missing in IronCalc 0.8: merged cells (preserved silently in xlsx round trip, import warns), data validation (imported, warned, uneditable), cell comments/notes, charts/images/drawings/pivot tables. Imported **autofilter** (`Table`) is dropped on round trip.
- Sort (reference-preserving via `getTokens`), persisted filter model (engine row hiding), and cross-sheet find/replace live in `@nessie/spreadsheet` & `@nessie/knowledge`.
- Quirks: hidden rows/cols report size 0 (no `getRowsHidden`); `pasteCsvString` is TSV (needs `setSelectedCell` first; we parse CSV ourselves). Default rule: match Google Sheets.

## Verification

- `pnpm --filter @nessie/admin test:e2e:spreadsheets` (`node admin/e2e/spreadsheets/ci.mjs`, starts own servers + raises login rate limit).
- `api/test/knowledge-multi-instance.test.ts` · `api/test/spreadsheet-sharing.test.ts` · `worker/test/db/spreadsheet-sweeps.test.ts`.
- `packages/knowledge/test/spreadsheet-cache.test.ts` · `packages/knowledge/test/spreadsheet-person-edits.test.ts` · `spreadsheet-person-pure.test.ts` · `packages/knowledge/test/spreadsheet-documents.test.ts`.
- `mobile/test/docs-native/sheets.swift` · `DocsSheetRulesTest.kt`.

## Known gaps

- Mobile lacks fill handle, pinch zoom, formula suggestions, optimistic borders; undo covers own app edits only (not browser/filters).
- `sheet_tabs` refuses `setSheetColor` (apps support it).
- Server-built structural batches emit no `structuralIntents` (unrebasable in open panes).
- `sheet_export` / `nessie_sheet_export` runs `exportXlsxBytes` synchronously on API (~1.2 µs/cell; ~2–3s at 2M cells) w/ no agent loop rate limit.
