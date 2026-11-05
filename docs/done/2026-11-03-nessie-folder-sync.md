# Nessie folder sync — implementation plan

Date: 2026-11-03. Status: implemented. Current contract: [folder sync standard](../standards/folder-sync.md). Automated results and remaining owner-run production checks are recorded in [delivery evidence](../evidence/2026-11-04-folder-sync/README.md). Repo root referenced as `C:\Users\ondre\Projects\Nessie` (paths below are repo-relative unless absolute).

This is the archived design, not a claim that every proposed acceptance
benchmark was run. The 2,000-run/60-second simulator target was not demonstrated;
the implementation uses real filesystems and its executed runs are recorded in
the delivery evidence. The signed-in owner's real-document production check
also remains separate from the automated fixture checks.

Scope of this document: two-way, Dropbox-style sync between a person's Nessie Documents (one paired team) and a real folder on their computer, run by the Nessie executor daemon, controlled from the executor's native console (macOS menu bar, Windows tray) and visible in the admin. Acceptance gate: every document the person can read in the UnlikeOtherAI team is present, byte-correct, under `~/Documents/Nessie` on this Windows machine, and edits on either side converge — including a simultaneous-edit conflict — verified against the real app.

Design posture: the **server is the arbiter and every write is conditional and atomic**; the client is a deterministic three-way reconciler over (base, local, remote); **no bytes are ever discarded** — the losing side of every conflict is kept as a page in Nessie *and* as a file on disk, and every delete is a Nessie archive plus a local recycle copy.

---

## 1. Discovery summary

### 1.1 What exists and is reused (never forked)

| Concern | Existing mechanism | Path |
|---|---|---|
| Daemon↔API transport | Outbound-only, Ed25519-signed JSON routes under `/api/executor-daemon/*`, one signature domain per route (`nessie.executor.daemon.<domain>.v1`), executor connection lock `pg_advisory_xact_lock(hashtextextended('executor:<id>',0))`, epoch fencing, 60 s liveness, `observedAt` freshness | `api/src/routes/executor-daemon-routes.ts`, `packages/executor-manage/src/executor-daemon.ts` (`verifyExecutorDaemonSignature`, `lockExecutorConnection`, `requireDaemonExecutor`, `reportExecutorHeartbeat`), `executor/src/daemon-signature.ts`, `executor/src/api-client.ts` |
| Bytes from a daemon | `POST /api/executor-daemon/commands/attachment` (4 MiB JSON/base64, own `attachment` domain, per-IP + per-executor rate buckets, signature checked before decode) — the pattern, not the route, is reused | `packages/executor-manage/src/executor-command-attachments.ts`, `docs/executor-protocol/command-attachments.md` |
| Daemon loop | `serveExecutor`: 1 s command poll, 20 s heartbeat, `createNonOverlappingExecutorTask`, reconnect on heartbeat failure, parent-liveness shutdown | `executor/src/daemon-server.ts`, `executor/src/daemon.ts` |
| Owner-only local state | `executor-state.json` via `replaceOwnerOnlyJson` + `withStateMutationLock`; `ensureExecutorRuntimeDirectory(stateDir)` for daemon scratch | `executor/src/state-store.ts`, `executor/src/owner-only-json.ts`, `executor/src/state-security.ts` |
| Local policy proposal from the apps | `configure --configuration-input-stdin` (`ExecutorConfigurationInput`), `describe --json` (`ExecutorDescription`) | `executor/src/configuration-input.ts`, `executor/src/describe.ts`, `executor/src/cli.ts` |
| Native consoles | Shared `executor/packages/executor-console/*` (index.html, main.js, teams.js, permissions.js, team-drafts.js, autosave.js, `*-words.js` seven-locale copy), bridged by `native.js` → Tauri `console_commands.rs` (Windows) / `ExecutorConsoleBridge.swift` (macOS) | `executor/packages/executor-console/`, `executor/tray-windows/src-tauri/src/console_commands.rs`, `executor/menubar-macos/Sources/App/ExecutorConsoleBridge.swift`, `executor/menubar-macos/Sources/Core/ExecutorCLIInvocation.swift` |
| Default folders | `defaultExecutorWorkspaceFolders` → `~/Nessie` (`nessie`) and the platform shared folder | `executor/src/default-workspace-folders.ts`, `executor/src/workspace-folders.ts` (nesting/duplicate rules `assertExecutorWorkspaceFolders`) |
| Documents model | `KnowledgeSpace` → `KnowledgePage` (`kind` document/file/spreadsheet/folder, `parentPageId`, `position`, `revision` CAS, `openVersionId`, `status` draft/published/archived, `deletedAt` on spaces) → `KnowledgePageVersion` (`body` HTML projection for rich text, `attachmentId` + `sourceContentHash` for files, `basisScopes`/`disclosureSources`) | `api/prisma/schema.prisma` lines 8625–8948 |
| Canonical writers | `createPage`, `updatePage` (revision CAS → `KnowledgePageRevisionConflictError`), `addFileVersion` (`expectedLatestVersionId`), `restoreVersion`, `movePage` (`lockKnowledgeTreeMoves`), `archivePage` (`archivablePageIds`, subtree → `status: archived`), `publishPage`, spreadsheet `createSpreadsheetSnapshot`; every version announced through `announceVersionCreated` inside the save tx | `packages/knowledge/src/native-version-writer.ts`, `native-page-create.ts`, `native-provider.ts`, `native-tree-lock.ts`, `version-events.ts`, `spreadsheet/snapshot.ts` |
| Access | `loadSpaceViewer` (live entitlements, never persisted membership), `canReadSpace`/`canWriteSpace`, `readableKnowledgeSpaceWhere`, `canReadKnowledgePageVersion` (disclosure basis), `pageSharedWithUser`, `releasedPublishedPage`; API composition in `createKnowledgeAccess` | `packages/knowledge/src/access.ts`, `space-viewer.ts`, `version-disclosure-access.ts`, `api/src/routes/knowledge-base-access.ts` |
| Bytes | `FileService.store` (streams, quota-gated, `StorageUsageEvent`, `admit`/`onStored` hooks), `openStream`/`openDownload`, `purgeKnowledgePageFiles`; `storeFileWithRollback` | `packages/runtime/src/files/file-service-contract.ts`, `api/src/services/knowledge-file-store.ts`, `docs/standards/file-storage.md` |
| Markdown projection | `projectMarkdownAttachment`/`readCanonicalMarkdownAttachment` (markdown-it, 5 MiB cap); HTML→Markdown exists only in the worker (turndown in `worker/src/run/pa-tools/knowledge-compose.ts`) | `packages/knowledge/src/markdown-projection.ts` |
| Spreadsheet rendition | `exportSpreadsheet` (xlsx/csv of head or a version) | `packages/knowledge/src/spreadsheet/export.ts` |
| Live human authority for a machine acting for a person | Bindings capture `humanAuthority` (an `AuthorizedActionContext`) and every dispatch re-prepares it live: `prepareActorHumanAuthority(admission, captured)`; `deps.humanAuthority` is the `HumanAuthorityAdmission` | `packages/executor-manage/src/executor-command-authority.ts`, `executor-binding-authority.ts`, `packages/runtime/src/actor-human-authority.ts` |
| Admin computer page | `ComputerPage` TabBar (`overview|agents|people|sessions|activity`), `useComputerPageData`, facades under `admin/src/facades/executors/*`, `computerPath(executorId)` + `?tab=` | `admin/src/components/features/executors/home/*`, `admin/src/navigation/computers.ts` |
| Documents Finder | `DocumentsFinder`, `FinderStatusBar` (the strip under the columns; already hosts the storage meter), `GetInfoDialog` | `admin/src/components/features/knowledge/finder/*` |
| Health alerts | transition-owned, exactly-once `UserAlert` per `health_revision`, explicit recovery | `docs/standards/capability-health-alerts.md` |
| Sweeps | `withSweepLock` (session advisory lock, skip on contention) | `packages/db/src/sweep-lock.ts` |
| Testing | Turbo-only, `DATABASE_URL` exported, shared DB rules, admin e2e headless, executor `node --test` under `executor/test/*.test.ts`, console harness `executor/tray-windows/test/renderer-harness.mjs` | `docs/standards/testing.md` |

### 1.2 Gaps (verified)

1. **No change journal / cursor for documents.** `KnowledgePage.updatedAt` is not commit-ordered and carries no deletes, moves or access changes; `onVersionCreated` fires only for versions (not move/archive/rename-only) and only inside the API process that built the provider. A new, durable, per-space commit-ordered journal is required (§2.5).
2. **No stable path per page.** Titles are free text (`assertDocumentFilename` applies only to agent core documents), duplicates allowed among siblings, no extension rule. A deterministic, collision-safe path mapping is needed (§2.3).
3. **No daemon byte-upload beyond 4 MiB JSON** and no download route a machine key can call; `GET` routes cannot carry the JSON signature body. New signed routes with header-carried envelopes (§4).
4. **No "executor acts for its owner without a run".** Commands carry binding authority; sync has no run. Authority must be captured at a person's confirmation and re-prepared live per call (§4.1).
5. **Delete semantics.** The UI delete (`DELETE /api/knowledge-base/pages/:id`) archives the subtree *and purges file bytes immediately*. There is no unarchive route. Sync needs an archive that keeps bytes for a retention window (§3, D-3).
6. **HTML→Markdown lives in the worker only** (turndown in `knowledge-compose.ts`); must move to `@nessie/knowledge` before the API/executor can reuse it (refactor-before-reuse rule).
7. **Executor has no filesystem watcher dependency** (no chokidar/parcel-watcher); `fs.watch` recursive is available on Windows and macOS in Node 22, Linux needs the periodic reconcile fallback (`fs.watch` recursive on Linux landed in Node 20+ but is unreliable) — design must not depend on watcher completeness anyway (§2.7).
8. **Rich-text pages are TipTap HTML**, with wikilinks, widget embeds and note-highlight anchors that Markdown cannot carry (§2.2, fidelity rule).

---

## 2. Architecture

### 2.1 Principals, scope, consent

- Folder sync is offered **only on a `private` executor** and acts **only for its pairing owner** (`Executor.pairingOwnerUserId`). A project- or organisation-scoped machine is shared by people with different document reach; mirroring one person's documents onto a shared disk is a disclosure error, so it is refused with `EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY`.
- Enabling is a two-party act, matching pairing ("the machine asks, the person claims"): (1) on the machine the person picks a folder (default `~/Documents/Nessie`) and turns **Sync documents** on — the daemon's next heartbeat carries `folderSync.requested = true`; (2) in Nessie (Computers › this computer › **Sync** tab, or the banner the request raises) the person presses **Allow sync on this computer**, which captures their live `AuthorizedActionContext` as `ExecutorFolderSync.humanAuthority` exactly as a binding captures `humanAuthority`. Until confirmed, every sync route answers `EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED` and the console shows "Waiting for you to allow it in Nessie" with an **Open Nessie** button.
- Every sync request re-prepares that captured authority live (`prepareActorHumanAuthority`); a `denied` answer moves the row to `needs_reauthorization` (a button in Nessie, alert once), `unavailable` leaves the request retryable. The `SpaceViewer` for every read/write is built through `loadSpaceViewer` with the prepared actor's live entitlements and the executor's `pairingTeamId` as the selected team. Nothing is decided from persisted membership.

### 2.2 What is mirrored, and how each kind maps

Root layout on disk: `<root>/<Team label>/<Space name>/<page tree…>`. One paired team connection owns one subfolder `<Team label>` (team's display name sanitised, suffixed with the short team id on collision), so several teams on one computer coexist under one root. `<root>/.nessie-sync` (hidden file) holds `{ syncId, executorId, teamId, createdAt }` and is the identity of the folder.

Spaces included (per readable space, evaluated with the viewer each reconcile):

| Space | Mirrored? | Why |
|---|---|---|
| Project and organisation spaces readable by the owner (`canReadSpace`) | yes | the person's documents |
| Personal space (My Docs, `KnowledgeSpace.userId = owner`) | yes, as `<Team>/My Documents/` | theirs |
| Agent homes (`ownerAgentId != null`) and `privateToAgentId` spaces | **no** (default) | agent-private; selectable later per space |
| `sensitivityTier = restricted` | **no**, never | restricted content is humans-in-app only; a disk copy is a new disclosure surface |
| `sensitivityTier = sensitive` | yes, unless the organisation locks `folderSync.includeSensitive=false` (ScopedSetting) | |
| Pages reachable only through a share (`pageSharedWithUser`) | no in v1 | per-page grants have no folder home; tracked as follow-up |
| Pages the owner may read only as a released published body (`publishedReadOnly`) and versions whose basis the owner cannot satisfy (`canReadKnowledgePageVersion` false) | the published body only, as a **read-only mirror**; a version with unsatisfiable basis is skipped and listed under "Not synced" with the reason | disclosure rule |
| `status = archived` pages | no (treated as deleted) | |

Kind mapping (round-trip fidelity stated per kind):

| Page kind | On disk | Server→local | Local→server | Fidelity |
|---|---|---|---|---|
| `folder` | directory | mkdir | `createPage(kind: folder)` | exact |
| `file`, non-Markdown | the attachment bytes, name = title (with the attachment's extension appended if the title lacks one) | stream bytes, verify SHA-256 against `sourceContentHash`/computed digest | `addFileVersion` via upload session | exact bytes |
| `file`, Markdown (`isMarkdownAttachment`) | `.md` bytes | exact bytes | exact bytes → new file version (bytes are the authority, projection derived server-side) | exact |
| `document` (TipTap HTML body) | `<title>.md` rendered by `htmlToMarkdown` (server-side, `@nessie/knowledge`) | render on download; file hash = hash of rendered text | `markdownToHtml` → `updatePage({ body })` | **checked per version**: lossy iff `normalizeHtml(markdownToHtml(htmlToMarkdown(H))) !== normalizeHtml(H)`; a lossy page is mirrored **read-only** (OS read-only attribute + `readOnly: true` in the manifest) and a local edit of it is quarantined, never uploaded (§3 case R1) |
| `spreadsheet` | `<title>.xlsx` rendition of the head (`exportSpreadsheet`) | render on download | **read-only mirror in v1** (D-2): a local edit is quarantined as a conflicted copy with reason "Edit spreadsheets in Nessie"; two-way xlsx import is a follow-up because replacing a live IronCalc head from a file races the op-batch journal | one-way |

Explicit statement: the only kinds that cannot round-trip are rich-text documents with wikilinks/widget embeds/note anchors (detected by the fidelity check, not by guessing) and spreadsheets. Both are mirrored so the person *has* the content on disk; neither silently loses an edit — the edit is kept beside the file and surfaced.

### 2.3 Path mapping, names, collisions

`executor/src/folder-sync/path-mapping.ts` (pure):

1. `fileNameFor(page)`: title → NFC → strip control chars and `\0` → replace illegal chars `<>:"/\|?*` with `_` → trim trailing dots/spaces → if the base (before extension) is a Windows reserved device name (`CON, PRN, AUX, NUL, COM1-9, LPT1-9`, case-insensitive) prefix `_` → cap each segment at 200 bytes UTF-8 (truncate on a code-point boundary, append `~<6 hex of page id>`), cap the relative path at 900 bytes (deeper trees get the `~` suffix on the deepest segments first) → extension: `.md` for documents, the attachment's extension for files, `.xlsx` for spreadsheets, none for folders.
2. **Siblings are compared case-insensitively after NFC** (macOS and Windows file systems are case-insensitive; Linux is not, but one rule everywhere keeps the mapping portable). Two siblings mapping to the same name are disambiguated deterministically: the older `createdAt` keeps the plain name, later ones get ` (2)`, ` (3)` by `createdAt, id` order. The suffix is part of the mapping, not of the title: renaming `Report (2).md` to `Report.md` locally is a rename request of the title to `Report`, which the server accepts (duplicate titles are legal in Nessie) and the mapping re-suffixes.
3. Dotfiles: a title starting with `.` maps to `_.<rest>` (hidden files are ignored by the watcher).
4. Reverse mapping (local create): file name → title = name without the kind's extension, de-suffixed only if the suffix is ours (`name (N)` is kept literally; we never guess).
5. The mapping is a function of the manifest alone, so every computer and every run computes the same tree.

Ignore rules (`ignore.ts`): `.DS_Store`, `Thumbs.db`, `desktop.ini`, `~$*` (Office lock), `*.tmp`, `*.temp`, `.~lock.*#` (LibreOffice), `*.swp`/`*.swo`/`.*.sw?` (vim), `*.part`, `*.crdownload`, `.nessie-sync*`, `#*#`, `.#*`, hidden names starting with `.` — and, hard rule, any symlink/junction/reparse point (never followed; listed once as "not synced: link").

### 2.4 Local sync state (per executor state dir)

Lives in `<stateDir>/folder-sync/` (owner-only, created by `ensureExecutorRuntimeDirectory`'s sibling helper), never inside the user's folder:

- `config.json` — `{ root, enabled, paused, teamLabel, syncId, includeSensitive }` (host path stays local; only `basename(root)` is ever reported).
- `index.json` — the entry table, written atomically (`replaceOwnerOnlyJson`) after every reconcile pass; `journal.ndjson` — append-only op log between index writes, replayed at start and compacted when the index is written. (JSON rather than SQLite: the packaged runtime is plain Node 22 and we add no native dependency; the format is sized for tens of thousands of entries.)
- `cursors.json` — `{ [spaceId]: lastSeq }` plus `snapshotAt`.
- `trash/<yyyy-mm-dd>/<relPath>` — local recycle copies, 30-day retention, listed in the console as **Deleted files**.
- `pending/` — temp files for in-flight downloads (`<pageId>.<versionId>.part`), renamed into place when complete and verified.

Entry (`SyncEntry`, the reconciler's unit):

```ts
type SyncEntry = {
  pageId: string; spaceId: string; kind: 'folder'|'document'|'file'|'spreadsheet'
  relPath: string                       // mapped path at base
  parentPageId: string | null; title: string
  base: { versionId: string | null; revision: number; contentHash: string | null }   // what both sides agreed on
  local: { fileId: string | null; size: number; mtimeMs: number; contentHash: string | null; seenAt: number } | null
  remote: { versionId: string | null; revision: number; contentHash: string | null; readOnly: boolean; fidelity: 'exact'|'lossy'|'oneway' } | null
  state: 'synced'|'pending_upload'|'pending_download'|'pending_move'|'pending_delete'|'held_delete'|'conflict'|'quarantined'|'waiting'|'error'
  detail?: { code: string; message: string; retryAt?: number }
}
```

`fileId` is `String(stat.ino)` with `dev` from `fs.stat(path, { bigint: true })` (NTFS file index on Windows, inode elsewhere): a path that disappears while an untracked path appears with the same fileId and hash is a **rename/move**, not delete+create.

### 2.5 Server change journal (the ordering rule)

New table `knowledge_change_journal` (Prisma `KnowledgeChangeJournal`): `seq BIGSERIAL PK`, `organizationId`, `spaceId`, `pageId?`, `kind` (`page_created | version_created | page_renamed | page_moved | page_archived | page_restored | page_published | space_updated | space_archived | access_changed`), `versionId?`, `revision?`, `parentPageId?`, `title?`, `actorType`, `actorId`, `actorExecutorId?` (set when a sync write made it — the writer's echo key), `createdAt`.

Written **inside the same transaction** as the canonical writers in `@nessie/knowledge` (`createPageInTransaction`, `updatePage`, `addFileVersion`, `restoreVersion`, `movePage`, `archivePage`, `publishPage`, spreadsheet snapshot; `updateSpace`/`archiveSpace`/member changes write `space_updated`/`space_archived`/`access_changed`), through one function `recordKnowledgeChange(tx, row)` in `packages/knowledge/src/change-journal.ts`.

Commit-order guarantee (horizontal-scaling invariant 9): `recordKnowledgeChange` takes `pg_advisory_xact_lock(hashtext(spaceId), hashtext('knowledge_change_journal'))` **immediately before the INSERT, as the last lock in the transaction** (after `lockNativePage` and `lockKnowledgeTreeMoves`, which keep their own keys), so within one space `seq` order is commit order; the lock is released at commit. Readers therefore keep **one cursor per space** and never a global one. Cross-space ordering is not needed by the reconciler. Retention: a weekly sweep (`withSweepLock('knowledge-change-journal-prune')`) deletes rows older than 30 days; a client whose cursor is older than the retention floor is told `cursorExpired` and falls back to a full snapshot reconcile.

The hidden transfer paths (`transfer/copy.ts`, agent-core migration) do not announce versions today; they *do* write journal rows (`page_created`/`page_moved`), because a sync client must learn about every tree change — the journal is a storage fact, not an edit announcement.

### 2.6 Reconciler (pure) — the state machine

`executor/src/folder-sync/reconciler.ts` takes `(entries, localScan, remoteDelta | remoteSnapshot)` and returns a list of **actions**; it performs no I/O. For each entry it classifies

- `L ∈ { same, modified, deleted, created, moved }` from the local scan vs `base` (hash first; mtime/size only as a cheap "unchanged" shortcut — equal size+mtime+fileId ⇒ same, anything else ⇒ hash),
- `R ∈ { same, modified, deleted, created, moved, access_lost, readonly_now }` from journal rows/snapshot vs `base` (version id/revision, never time),

and applies the table in §3. Actions: `download(page, version, toPath)`, `upload(path, page?, base)`, `createRemote(path, parent)`, `moveRemote(page, newParent, newTitle, baseRevision)`, `archiveRemote(page, baseRevision)`, `moveLocal(from, to)`, `trashLocal(path)`, `mkdir`, `merge(...)`, `quarantine(path, reason)`, `conflictCopy(path)`, `holdDelete(page)`, `recordConflict(...)`. Every action carries the entry's `base` so the executor of the action can re-check preconditions (the local hash still equals what the plan saw; the server revision still equals base) and abort back to the reconciler on drift — this is what makes "agent edits arriving mid-sync" and "the user saved again while we were uploading" safe.

Stability: a local change is acted on only when the file has been unchanged (size, mtime, fileId) for ≥ 2 s and is openable for shared read; otherwise it is `waiting` and re-examined on the next tick. Uploads of the same path coalesce (the newest stable content wins; the earlier upload's result is discarded by the precondition check).

Echo suppression: after a successful upload the entry's `base` is set to the version/revision the server returned, so the matching journal row (`actorExecutorId = me`) is recognised as "already applied" and skipped; after a successful download the watcher event for our own write is matched by `(path, size, hash)` against the just-written value and ignored. Both checks are content-based, not time-based.

Mass-delete brake: if one pass would archive more than `max(10, 20 %)` of the entries in a team, or any whole space root or whole `<Team>` folder is missing, those archives become `held_delete`; nothing is archived until the person confirms (console or Nessie Sync tab); downloads and other uploads continue. A missing root or marker file (`.nessie-sync`) is `root_missing`, not a delete of everything.

### 2.7 Watching, reconciling, transfers, resilience

- **Watch:** `fs.watch(root, { recursive: true })` on Windows/macOS; events only *schedule* a scan of the touched subtree. **Periodic full reconcile** every 10 min (and at start, after resume, after a watcher error) walks the tree (`lstat` every entry, no symlink following) because watchers drop events.
- **Pull:** every 5 s while active, `POST /sync/changes` with per-space cursors (long-poll up to 25 s so a Nessie edit lands within seconds); a full `POST /sync/snapshot` (paged, 500 pages per page) at start, on `cursorExpired`, and on every 6th periodic reconcile.
- **Transfers:** downloads stream to `pending/*.part` with `Range` resume, SHA-256 verified before the atomic rename (`fs.rename` onto the target; on Windows the target is first renamed aside and restored on failure). Uploads: files ≤ 8 MiB in one signed request; larger files through a resumable upload session in 8 MiB parts with a per-part SHA-256 and a whole-file SHA-256 verified at `complete` (§4.3). Concurrency: 3 downloads + 2 uploads at a time; bandwidth is not shaped in v1.
- **Backoff/offline:** transport failures use the daemon's ordinary backoff (1 s → 5 min, doubling); a fenced connection (`EXECUTOR_CONNECTION_FENCED`) stops sync until `claimExecutor` re-claims. Offline edits accumulate as `pending_*` entries; on reconnect the journal replays first (remote truth), then the pending local actions are re-planned against it — never applied blindly.
- **Crash safety:** the op log is fsynced before any side effect; every action is idempotent by construction (uploads are keyed by `(pageId|path, contentHash)`; `createRemote` carries a client `key` UUID stored in `KnowledgePageCreationReceipt` so a lost response does not create twice; archives/moves carry `baseRevision`). At start, `pending/` and `journal.ndjson` are replayed; an action whose precondition no longer holds is dropped back to planning.
- **Several computers, several executors, N API replicas:** each computer has its own executor row, cursor set and index; the server never stores per-client state beyond `ExecutorFolderSync` and upload sessions; all arbitration is the page `revision` CAS + `expectedLatestVersionId`, taken under `lockNativePage`, so two computers racing resolve to one winner and one 409 that becomes a conflict copy. Journal reads are plain indexed selects; upload sessions live in object storage (S3 multipart / filesystem parts under the storage root), never on an API replica's disk.

---

## 3. Conflict resolution — the matrix

Rule set (R-rules), in priority order:

- **R1 Read-only wins.** A local edit to a page the owner cannot write (lossy document, spreadsheet, `publishedReadOnly`, view-only share, write-restricted space, revoked access) is never uploaded: the edited bytes are moved to `<name> (your edit – not synced – <yyyy-mm-dd HHmm>).<ext>` beside the file, the mirror is restored, a conflict row says why. Nothing is dropped.
- **R2 Server is the arbiter.** When both sides changed, the server's head keeps the canonical path; the local version is preserved as a conflicted copy **in both places**: on disk as `<name> (conflicted copy – <computer label> – <yyyy-mm-dd HHmm>).<ext>` and in Nessie as a new sibling page of the same name (so it is in history, searchable and shareable). Exception R3.
- **R3 Clean three-way merge for text.** For `.md` documents (exact fidelity only), Markdown file nodes and `text/*` file nodes ≤ 5 MiB in valid UTF-8, a line-based diff3 (`merge.ts`) is attempted over (base, local, remote); if no hunk overlaps, the merged text is uploaded as a new version (`changeComment: "Merged edits from <computer>"`) and written locally; the pre-merge local text is still kept in `trash/` for 30 days. Any overlap → R2. Never for binary or xlsx.
- **R4 Edit beats delete.** A side that edited wins over a side that deleted: the content is restored/recreated and the other side is told.
- **R5 Deletes are soft.** Local→server is `archive` (no purge; bytes kept 30 days, then the existing purge path runs via a sweep); server→local is a move to `trash/`. Restoring from the console re-uploads (new page or new version).
- **R6 Names are structural.** A rename/move conflict is resolved like content: server wins the name, the local name is reported; a create–create at one path with different content is R2.
- **R7 Everything is told once.** Every conflict/quarantine is one `ExecutorFolderSyncConflict` row (unique per `(executorId, clientConflictId)`), one `UserAlert` to the owner (event key = the row id) linking to `computerPath(id)?tab=sync`, one line in the console's Conflicts list; resolving (opening either copy, or pressing "Keep mine"/"Keep Nessie's" in the console) closes it.

| # | Case | Signals | Resolution |
|---|---|---|---|
| C1 | Same file edited on both sides at once (two people, person + agent, two computers) | L modified, R modified (journal `version_created` with revision > base) | R3 if text and clean; else R2 (server head stays, local → conflicted copy file + sibling page). The upload that lost carries `baseRevision`; the server's 409 `EXECUTOR_FOLDER_SYNC_CONFLICT` returns the head so no second round trip is needed. |
| C2 | Edited locally, deleted in Nessie | L modified, R deleted (`page_archived`) | R4: create a new page at the same path with the local content (old page stays archived, its history intact); conflict row "Nessie deleted it, your edit was kept". |
| C3 | Edited in Nessie, deleted locally | L deleted, R modified | R4: re-download the head to the path; conflict row. The local delete is not propagated. |
| C4 | Renamed/moved differently on both sides | L moved A→B, R `page_moved/renamed` A→C | R6: local file moved to C; conflict info row "renamed to C in Nessie". |
| C5 | Folder deleted on one side, a child edited on the other | (a) L deleted folder, R modified child → restore folder + that child locally; archive propagates only for untouched children and only through the brake. (b) L modified child, R `page_archived` folder → recreate folder page and the child as new pages (R4); siblings stay archived. | |
| C6 | Create–create with the same name | no base; local created, remote `page_created` mapping to the same path | identical hash → adopt (link entry to the page, no upload); different → R2 (remote keeps the name, local becomes a conflicted copy uploaded as a new page). |
| C7 | Type change (file ↔ folder at one path) | kind differs between local and remote at the same mapped path | never overwrite: the local item is renamed with ` (2)`, the remote kind takes the path; conflict info row. A local folder replacing a synced file is a delete of the file (through the brake) plus creates. |
| C8 | Offline edits, remote edits meanwhile | pending_upload entries + journal gap | replay journal first, then plan each pending entry → C1/C2/C4 as applicable. Base is the last synced version, never "now". |
| C9 | Clock skew | — | mtime is only a change *hint*; decisions use content hashes and `(versionId, revision)`; the server's `observedAt` freshness check (±60 s) protects the signed envelope. A skewed client still syncs. |
| C10 | Rapid successive saves (autosave collapse, `openVersionId`) | many `version_created` rows for one page in seconds | downloads coalesce to the newest head per pass; our writes are sealed versions (`versionIntent` absent) so they never collapse into the person's open editor version; the editor's next save gets a `KnowledgePageRevisionConflictError` and reloads — existing behaviour. |
| C11 | Agent edits arriving mid-sync | journal row between plan and act | every action re-checks `baseRevision`; a 409 drops the action back to planning with the new head (→ C1). |
| C12 | Document live-edited in Nessie (live streaming, spreadsheet page lock) | streaming saves are ordinary versions; spreadsheets hold `lockSpreadsheetPage` | documents: C10/C11 rules. Spreadsheets: one-way mirror, a new snapshot re-downloads the `.xlsx` (open-file retry if Excel holds it). |
| C13 | Read-only / permission-restricted page edited locally | `remote.readOnly` | R1 quarantine. |
| C14 | Access revoked (space no longer readable, tier raised to restricted, share removed) | `access_changed`/snapshot omits the space | mirror files move to `trash/` (disk copy must go); a locally modified, unsynced file is moved there too and flagged "your edit could not be uploaded: access removed". |
| C15 | Very large file | size > `NESSIE_MAX_UPLOAD_BYTES` (5 GiB) or quota | `error` entry "too large / storage full", retried hourly; never deleted. |
| C16 | Zero-byte file | — | valid: hash of empty content; uploaded/downloaded like any file. |
| C17 | Symlink / junction / hard link | `lstat` | links ignored and listed once; a root that is a link is refused at configuration; hard links are ordinary files (no special handling, documented). |
| C18 | File open/locked on Windows | `EBUSY`/`EPERM` on open or rename | `waiting` with backoff (1 s → 5 min); surfaced after 5 min as "waiting for <file> to close". Downloads keep their `.part` and retry the rename. |
| C19 | Disk full | `ENOSPC` | sync pauses downloads, state `error: disk_full`, retry each minute, console + alert once. |
| C20 | Path too long / illegal name | mapping rules | mapping truncates with `~<id>` suffix; Windows I/O uses `\\?\` long paths; an unmappable name never blocks the rest. |
| C21 | Whole sync folder deleted or moved by the user | root or `.nessie-sync` marker missing | `root_missing`: no deletes propagate; console says "Choose the folder again"; choosing an empty folder re-downloads everything, choosing the moved folder (marker intact, same `syncId`) resumes. |
| C22 | Pointing sync at a non-empty folder | marker absent, files present | console asks "This folder already has N files; they will be added to Nessie" before enabling; existing files become local creates (C6 where names collide). |
| C23 | Mass delete | > max(10, 20 %) archives in one pass, or a whole space/team folder gone | brake: `held_delete`; confirm or restore from console / Nessie; alert once. |
| C24 | Two computers both offline-edit the same file | C1 on whichever reconnects second | second computer gets the conflicted copy; first wins (first-committed, by the CAS). |
| C25 | Page moved across spaces in Nessie (transfer) | `page_moved` with new `spaceId` | local move between space folders; a pending local edit on it is re-based (title/space change does not conflict with content). |
| C26 | Space renamed | `space_updated` | local directory rename; if a local edit was pending under the old path it is re-pathed, not re-uploaded. |
| C27 | Local edit to a `.md` document that is *exact* today but whose new Markdown yields constructs the editor cannot hold | n/a | Markdown→HTML is total (markdown-it); unknown syntax becomes text. Nothing refused. |

Decision: **optimistic concurrency with base revision on every upload/move/archive; the server merges nothing** — merge is a client decision made with the base it holds and then submitted conditionally, so the server's atomic CAS stays the single arbiter and a merge can never overwrite a newer head it did not see.

---

## 4. API surface

### 4.1 Authority and tenancy for daemon routes

All daemon sync routes are `{ config: { public: true } }` like the seven existing ones, verified by `verifyExecutorDaemonSignature(machinePublicKey, 'sync', payload, signature)` under the executor connection lock, with `connectionEpoch` fencing and `observedAt` freshness — a new signature domain `nessie.executor.daemon.sync.v1` (one domain for every JSON sync body; the body's `operation` field is inside the signed payload so a request cannot be replayed as a different operation). Byte routes (download `GET`, upload part `PUT`) carry the envelope in headers: `x-nessie-executor-sync: <canonical JSON of {executorId, connectionEpoch, observedAt, operation, …ids, digest?}>` and `x-nessie-executor-signature`; the server verifies before touching the body.

After signature admission the route loads `ExecutorFolderSync` (status `live`), prepares the captured `humanAuthority` live (`prepareActorHumanAuthority(deps.humanAuthority, captured)` → `actorContext`), builds the viewer (`loadSpaceViewer` with the executor's `pairingTeamId`) and runs the ordinary knowledge access predicates — the same functions the person's own browser calls. `denied` → row to `needs_reauthorization` + alert once + `409 EXECUTOR_FOLDER_SYNC_REAUTHORIZE`; `unavailable` → `503`, retryable. A `project`/`organization` executor is refused at handshake.

Rate limits: new per-IP buckets `executorSyncIp` (300/min) and `executorSyncBytesIp` (120/min) in the global hook's `POST_ROUTE_BUCKETS`, plus a per-executor bucket (`rate_limit_buckets` store) of 600 sync calls/min and 60 upload parts/min.

Audit: `emitAuditEvent` with `action` `executor.folder_sync.requested|confirmed|paused|resumed|disabled|reauthorized`, and every sync write uses the existing `kb.page.*` actions with `metadata: { via: 'folder_sync', executorId }`.

### 4.2 Data model (Prisma migration `20261103090000_executor_folder_sync`)

```prisma
model KnowledgeChangeJournal {        // knowledge_change_journal
  seq BigInt @id @default(autoincrement())
  organizationId String @db.Uuid; spaceId String @db.Uuid; pageId String? @db.Uuid
  kind String; versionId String? @db.Uuid; revision Int?; parentPageId String? @db.Uuid; title String?
  actorType String; actorId String; actorExecutorId String? @db.Uuid
  createdAt DateTime @default(now())
  @@index([spaceId, seq]); @@index([organizationId, createdAt])
}
model ExecutorFolderSync {            // executor_folder_syncs
  executorId String @id @db.Uuid; organizationId String @db.Uuid; teamId String @db.Uuid; ownerUserId String @db.Uuid
  status String   // requested | live | paused | disabled | needs_reauthorization | error
  humanAuthority Json?; rootLabel String?; includeSensitive Boolean @default(true)
  lastReport Json?; lastReportAt DateTime?; healthReason String?; healthDetail String?; healthRevision Int @default(0)
  confirmedAt DateTime?; confirmedByUserId String? @db.Uuid; createdAt/updatedAt
  executor Executor @relation(...onDelete: Cascade)
  @@index([organizationId, teamId, status])
}
model ExecutorFolderSyncConflict {    // executor_folder_sync_conflicts
  id String @id @default(uuid()); executorId String; organizationId String; clientConflictId String
  pageId String? @db.Uuid; relPath String; kind String; state String @default("open"); detail Json; createdAt; resolvedAt DateTime?
  @@unique([executorId, clientConflictId]); @@index([executorId, state, createdAt(sort: Desc)])
}
model ExecutorFolderSyncUpload {      // executor_folder_sync_uploads
  id String @id @default(uuid()); executorId String; organizationId String; intent Json; byteLength BigInt; digest String
  partSize Int; partsReceived Int[] ; storageUploadId String?; expiresAt DateTime; createdAt
  @@index([executorId, expiresAt])
}
```

`Executor` gains `folderSync ExecutorFolderSync?`, `folderSyncConflicts`, `folderSyncUploads`. The migration adds the tables, indexes and a `CHECK (kind IN (...))` on the journal; it is immutable once merged (build-and-release standard). Nothing backfills: the journal starts empty and the first snapshot is the baseline.

### 4.3 Daemon routes (`api/src/routes/executor-daemon-sync-routes.ts`, service in `packages/executor-manage/src/folder-sync-*.ts`)

| Route | Body / answer |
|---|---|
| `POST /api/executor-daemon/sync/handshake` | `{ requested: { rootLabel, includeSensitive } }` → `{ status, teamLabel, limits: { maxUploadBytes, partBytes, markdownMaxBytes }, retentionFloorSeq }`; a daemon with the switch on and no row creates it as `requested` (this is the only create path). |
| `POST /api/executor-daemon/sync/snapshot` | `{ cursor? }` → paged `{ spaces: SyncSpace[], pages: SyncPage[], nextCursor }` where `SyncPage = { id, spaceId, parentPageId, kind, title, revision, head: { versionId, contentHash, byteLength, mime, extension }, readOnly, fidelity, createdAt }`. `contentHash` is `sourceContentHash` for files, SHA-256 of the rendered Markdown for documents, SHA-256 of the xlsx rendition for spreadsheets (rendered and cached per `(versionId)` through a small `knowledge_sync_renditions` cache stored via `FileService` — or computed on demand under a 60 s memo per replica; T2 decides, default: on demand, no cache). |
| `POST /api/executor-daemon/sync/changes` | `{ cursors: { [spaceId]: seq }, wait?: boolean }` → `{ changes: JournalRow[], cursors, spacesChanged: boolean, cursorExpired: string[] }`; long-polls ≤ 25 s on LISTEN of a `knowledge_change:<orgId>` NOTIFY emitted by `recordKnowledgeChange` (inert to older builds). |
| `GET /api/executor-daemon/sync/pages/:pageId/versions/:versionId/bytes` | header envelope; `Range` honoured; `ETag` = `"<versionId>-<contentHash>"`; documents/spreadsheets are rendered by the same functions the snapshot hashed with. |
| `POST /api/executor-daemon/sync/pages` | `{ key, parentPageId, spaceId, kind: 'folder'|'document'|'file', title, document?: { markdown }, file?: { uploadId } }` → page; `key` is the creation receipt key (idempotent). |
| `POST /api/executor-daemon/sync/pages/:pageId/document` | `{ baseRevision, baseVersionId, markdown, changeComment }` → new version or `409 EXECUTOR_FOLDER_SYNC_CONFLICT { head }`. Markdown ≤ 5 MiB (same cap as import). |
| `POST /api/executor-daemon/sync/uploads` / `PUT /api/executor-daemon/sync/uploads/:id/parts/:n` / `POST /api/executor-daemon/sync/uploads/:id/complete` | begin `{ intent: { kind: 'new_page'|'new_version', pageId?|parent…, filename, mime }, byteLength, digest, partCount }`; parts raw bytes ≤ 8 MiB with `digest` in the envelope; complete verifies every part and the whole digest, then stores through `FileService.store` (streaming the assembled object) with `uploaderId = owner`, `scope = { projectId, teamId, spaceId }` and calls `provider.addFileVersion`/`createPage` inside `onStored` (same shape as `storeFileWithRollback`). A ≤ 8 MiB file uses `partCount: 1`. Sessions expire after 24 h; a sweep frees abandoned parts. Multipart is implemented as a new `FileService` capability `beginMultipartStore/appendPart/completeMultipartStore` (S3 multipart in production, part files under the storage root locally) so the chokepoint and accounting rules hold. |
| `POST /api/executor-daemon/sync/pages/:pageId/move` | `{ baseRevision, parentPageId, title }` → `provider.movePage` + `updatePage({title})` in one tx. |
| `POST /api/executor-daemon/sync/pages/:pageId/archive` | `{ baseRevision, brakeToken? }` → archive **without purge** (new `archivePage(..., { purgeFiles: false })` option) ; the weekly sweep purges 30 days later. |
| `POST /api/executor-daemon/sync/report` | `{ state, counts, lastReconcileAt, conflicts: ConflictReport[] (upserted by clientConflictId), resolved: string[], heldDeletes: { count, sample } }` → `{ instructions: { pause?: boolean, confirmHeldDeletes?: boolean, restoreHeldDeletes?: boolean } }`; also rides in the heartbeat as the small `folderSync` summary so Nessie's status is live even when the report is quiet. |

### 4.4 Person routes (`api/src/routes/executor-folder-sync.ts`, session-authenticated)

- `GET /api/executors/:executorId/folder-sync` → status, counts, last report, conflicts (open, paged), held deletes, `canManage` (owner only; an admin sees status, never the file list).
- `POST /api/executors/:executorId/folder-sync/confirm` `{ includeSensitive }` → requires the caller to be the pairing owner with the executor's team selected; captures `AuthorizedActionContext` into `humanAuthority`, `status: live`. (No password step-up: enabling sync of one's own documents on one's own private machine is a disclosure choice equivalent to downloading them; D-5.)
- `POST …/pause`, `…/resume`, `…/disable` (disable clears `humanAuthority`; the daemon stops on its next report and leaves files in place), `…/reauthorize` (re-captures authority, clears health), `…/held-deletes/confirm`, `…/held-deletes/restore`, `POST …/conflicts/:id/resolve`.
- `GET /api/executors/folder-sync` → the selected team's computers with sync on, for the Finder doorway (count + names + state; team-scoped, owner's own only).

Realtime: the existing executor status channel (`executor-status-realtime.ts`) publishes `executor.folder_sync` updates so the Sync tab refreshes without polling.

---

## 5. Executor and native UI

### 5.1 Engine modules (`executor/src/folder-sync/`, each ≤ 500 lines)

- `types.ts` (re-exports the shared schemas + `SyncEntry`), `path-mapping.ts`, `ignore.ts`, `index-store.ts` (owner-only index/journal/cursors), `local-fs.ts` (lstat walk, hashing with streaming SHA-256, atomic write, trash, long-path prefixing, read-only attribute, file ids), `watcher.ts`, `reconciler.ts` (pure), `merge.ts` (diff3), `transport.ts` (signed calls, upload sessions, download with Range, built on `executor/src/api-client.ts` additions), `engine.ts` (the loop: pull → plan → act → report; non-overlapping task like the command poll), `report.ts` (status/conflict projection), `console-state.ts` (what the console reads).
- Integration: `daemon-server.ts` starts `createFolderSyncEngine(stateDir, live)` beside the command poll when `config.enabled`; it stops with the daemon; `heartbeatExecutor` gains an optional `folderSync` summary (signed when present, like `localMcp`). `state-store.ts` gets no new field — sync config lives in `folder-sync/config.json` so toggling sync is **not** a descriptor revision (it is not an agent capability and must not need policy review).
- CLI: `nessie-executor sync --executor <id> [--root <path>] [on|off|pause|status|verify --json]`; `verify` prints the manifest comparison used by the runbook (§8.6). `describe --json` gains `folderSync: { enabled, root, state, counts }`; `configure --configuration-input-stdin` is unchanged (sync has its own `sync-input` JSON command `sync --input-stdin` so the apps never put the path on argv).
- Rule: the sync root may not be inside, equal to, or contain any configured workspace folder (`isInsideDirectory`), may not be a link, must be an existing directory the account can write; `~/Nessie` (the agent-reach default) and `~/Documents/Nessie` (the person's mirror) are deliberately different folders — the mirror is never added to `workspaceFolders`, because agents already reach documents through the knowledge tools under disclosure rules and a second path to the same bytes would bypass them. No migration of `default-workspace-folders.ts`.

### 5.2 Console (shared `executor/packages/executor-console`)

New **Sync** tab (fourth tab, after Commands; the TabBar is the existing ARIA tab strip): per selected team — folder path field with **Choose folder…** (native picker; default `~/Documents/Nessie`), **Sync documents** switch, status line (Up to date / Syncing 12 files / Paused / Waiting for Nessie / Folder missing / Disk full / Needs your attention), **Pause**, **Open folder**, **Deleted files…**, a **Conflicts** list (path, reason, [Keep mine] [Keep Nessie's] [Open]), **Held deletions** block ([Delete in Nessie too] [Restore files]), and the **Allow in Nessie** button while `requested`. Copy in all seven locales via `sync-words.js` (pattern of `chatgpt-words.js`). Autosave rules apply (no Save button); the switch waits behind saves in progress.

Native commands added: Windows `console_commands.rs` → `executor_sync_pick_folder` (Tauri dialog), `executor_sync_configure` (pipes JSON to `sync --input-stdin`), `executor_sync_status`, `executor_open_path` (ShellExecute on the root or trash dir), `executor_sync_resolve`; macOS `ExecutorConsoleBridge.swift` equivalents (`NSOpenPanel`, `NSWorkspace.open`). Both run the CLI as they run `configure`; no path or content travels in argv.

### 5.3 Admin (home + doorways, Rule zero)

- **Home:** Computers › computer › new **Sync** tab (`COMPUTER_TABS` + `ComputerSyncTab.tsx`): state pill, root label, counts, last report time, **Allow sync on this computer** (when `requested`), Pause/Resume/Turn off, **Reauthorize** (when `needs_reauthorization`), held-deletes confirm/restore, open conflicts list with links to the document (`useOpenDocument`). The tab count badge shows open conflicts.
- **Doorways:** (1) a banner on the computer's Overview when a request is pending; (2) `FinderStatusBar` gets a trailing chip "Synced to 1 computer" / "Sync requested on Ondrej's PC — Allow" linking to `computerPath(id)?tab=sync` (organisation scope only, the owner's own computers); (3) the `UserAlert` per conflict/health transition deep-links to the tab; (4) Computers list row shows a small sync glyph when live.
- Primitives: `TabBar`, `Pill`, `IdentityTile` for the owner, existing `Dialog`; strings in `computerPage.json` and `knowledgeFinder.json` for all seven locales (`pnpm lint:translations`).

---

## 6. Security and privacy

- **Confinement:** every local path is resolved from `root` + mapped relative path; `..`, absolute segments, NUL, and any segment that resolves through a symlink/junction are refused (`lstat` each component, `\\?\` prefix on Windows); writes go to `pending/` under the state dir and are renamed into the root only after the parent chain is verified link-free; the root itself is re-checked (`realpath === configured`) every pass, a changed identity stops sync (`root_missing`).
- **No secrets, no host paths upstream:** only `basename(root)` is reported; the machine key signs every call; conflicts carry relative paths (document titles) only.
- **Team boundary:** the executor's `pairingTeamId` is the selected team for every viewer; nothing from another team is ever listed (`isSpaceInViewerTeam` first), per the team-model standard.
- **Disclosure tiers:** restricted never mirrored; sensitive mirrored unless locked by the organisation (`ScopedSetting folderSync.includeSensitive`, organisation-level lock honoured); agent-private spaces excluded; version-level basis respected per version; revocation removes the disk copy within one poll (C14). The confirm dialog states plainly that documents will be stored unencrypted on this computer's disk under the OS account.
- **Consent/opt-in:** per team, per computer, machine switch + person confirmation (§2.1); an org owner can see that a computer syncs and turn it off (`disable` is allowed to owner/admin), never the files.
- **Daemon authz:** signature, epoch, freshness, `live` status, prepared human authority, access predicates — in that order, under the executor lock for the first three, outside it for the byte work (as the attachment route does).
- **Quota and accounting:** every upload is `FileService.store` → quota-gated, `StorageUsageEvent` on the owner (`uploaderId`), space-scoped; `QuotaExceededError` → C15; downloads call `recordStorageTransferUsage` with `source: 'executor.folder_sync'`.
- **Local hygiene:** state dir is owner-only (existing DACL/mode machinery); trash under it; no content in logs.

---

## 7. Work breakdown — tranches for parallel Opus agents

File ownership is exclusive; a tranche that needs a line in another tranche's file lists the request and the owner lands it. "Lands before" is the merge order; development is parallel against T0's contracts.

**T0 — Contracts (lands first; 1 agent, ~half day).** Owns: `executor/packages/protocol/src/executor-folder-sync.ts` (every wire schema in §4: `SyncSpaceSchema`, `SyncPageSchema`, `JournalRowSchema`, request/response schemas per route, `FolderSyncReportSchema`, `FolderSyncHeartbeatSummarySchema`, `ConflictReportSchema`, error code constants `EXECUTOR_FOLDER_SYNC_*`, limits `FOLDER_SYNC_PART_BYTES = 8 MiB`, `FOLDER_SYNC_STABLE_MS = 2000`, `FOLDER_SYNC_DELETE_BRAKE = { min: 10, fraction: 0.2 }`), `packages/schemas/src/index.ts` (export), `executor/src/folder-sync/types.ts` (`SyncEntry`, `ReconcileAction` union), `docs/standards/folder-sync.md` (skeleton: contract tables from this plan), this plan file. Acceptance: `pnpm --filter @nessie/schemas typecheck test` green; every other tranche imports from here only.

**T1 — Journal + schema (after T0).** Owns: `api/prisma/schema.prisma`, `api/prisma/migrations/20261103090000_executor_folder_sync/migration.sql`, `packages/knowledge/src/change-journal.ts` (`recordKnowledgeChange`, lock, NOTIFY, `readKnowledgeChanges`, `pruneKnowledgeChanges`), `packages/knowledge/src/index.ts`, and the writer call sites: `native-version-writer.ts`, `native-page-create.ts`, `native-provider.ts` (move/archive + `purgeFiles` option), `native-space-operations.ts`, `spreadsheet/snapshot.ts`, `transfer/move.ts`, `transfer/copy.ts`, `page-shares.ts` (`access_changed`), plus `packages/knowledge/package.json` (`test:folder-sync` script). Tests: `packages/knowledge/test/change-journal.test.ts` (Postgres: every writer writes exactly one row in its tx; rollback writes none; per-space seq order equals commit order under two concurrent writers held at a barrier; prune respects retention). Acceptance: migration applies on a pristine and an upgraded DB (`Upgrade Path` check), no writer path lacks a row.

**T2 — Server sync service + daemon routes (after T1; can start against T0).** Owns: `packages/executor-manage/src/folder-sync-authority.ts`, `folder-sync-record.ts`, `folder-sync-snapshot.ts`, `folder-sync-changes.ts`, `folder-sync-writes.ts`, `folder-sync-uploads.ts`, `folder-sync-report.ts`, `packages/executor-manage/src/index.ts`, `packages/executor-manage/package.json`; `api/src/routes/executor-daemon-sync-routes.ts`; one registration line in `api/src/routes/executors.ts`; `api/src/lib/rate-limit-buckets` entry (whichever file holds `POST_ROUTE_BUCKETS` — T2 owns that edit); `packages/runtime/src/files/multipart-store.ts` + the `FileService` type addition in `file-service-contract.ts` and `files/index.ts`; heartbeat `folderSync` field in `packages/schemas` is T0's, its handling in `executor-daemon.ts` (`reportExecutorHeartbeat`) is T2's; the weekly purge sweep job in `worker/src/jobs/folder-sync-sweeps.ts` + its registration. Tests: `packages/executor-manage/test/folder-sync-*.test.ts` (Postgres): signature/epoch/freshness refusals, private-only, not-confirmed, reauthorize transition exactly-once alert, snapshot equals `listPages` under the owner's viewer (restricted/agent spaces absent), changes long-poll wakes on NOTIFY, conditional document write 409 returns head, upload session part/digest verification and quota refusal, archive-without-purge, multipart against the filesystem backend. Acceptance: `turbo run test:folder-sync --filter=@nessie/executor-manage --filter=@nessie/api` green with `DATABASE_URL`.

**T3 — Projections (after T0, parallel with T1/T2).** Owns: `packages/knowledge/src/sync-projection/html-markdown.ts` (turndown + GFM tables, wikilink/embed detection), `sync-projection/fidelity.ts` (`documentFidelity(html)`), `sync-projection/renditions.ts` (document markdown + hash, spreadsheet xlsx + hash, file passthrough), `packages/knowledge/package.json` dependency on `turndown` (and `@joplin/turndown-plugin-gfm` or equivalent already-licensed), `worker/src/run/pa-tools/knowledge-compose.ts` switched to import the shared converter, `worker/package.json` (drop direct turndown dep). Tests: `packages/knowledge/test/sync-projection.test.ts` (exact round trip for headings/lists/links/tables/code; lossy detection for wikilink/widget/note-highlight HTML; byte-stable hashes; spreadsheet rendition hash stable for identical heads). Note: `markdownToHtml` output must be normalised the same way TipTap serialises (the fidelity normaliser is the contract, documented).

**T4 — Engine core, pure (after T0).** Owns: `executor/src/folder-sync/path-mapping.ts`, `ignore.ts`, `reconciler.ts`, `merge.ts`, `plan-brake.ts`, `index-store.ts` (format + in-memory ops; file I/O through an injected port). Tests: `executor/test/folder-sync-path-mapping.test.ts` (reserved names, NFC/NFD, case collisions, long paths, suffix stability), `folder-sync-reconciler.test.ts` (every row of the §3 matrix as a named case), `folder-sync-merge.test.ts` (clean merges, overlapping hunks refused, CRLF/LF preserved, BOM kept), `folder-sync-brake.test.ts`. Acceptance: matrix coverage 100 %, no I/O imports in these modules (lint rule via a test that greps imports).

**T5 — Engine I/O + daemon integration (after T4; wire against T0, integrates with T2 at the end).** Owns: `executor/src/folder-sync/local-fs.ts`, `watcher.ts`, `transport.ts`, `engine.ts`, `report.ts`, `console-state.ts`, `config.ts`; `executor/src/api-client.ts` (sync calls), `executor/src/daemon.ts` (`heartbeatExecutor` summary param), `executor/src/daemon-server.ts`, `executor/src/describe.ts`, `executor/src/cli.ts` + `cli-arguments.ts` (`sync` command, `--input-stdin`), `executor/package.json` (scripts: `test:folder-sync` → `node --test --import tsx test/folder-sync-*.test.ts`), `executor/src/index.ts`. Tests: `executor/test/folder-sync-local-fs.test.ts` (real temp dir: atomic replace, trash, link refusal, long paths on Windows, locked-file retry via a held handle), `folder-sync-engine.test.ts` (engine against an in-process fake transport implementing T0 schemas: initial sync, watcher-less reconcile, offline queue, echo suppression, crash replay from journal), `folder-sync-cli.test.ts`. Acceptance: `test:folder-sync` green on Windows and macOS runners locally; daemon starts/stops the engine with the lease.

**T6 — Native consoles (after T5's `console-state.ts` shape, which T0 fixes as `FolderSyncConsoleStateSchema`).** Owns: `executor/packages/executor-console/index.html`, `style.css`, `sync.js`, `sync-words.js`, `main.js` (tab registration only), `executor/tray-windows/src-tauri/src/console_commands.rs`, `main.rs` (command registration), `Cargo.toml` (dialog plugin if absent), `executor/tray-windows/test/renderer-harness.mjs`, `executor/menubar-macos/Sources/App/ExecutorConsoleBridge.swift`, `Sources/Core/ExecutorCLIInvocation.swift`, `executor/menubar-macos/Tests/*Sync*`. Acceptance: harness checks the Sync tab in seven locales at 390/1280 px (switch, picker refusal copy, conflicts list, held deletions, Allow-in-Nessie state); SwiftLint strict passes; `docs/executor-local-controls.md` section written by T9 from T6's notes.

**T7 — Admin home + doorways (after T2's person routes; UI can start on T0 types with MSW fixtures).** Owns: `api/src/routes/executor-folder-sync.ts` + registration line in `api/src/register-api-routes.ts`, `api/src/contracts/executor-folder-sync.ts`; `admin/src/facades/executors/folder-sync.ts`, `keys.ts` (new keys), `admin/src/components/features/executors/home/ComputerSyncTab.tsx`, `ComputerPage.tsx` (tab), `computer-page-model.ts`/`computer-page-data.ts`/`useComputerPageData.ts` (sync fields), `ComputerOverviewTab.tsx` (pending banner), `ComputersTable.tsx` (glyph), `admin/src/components/features/knowledge/finder/FinderStatusBar.tsx` + `finder-text.ts` (chip), `admin/src/i18n/locales/*/computerPage.json` and `knowledgeFinder.json` (7 locales), `admin/e2e/folder-sync/run.mjs`, `admin/package.json` (`test:e2e:folder-sync`), `packages/executor-manage/src/executor-status-realtime.ts` (publish). Tests: API Postgres tests for owner-only confirm/disable, admin status visibility; headless Playwright journey at 1280/390 px (request → allow → live → conflict row → resolve → disable). Acceptance: `pnpm lint:translations`, `pnpm lint:navigation-surfaces`, screenshots in `.artifacts/folder-sync`.

**T8 — Simulator and conflict matrix (after T4; test files only).** Owns: `executor/test/folder-sync-simulator.test.ts`, `executor/test/support/folder-sync-sim/*.ts` (a deterministic in-memory server implementing the journal/CAS semantics + N replica engines over a virtual FS; seeded PRNG drives random interleavings of edit/rename/move/delete/create/offline/crash/agent-edit across 2–3 replicas; invariants after quiescence: all replicas' trees equal the server tree; every byte ever written by any actor exists somewhere — server head, server history, a conflicted copy, or a trash — "zero data loss" oracle; no entry stuck non-`synced` without a conflict/error row), `executor/test/folder-sync-matrix.test.ts` (each §3 case through the full engine against the fake transport, asserting the user-visible outcome: files on disk, pages on server, conflict row text key). Acceptance: 2,000 random runs under 60 s; failing seeds are printed for replay.

**T9 — Docs, gates, runbook (last; docs only).** Owns: `docs/standards/folder-sync.md` (full), `AGENTS.md` (one signpost line under Architecture), `docs/executor-local-controls.md` (Sync tab), `docs/executor-protocol/overview.md` (table of contents link + one paragraph: sync lane, signature domain), new `docs/executor-protocol/folder-sync.md` (wire), `docs/running-the-apps/executor-cli.md` (`sync` command), `docs/testing/focused-gates.md` (`test:folder-sync`, `test:e2e:folder-sync`), `docs/testing/folder-sync-verification.md` (the runbook in §8.6 with the evidence captured), `docs/standards/file-storage.md` (multipart + sync uploads paragraph), `docs/standards/disclosure-boundaries.md` (disk-mirror paragraph), `turbo.json` (`test:folder-sync` task with `DATABASE_URL`, `TZ`).

Landing order: T0 → T1 → {T2, T3, T4 in parallel} → T5 (needs T4; integrates T2) → {T6, T7, T8 in parallel} → T9. Each tranche is its own worktree/branch/PR; T0's PR must merge before the others open theirs so they rebase on the real contract.

---

## 8. Test and verification plan

1. **Unit:** T3 projections; T4 mapping/reconciler/merge/brake (matrix-named cases); T5 local-fs on a real temp dir; T2 service units with Prisma fakes where the standard allows.
2. **Property/fuzz:** T8 simulator (random interleavings, crash injection between journal fsync and action, watcher event loss, clock skew ±1 day on one replica, offline windows) with the convergence and zero-loss oracles.
3. **Conflict matrix:** T8 `folder-sync-matrix.test.ts`, one test per C1…C27 and R1…R7, each asserting on-disk and on-server outcome and the conflict row's reason code.
4. **Executor integration:** T5 engine tests with the fake transport and a real temp directory; Windows-specific cases (locked file, long path, reserved name, read-only attribute) run only on `win32`, else `test.skip` with the reason.
5. **API (Postgres, `DATABASE_URL` exported, Turbo):** T1 journal, T2 routes/service, T7 person routes. Shared-database rules: every test seeds its own organisation/executor and cleans by seed; no global counts.
6. **Admin:** T7 headless Playwright `test:e2e:folder-sync` (never in CI), screenshots.
7. **Console:** T6 renderer harness (Playwright, local) in seven locales.
8. **Focused gate:** `turbo run test:folder-sync --filter=@nessie/knowledge --filter=@nessie/executor-manage --filter=@nessie/api --filter=@nessie/executor --concurrency=2` with `DATABASE_URL` and `TZ=UTC`.

### 8.6 Real-environment runbook (this Windows machine)

Preconditions and facts to confirm, not assume: (a) the UnlikeOtherAI team's documents live on the hosted deployment (`https://api.nessie.works`, admin at `https://<org>.nessie.works/<team>`); the server tranches (T1–T3, T7 routes) must be merged and promoted by Deploy before step 3 — until then run the same steps against the local stack (`pnpm dev`, local Postgres per `docs/standards/local-state.md`) with a seeded team of the same name to rehearse; (b) the person must be signed in to Nessie in their browser as a member of that team (we cannot sign in for them); (c) finding the team: in the admin team directory of the UnlikeOtherAI organisation, or on a database you may read: `Team` rows (`teams.name`) under the organisation whose `externalOrgId` is the UOA org — the executor's `pairingTeamId` must equal that team's id after pairing.

Steps (user actions marked **[user]**):

1. Build the executor from source on this machine per the orchestrator's Windows-from-source recipe (`pnpm install --frozen-lockfile`, `pnpm --filter @nessie/executor build`; CLI entry `executor/dist/index.js`; state under `~/.local/state/nessie-executor/<executor-id>`). Run as the signed-in user — no UAC is needed for a user-session connection (the service-account MSI path needs an admin prompt and is not required here).
2. Pair: `node executor/dist/index.js login --api https://api.nessie.works` (or the tray's **Add team**). **[user]** enters the eight-digit code in Admin › Computers › Pair a computer for the UnlikeOtherAI team and chooses **private** scope. Confirm `teams --json` lists it and the admin shows Online.
3. Enable: `node executor/dist/index.js sync --executor <id> --root "$env:USERPROFILE\Documents\Nessie" on` (or the tray's Sync tab). **[user]** opens Computers › this computer › Sync and presses **Allow sync on this computer** (confirm dialog states the disk-copy disclosure).
4. Wait for `sync status` to report `up_to_date` (initial snapshot; expect minutes for large spaces). Capture `sync status --json`.
5. Prove presence and bytes: `node executor/dist/index.js sync verify --executor <id> --json > verify.json`. `verify` (T5) pulls the server snapshot *as the owner* (same authority as the sync), hashes every file under the root, and reports `{ expected, present, missing: [], mismatched: [], extra: [], skipped: [{ path, reason }] }`; the gate is `missing = []`, `mismatched = []`, and every `skipped` reason is one of the documented exclusions (restricted, agent-private, unsatisfiable basis). Independently spot-check three documents by opening them in the Finder and comparing to the file (a rich-text document compares after `htmlToMarkdown`; a file compares bytes with `Get-FileHash`).
6. Two-way: edit a `.md` document locally (append a line) → within ~10 s the Finder shows a new version authored by the owner with comment "Synced from <computer>"; edit another document in the Nessie editor → the file updates; create a folder and a file locally → they appear in Nessie; delete one file locally → page archived in Nessie, file in **Deleted files**.
7. Simultaneous edit: open the same document in the Nessie editor and in a local editor; save in Nessie, then save the local file within the quiet window with an overlapping change → expect a conflicted copy file beside the original, a sibling page "… (conflicted copy – <computer> – <date>)" in the Finder, a conflict row in the Sync tab and the console, and one alert; resolve from the console and confirm the row closes. Repeat with a non-overlapping change → expect a clean merge (one version, no conflict).
8. Evidence: `verify.json`, screenshots of the Sync tab and console, the executor log excerpt, recorded in `docs/testing/folder-sync-verification.md` (T9).

---

## 9. Risks, open questions, recommended defaults

- **D-1 Scope of mirrored spaces.** Default: all readable project/organisation spaces + personal space; agent homes, restricted tier and shares excluded. Alternative: per-space selection at confirm time (the API already takes `includeSensitive`; a `selectedSpaceIds` list is a small addition). Recommend default now, selection as follow-up.
- **D-2 Spreadsheets two-way.** Default: read-only mirror in v1 (edits quarantined, not lost). Two-way requires an "import xlsx as new head" door on `SpreadsheetHead` with live-session arbitration; follow-up.
- **D-3 Delete semantics.** Default: sync-originated archive keeps bytes 30 days (new `purgeFiles:false` + weekly sweep), local trash 30 days, mass-delete brake. Alternative: match the UI's immediate purge (simpler, loses the server-side copy of file bytes at once). Recommend the retention.
- **D-4 Document body on disk is Markdown, not HTML.** Default: `.md` with the fidelity check (lossy → read-only). Alternative: `.html` for lossy pages. Recommend `.md`; HTML files would be edited by nobody.
- **D-5 Confirmation step-up.** Default: no password re-proof to allow sync (it is the person's own documents on their own private machine); organisation owners may disable. Alternative: reuse the access-change continuation with fresh verification.
- **D-6 Root default and `~/Nessie`.** Default: mirror root `~/Documents/Nessie/<Team>`; the executor's `~/Nessie` agent folder is untouched and the two may not nest. Alternative: make the mirror an agent folder — rejected (bypasses disclosure).
- **Risk: TipTap HTML ↔ Markdown normaliser drift** makes many pages "lossy". Mitigation: T3's fidelity test corpus is seeded from real pages (export a sample from the UnlikeOtherAI team during the rehearsal) and the normaliser is tuned until ordinary prose, lists, tables and links are exact.
- **Risk: journal lock contention** on hot spaces. The lock is held only for the INSERT at the end of a transaction that already holds the page row lock; measured cost is one short critical section per write. If a space is hammered (agent batch imports), writes serialise briefly — acceptable.
- **Risk: Node `fs.watch` recursive gaps.** Covered by the 10-minute reconcile and the 5 s change pull; a quiet watcher never loses data, only latency.
- **Risk: Windows long paths and `fs.rename` over open files.** Covered by `\\?\` and the retry state; verified on this machine in step 6.

---

## 10. Documentation to write/update

`docs/standards/folder-sync.md` (new, authoritative: principals, mapping, journal, reconciler tables, conflict matrix, verification), `AGENTS.md` signpost ("**Folder sync** mirrors a private computer's owner's documents… read `docs/standards/folder-sync.md`"), `docs/executor-protocol/overview.md` + new `docs/executor-protocol/folder-sync.md`, `docs/executor-local-controls.md` (Sync tab), `docs/running-the-apps/executor-cli.md` (`sync` command, default folder), `docs/standards/file-storage.md` (multipart store + sync uploads/downloads accounting), `docs/standards/disclosure-boundaries.md` (disk mirror paragraph), `docs/standards/knowledge`-adjacent note in `docs/knowledge-base-requirements.md` (journal), `docs/testing/focused-gates.md`, `docs/testing/folder-sync-verification.md`, translations in all seven admin locales (`computerPage`, `knowledgeFinder`) and the console's `sync-words.js`.

---

### Critical Files for Implementation

- `C:\Users\ondre\Projects\Nessie\packages\knowledge\src\native-version-writer.ts` — every canonical write (and the journal row) goes through here; revision CAS and `expectedLatestVersionId` are the server-side arbitration.
- `C:\Users\ondre\Projects\Nessie\packages\executor-manage\src\executor-daemon.ts` — signature/lock/epoch admission every new sync route must reuse (`verifyExecutorDaemonSignature`, `lockExecutorConnection`, `reportExecutorHeartbeat`).
- `C:\Users\ondre\Projects\Nessie\packages\executor-manage\src\executor-command-authority.ts` — the pattern for acting for a person from a machine (`prepareActorHumanAuthority` on captured `humanAuthority`).
- `C:\Users\ondre\Projects\Nessie\executor\src\daemon-server.ts` — where the sync engine joins the daemon's lifecycle (non-overlapping tasks, reconnect, shutdown).
- `C:\Users\ondre\Projects\Nessie\packages\knowledge\src\access.ts` — `canReadSpace`/`canWriteSpace`/`readableKnowledgeSpaceWhere` decide what is mirrored and what a local edit may write.
- `C:\Users\ondre\Projects\Nessie\api\prisma\schema.prisma` (lines 7493–7560 `Executor`, 8625–8948 knowledge models) — the migration's anchor.
