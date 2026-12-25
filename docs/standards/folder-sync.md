# Folder sync

**Scope:** Mirrors pairing owner's readable Documents in one paired team to a folder on their `private` Nessie Computer (`executor/src/folder-sync/`, `packages/executor-manage/src/folder-sync-*.ts`, `packages/knowledge/src/{change-journal.ts,sync-projection/}`, `api/src/routes/executor-{daemon-sync-routes,folder-sync}.ts`, `worker/src/control/folder-sync-sweeps.ts`).
**Gate:** `test:folder-sync` (`@nessie/{executor,knowledge,executor-manage,runtime,api}`), `test:e2e:folder-sync` (`@nessie/admin`). Docs: [protocol](../executor-protocol/folder-sync.md), [CLI](../running-the-apps/executor-cli.md#folder-sync), [controls](../executor-local-controls.md), [verify](../testing/folder-sync-verification.md).

## Where the code lives

| Area | Path / symbols |
|---|---|
| Wire contracts | `executor/packages/protocol/src/executor-folder-sync.ts`, `-projections.ts` (`SyncSpace`,`SyncPage`,`JournalRow`), `-conflicts.ts` (`ConflictReport`), `-daemon.ts`, `-person.ts` |
| Journal & MD | `packages/knowledge/src/change-journal.ts`, `sync-projection/` (`document-model.ts`) |
| Server / routes | `packages/executor-manage/src/folder-sync-{person,sweeps,...}.ts`, `api/src/routes/executor-{daemon-sync-routes,folder-sync}.ts`, `executor-status-realtime.ts` (`publishFolderSyncStatus`) |
| Bytes / sweeps | `packages/runtime/src/files/multipart-store.ts` (`FileService`), `worker/src/control/folder-sync-sweeps.ts` |
| Admin / bell | `admin/.../executors/home/{ComputerSyncTab.tsx,computer-sync-state.ts}`, `facades/executors/folder-sync.ts`, `knowledge/finder/FolderSyncChip.tsx`, `packages/db/src/user-alerts.ts` |
| Engine / console | `executor/src/folder-sync/{types,reconciler,reconcile-*,engine*,engine-folder,local-fs,transport}.ts` (`SyncEntry`,`ReconcileAction`); `executor-console/documents{,-words}.js`; `console_commands.rs`; `ExecutorConsoleBridge.swift` |

## Invariants

1. `private` executor only; acts solely for pairing owner w/ live authority in paired team.
2. Server arbitrates: every write CAS on `revision` under `lockNativePage`. Client merges; server never merges.
3. No bytes lost: losing edit→conflicted copy (file+page); read-only edit→quarantined sibling; delete→30 d archive+trash.
4. Decisions use content hashes and `(versionId,revision)`, never clocks.
5. No host path leaves machine (only `basename(root)` + team-relative paths).
6. Mirror = owner's Finder minus omitted spaces; never list titles Finder hides.
7. 2xx ≠ `synced`: `synced` needs typed outcome + matching re-hash; `up_to_date` needs settled counts.
8. Every Nessie effect receipted (lost reply replays, no double-write or duplicate conflict).

## Principals and consent

- Shared computer→`EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY` (console `not_private`).
- Two-act enable: (1) pick folder (default `~/Documents/Nessie`) + toggle Documents switch → handshake creates `requested` (`folderSync.requested=true` on heartbeat); (2) owner clicks Allow (**Allow in Nessie**, no step-up) capturing live `AuthorizedActionContext` into `humanAuthority`→`live`.
- Only handshake creates row; `disabled` or re-pair (owner/team mismatch) resets to `requested` w/o old authority. Pre-confirm routes→`EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED`.
- Every call runs `prepareActorHumanAuthority`: must match row owner, pairing owner, org, row team, and live `pairingTeamId` (local/UOA). `denied`/mismatch→`needs_reauthorization` (`EXECUTOR_FOLDER_SYNC_REAUTHORIZE`, 1 alert); `unavailable`→`EXECUTOR_FOLDER_SYNC_UNAVAILABLE` (retry).
- Owner alone sees file names (conflicts/held deletes) + manages; org owner/admin sees status + disables (`canManage`/`canDisable`). Non-team→`NOT_FOUND`.
- Status `ExecutorFolderSync.status`: `requested`→`live`⇄`paused`; any→`disabled` (drops authority, keeps files) or `needs_reauthorization` (cleared by reauthorize). `paused` blocks reads+writes (`EXECUTOR_FOLDER_SYNC_PAUSED`; handshake/report live). Long-poll rechecks on 5 s fallback. Person transitions conditional UPDATE (`EXECUTOR_FOLDER_SYNC_STATE_INVALID` on stale).

## What is mirrored

Spaces: `readableKnowledgeSpaceWhere` ∩ `isSpaceInViewerTeam` ∩ `canReadSpace` (team before grants).

| Item | Mirrored | Wire / rule |
|---|---|---|
| Project / org spaces | Yes | `SyncSpace` |
| Owner personal space | Yes (`<Team>/My Documents/`) | `SyncSpace.personal=true` |
| Agent homes / private spaces | No | `excludedSpaces`, `agent_private_space` (ids+reason only) |
| `sensitive` / `restricted` tiers | Yes (all-or-nothing) | `sensitivity='sensitive'` |
| Archived/deleted/agent-private pages | No | Absent |
| Undisclosable versions | Published body only (read-only) | `readOnlyReason: published`; else absent |
| Per-page share-only pages | No (v1) | Absent |
| No-byte pages (no version/unreadable/unrenderable sheet) | Metadata only | `head: null`, `notSyncedReason: no_content_yet` (never `gone`) |

- Retired (unused): `includeSensitive`, `folderSync.includeSensitive`, `include_sensitive` col (kept for deploy compat), `restricted_space`, `sensitive_excluded`.
- Spreadsheets mirror latest rendered version (~1 min worker idle sweep creates first version; [spreadsheets](spreadsheets.md#versions-compaction-and-the-sweeps)).

### Kind mapping

| Kind | Disk | S→L | L→S | `fidelity` | `readOnlyReason` |
|---|---|---|---|---|---|
| `folder` | dir | mkdir | `create_page` | `exact` | `no_write_access` if RO |
| `file` | stored bytes | stream+SHA-256 | upload session (`new_version`/`new_page`) | `exact` | `no_write_access` if RO |
| `document` | `<title>.md` | download MD | `write_document`/`create_page` | `exact`\|`lossy` | `document_formatting` if `lossy` |
| `spreadsheet` | `<title>.xlsx` | download xlsx | never (v1) | `oneway` | always `spreadsheet` |

- `SyncPage` invariants: folder has no head/`exact`; only sheet is `oneway`; `lossy` = doc w/ `document_formatting`; RO sets `readOnlyReason` (`document_formatting|spreadsheet|published|no_write_access`).
- `head.contentHash` = SHA-256 of downloaded bytes (`sourceContentHash` or `Attachment.storedSha256`; memoised xlsx; rendered MD). Non-sync files hash once outside write txns (`updateMany ... where storedSha256 is null`); inside write txns hash without saving. Server-altered upload (e.g. EXIF strip, MD normalize) saves sent bytes to 30 d local trash before replacing.
- **MD:** `documentRendition` emits canonical CommonMark+GFM (ATX, `-`, `**`, `*`, `~~`, fenced code, pipe tables, `[ ]`/`[x]` for `☐`/`☑`, LF, no BOM, trailing NL, 0 B empty). `markdownToDocumentHtml` is total (C27).
- **Fidelity:** `exact ⇔ normalizeHtml(markdownToHtml(htmlToMarkdown(H)))===normalizeHtml(H)` w/ no lossy elements (wikilinks, embeds, anchors, non-text; `round_trip_mismatch`: underline, merged/header-col cells, headerless tables). Post-`write_document`, rewrite disk w/ server rendering only if still equals uploaded bytes.
- macOS packages (`.pages`, `.numbers`, `.sketch`): plain folders, uncoordinated.

## Path mapping

`executor/src/folder-sync/path-mapping.ts`: `<root>/<Team>/<Space>/<tree…>`. Wire `FolderSyncRelPath`: team-relative, `/`, no empty/`.`/`..`, `FOLDER_SYNC_PATH_LIMITS` (≤900 B UTF-8, ≤200 B/seg).

1. Clean: NFC, drop ctrls, `<>:"/\|?*`→`_`, trim trailing `.`/space, prefix `_` on `CON|PRN|AUX|NUL|COM1-9|LPT1-9`, leading `.`→`_.`, empty→`_`.
2. Ext: `.md`/`.xlsx`/none/head ext (unless present).
3. Siblings: `nameKey` (NFC upper-fold) in `(createdAt,id)` order → plain, ` (2)`, ` (3)`.
4. Over-budget: truncate base + `~<6 hex pageId>` + suffix + ext (deepest seg first).
5. Spaces: `My Documents` first, rest by id.
6. Unmappable page/subtree skipped (C20; `sync verify` reports `missing`).
7. `titleForLocalName` strips `.md`/`.xlsx` only (keeps ` (N)`, `~`, `_.`).
8. Team folder: cleaned label (+ short executor tag on collision), fixed at handshake.
9. Names matching ignore rules escaped w/ leading `_` or trailing `_` (`x.tmp_`).
10. `spaceDirs` in `index.json` tracks last dir per space.

Ignored (`ignore.ts`): `.DS_Store`, `Thumbs.db`, `desktop.ini`, `~$*`, `*.tmp`, `*.temp`, `*.part`, `*.crdownload`, `*.swp`, `*.swo`, `#*#`, leading `.` (`.nessie-sync*`, `.~lock.*#`, `.#*`, `.*.sw?`), R1 `(your edit – not synced – …)`. Symlinks/junctions/reparse points skipped once (`link_not_synced`, C17); hard links normal.

## The change journal

`KnowledgeChangeJournal` (`knowledge_change_journal`), via `recordKnowledgeChange`/`recordKnowledgeChanges`.

- Space `seq` = commit order via `pg_advisory_xact_lock(hashtext(spaceId),hashtext('knowledge_change_journal'))` taken last before insert (multi-space locked in id order).
- Per-space cursors (`FolderSyncCursors`), never global. `spaceId` = post-change space (`page_moved` in dest). `page_archived`/`page_restored` name subtree root (`restoreArchivedPage`, `restoreDeepWaterReportPage`). `page_renamed` covers row-only edits; no-op autosave silent; sheet live-ops bump rev w/o row. `space_updated`/`space_archived`/`access_changed` set `spacesChanged`→snapshot.
- Wire actor withheld except `actorExecutorId`. Commit emits `pg_notify` `nessie_knowledge_change` `{organizationId,spaceId,seq}`.
- 31 d retention (`+FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS`); floor `knowledge_change_journal_floor`; lower cursor→`cursorExpired`→snapshot.
- Snapshot reads `readKnowledgeChangeCursors` before listing; paging cursor embeds cursors + space-set digest (drift, below floor, or >6 h→`EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED`). Changes put readable pages in `pages`, unreadable in `gonePageIds` (id+versionId only).
- **Unjournaled:** hard-delete rollbacks (`knowledge-archives.ts`, `knowledge-base-file-extract.ts`), agent ownership changes (`packages/team-admin`); fixed by every-6th snapshot.

## Lock order

`writeTransaction` (60 s); never lock after journal lock:
1. Claim receipt (`INSERT…ON CONFLICT DO NOTHING RETURNING` on `executor_folder_sync_operations`); upload complete locks session row first, leases immutable keys, verifies outside txn, clears changed ordinals before `UPLOAD_INVALID`.
2. Canonical writer locks: `lockNativePage` (content); `movePage` (page→`lockKnowledgeTreeMoves`); `archivePage`/`restoreArchivedPage` (subtree id-order→tree).
3. Lifecycle/ancestry/revision CAS (doc writes lock page pre-hash).
4. `FileService` (upload bytes stored pre-txn; refusals free w/ `onlyUnreferenced`).
5. `recordKnowledgeChange` (last).

## Operation receipts

- `operationKey` (`operationKeyFor`: op, page, base rev, content/target) required on `write_document`, `new_version` upload intent, `move`, `archive` (missing→`EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID`). Creates use `pageKey` (`KnowledgePageCreationReceipt`); uploads use `sessionKey` (includes `operationKey`/`pageKey`).
- Checked post-sig/epoch/auth, pre-CAS/session: unknown→claim+settle (refusal rolls back); same key+digest→replay incl. `outcome`; diff digest→409 `EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH`.
- Digest omits `signature`, `connectionEpoch`, `observedAt` (upload adds session `digest`+`byteLength`). Rename+move = 2 receipted steps (`{pending:renamed,revision}`). `upload_complete` answers from completed session or intent receipt. Kept 7 d.

## Write outcomes and conflicts on the wire

| `outcome` | Condition | Client |
|---|---|---|
| `written` | New version/rename/move stored | base←head; `synced` after re-hash |
| `already_current` | Bytes (or normalized doc) match head | base←head; `synced` after re-hash |
| `remote_only` | Bytes match observed rev digest; head moved (files check assembled digest) | download head; `preserved` |
| `created` | `create_page` / `new_page` upload | base←head |

409 `EXECUTOR_FOLDER_SYNC_CONFLICT` (`details.page` + `details.reason`): `base_unknown` (keep bytes, R2) · `head_changed` (incl. cycle; if version==base, apply placement + resend) · `lifecycle_changed` (replan) · `subtree_changed` (replan, brake unchanged).

- Archive requires `descendantCount` + `descendantHash` (`sha256:` sorted JSON `[pageId,revision]` excl. root & already-archived; checked under subtree+tree locks; never recomputed on replay).
- Hidden live child or RO move/archive→`EXECUTOR_FOLDER_SYNC_READ_ONLY` (R1). Archived/deleted target→`EXECUTOR_FOLDER_SYNC_NOT_FOUND` (C2). `archivePage`, `movePage`, `publishPage`, `restoreArchivedPage` all bump rev (re-publish same head = no-op). Sync archive stamps `archivedAt` + shared `archiveOperationId` (no purge); `restoreArchivedPage` matches it.

## Reconciler

Pure `reconcile()` maps `LocalChange` (`same|modified|deleted|created|moved`) + `RemoteChange` (`+access lost|read-only now`) → `ReconcileAction` w/ `ActionExpectation` (re-check local hash + server rev pre-run; drop dependents on drift). Same page/path serial; distinct: 3 downloads, 2 uploads.

- **Stability & I/O:** size+mtime+fileId match skips hash. Wait `FOLDER_SYNC_STABLE_MS` (2 s) & skip `heldByEditor` (`~$name`, `.~lock.name#`, `name.tmp`, `name.sb-*`, `-wal`/`-shm`/`-journal`). Win exclusive share; held→backoff 1 s→5 min, `file_in_use` at 5 min (C18). Stream-hash (torn→replan). Unreadable dir aborts scan (never empty/delete).
- **Downloads & A5:** re-check target post-journal flush pre-rename (concurrent save keeps both). Ack sets base←submitted gen, rescans (C30). Echo skip: matching `actorExecutorId`+page; own downloads recognized by path+size+hash.
- **Merge (R3):** exact docs + `text/*`/`md`/`markdown`/`txt` ≤5 MiB via diff3 from `bases/<pageId>` (same-anchor collision; EOL/BOM/final NL whole-file). Refuse NUL, bad UTF-8, mixed EOL, >5 MiB, >4,000 edits/side, missing base→R2. Base advances post-disk-write. Comments: `Synced from <computer>` / `Merged edits from <computer>`.
- **Open conflict (A4):** further canonical edits upload as new versions of copy page (C31).
- **Moves & nesting:** same fileId→local move. Cross-space local move moves back + `moved_to_other_space` (server `EXECUTOR_FOLDER_SYNC_READ_ONLY`, `details.reason: other_space`, not marked RO). Dirty file absent from snapshot→C2. Access loss never deletes in Nessie. Case-only dual rename adopts Nessie spelling. Nesting inversion parks child under `.nessie-sync-move-<tag>` (3 journaled legs); rename deps/cycles/space dirs reserved.
- **Stop & transient:** any stop code (`DISABLED` flips switch off) ends pass; idle long-poll stop wakes pass. 429/5xx/network backoff 1 s→5 min.
- **Install journal:** stage `pending/<pageId>.<versionId>.part`, verify hash, `lstat`+re-hash target, flush `{pageId,versionId,hash,relPath}` to `journal.ndjson`, rename (Win moves old aside), mark w/ post-rename disk hash (merge base = verified version bytes). Complete `.part` skips fetch; oversized restarts. Replay pending w/ original `operationKey`. Persist cursor w/ manifest in `index.json`. `keepMine` journaled w/ action id.
- **Mass-delete brake:** >`max(10,20%)` (`FOLDER_SYNC_DELETE_BRAKE`) or missing space/team folder holds all archives (`batchId` = sorted page ids; confirmed via console, `sync confirm-held`/`restore-held`, or report relay→`heldDeleteBatchId`). Held state forces full walk & blocks `up_to_date`. Missing root/marker→`root_missing` (C21).

## Conflict resolution

- **R1** RO wins (`<name> (your edit – not synced – <yyyy-mm-dd HHmm>).<ext>`, restore mirror; new file in RO space stays local).
- **R2** server wins (`<name> (conflicted copy – <computerLabel≤64B> – <yyyy-mm-dd HHmm>).<ext>` + sibling page; `openConflict.copyRelPath` fixed; journaled move/create/download/row).
- **R3** 3-way merge (pre-merge local→30 d trash) · **R4** edit beats delete · **R5** soft delete (30 d archive/trash) · **R6** server owns names; cross-space put back; create–create diff=R2 · **R7** tell once (`ExecutorFolderSyncConflict`, unique executor+`clientConflictId`, 1 alert, 1 console line). Local time stamps.

Closed `FOLDER_SYNC_CONFLICT_REASONS` (`FOLDER_SYNC_CONFLICT_REASON_KIND`; DB check matches; console `sync-reasons-words.js`):

| Kind | Reasons |
|---|---|
| `conflicted_copy` | `edited_on_both_sides`, `created_on_both_sides` |
| `quarantined` | `read_only_document_formatting`, `read_only_spreadsheet`, `read_only_published`, `read_only_no_write_access`, `access_removed_edit_kept` |
| `info` | `deleted_in_nessie_edit_kept`, `deleted_here_restored`, `folder_deleted_here_child_restored`, `folder_deleted_in_nessie_child_recreated`, `renamed_in_nessie`, `moved_to_other_space`, `type_changed`, `access_removed`, `link_not_synced` |
| `error` | `too_large`, `storage_full`, `file_in_use`, `name_not_supported` |

### The conflict matrix

`executor/test/folder-sync-matrix{,-local,-receipts,-rules}.test.ts` (C1–C9/C24; C10–C23; C25–C36/A1; R1–R7; `FOLDER_SYNC_CASE_REASONS`):

| # | Case | Resolution | Reason |
|---|---|---|---|
| C1 | Dual edit | R3 clean text, else R2 | `edited_on_both_sides` |
| C2 | Local edit / remote del | R4 new page; old archived | `deleted_in_nessie_edit_kept` |
| C3 | Remote edit / local del | R4 re-download | `deleted_here_restored` |
| C4 | Dual rename/move | R6 Nessie name | `renamed_in_nessie` |
| C5 | Folder del vs child edit | Restore folder+child; brake siblings | `folder_deleted_here_child_restored`, `folder_deleted_in_nessie_child_recreated` |
| C6 | Create–create same name | Same hash adopt; else R2 | `created_on_both_sides` |
| C7 | File↔folder type change | Local ` (2)`; remote takes path | `type_changed` |
| C8 | Dual offline edit | Replay journal→plan | `edited_on_both_sides`, `deleted_in_nessie_edit_kept`, `renamed_in_nessie` |
| C9 | Clock skew | Hash+`(versionId,revision)` | — |
| C10 | Rapid saves | Coalesce; sealed versions | — |
| C11 | Agent edit mid-sync | Re-check base; 409→C1 | `edited_on_both_sides` |
| C12 | Live doc / locked sheet | C10/C11; sheet retries | `file_in_use` |
| C13 | Edit RO page | R1 | `read_only_*` |
| C14 | Access revoked | Mirror+edit→trash | `access_removed`, `access_removed_edit_kept` |
| C15 | Too large / storage full | Error, retry 1 h | `too_large`, `storage_full` |
| C16 | 0-byte file | 1 empty part | — |
| C17 | Symlink/junction/hardlink | Ignore+list once; linked root refused | `link_not_synced` |
| C18 | Open/locked file | `waiting`, report 5 min | `file_in_use` |
| C19 | Disk full | Pause DL, `disk_full`, 1 alert | — |
| C20 | Path long/illegal | Truncate/skip subtree | `name_not_supported` |
| C21 | Root missing/moved | `root_missing`; no deletes | — |
| C22 | Non-empty root | `confirm_existing_files` | — |
| C23 | Mass delete | Hold for batch decision | — |
| C24 | 2 computers offline edit | C1 on 2nd reconnect | `edited_on_both_sides` |
| C25 | Cross-space remote move | Local move w/ pending edit | — |
| C26 | Space renamed | Dir rename; re-path pending | — |
| C27 | Unrepresentable MD | Total MD→HTML | — |
| C28 | Lost save reply | Replay `operationKey` | — |
| C29 | Expired upload retry | Answer from session/receipt | — |
| C30 | Edit during upload | Base=uploaded gen; stays `modified` | — |
| C31 | Post-resolution autosave | Plan afresh | — |
| C32 | Resolution race | Guard `occurredAt`+head+copy+canonical | `edited_on_both_sides` |
| C33 | 3 writers, 1 base | 1st wins; same `already_current`; diff C1 | — |
| C34 | Purge vs upload | `lockNativePage` vs `FOR UPDATE` | — |
| C35 | Del→restore→old edit | 409 `lifecycle_changed` | — |
| C36 | No-op old/head | `remote_only`/`already_current` | — |

### Honest status & guarded resolution

- `synced` = `written|created|already_current` + re-hash match. `preserved` = safe in Nessie as copy or `remote_only` (in `openConflicts`).
- `folderSyncCountsAreSettled`: `pendingUploads+pendingDownloads+waiting=0 && openConflicts=0 && errors=0 && heldDeletes=0` → `up_to_date`; else `syncing` / `needs_attention`.
- Engine precedence: `off`, `not_private`, `paused`, `needs_reauthorization`, `waiting_for_confirmation`, `offline`, `root_missing`, `disk_full`, `starting`, counts.
- Resolution: `keep_mine`/`keep_nessie` require matching `expectedOccurredAt` (else 409 `EXECUTOR_FOLDER_SYNC_STATE_INVALID`); stays `resolving` via `resolveConflicts[].expectedOccurredAt` until daemon checks `occurredAt`+`headVersionId`+`copy.contentHash`+canonical bytes (mismatch re-opens w/ new `occurredAt`). Touches local files only; `dismiss` ("Keep both") leaves both. Console queues in `requests/`.

## Health and alerts

- Health reasons: `needs_reauthorization`, `root_missing`, `disk_full`, `held_deletes`, `engine_error`. Conditional UPDATE bumps `healthRevision` + ≤1 `executor_folder_sync` `UserAlert` `folder-sync-health:<executor>:<revision>` (healthy silent). Only reauthorize clears `needs_reauthorization`.
- Conflicts alert once (`folder-sync-conflict:<row id>`); new `occurredAt` reopens silent. Heartbeat writes `FolderSyncHeartbeatSummary`→`heartbeatSummary` (existing row only).
- Bell (`user-alerts.ts`): owner only, private+unremoved+not-`disabled`+same-team; `conflict` shows while *any* open conflict exists. `ExecutorFolderSyncAlertSummary` (`{type:health,reason}`|`{type:conflict}`) omits names; links `/admin/computers/<executorId>?tab=sync`.

## Person routes and Nessie's surfaces

`api/src/routes/executor-folder-sync.ts` over `folder-sync-person.ts` (session-auth). Non-team→`NOT_FOUND`; non-owner→`OWNER_ONLY`; stale→`STATE_INVALID`.

| Route | Who | Effect |
|---|---|---|
| `GET /api/v1/executors/:executorId/folder-sync` | owner; org owner/admin | `FolderSyncStatusResponse` (names owner-only; `?conflictsCursor=`, 50/page) |
| `POST …/confirm` `{}` | owner (team selected) | `requested`→`live`, captures `AuthorizedActionContext` (ignores `includeSensitive`) |
| `POST …/{pause,resume}` | owner | `live`⇄`paused` |
| `POST …/disable` | owner; org owner/admin | →`disabled`; drops authority, clears health |
| `POST …/reauthorize` | owner (team selected) | re-capture; clears `needs_reauthorization` |
| `POST …/held-deletes/{confirm,restore}` `{batchId}` | owner | batch decision (`HELD_DELETES_CHANGED` if stale) |
| `POST …/conflicts/:conflictId/resolve` `{resolution,expectedOccurredAt}` | owner | `dismiss` closes; `keep_*`→`resolving` |
| `GET /api/v1/executors/folder-sync` | anyone | caller's syncing computers in selected team |

- Audits: `executor.folder_sync.{confirmed,paused,resumed,disabled,reauthorized}`. Realtime: `executor.folder_sync` (`FolderSyncRealtimeUpdate`: `executorId`,`status`,`openConflicts`; owner only). Doc writes emit knowledge-directory events (version/released-view invalidates body/history; metadata preserves).
- Sync tab (`ComputerSyncTab.tsx`, via `manageUrl`): hidden on shared / unrequested non-owner admin. Shows pill, counts (`counts.notSynced` = excluded+empty+links), unencrypted disclosure, Pause/Resume/Reauthorize, held deletes, `syncConflictGroups`, Turn off (`computerSyncState`).
- Doorways: Overview pending notice, `FinderStatusBar` `FolderSyncChip`, Computers `refresh` icon, bell.

## Local state

Owner-only `<stateDir>/folder-sync/`: `config.json` (excl. from descriptor) · `index.json` (atomic: entries, manifest, cursors, `spaceDirs`, `knownConflictIds`, bases, pending, last seq) · `journal.ndjson` · `bases/<pageId>` · `pending/<pageId>.<versionId>.part` · `trash/<yyyy-mm-dd>/<relPath>`+`trash/.entries/` · `status.json`/`conflicts.json` · `requests/`.

- Marker `<root>/.nessie-sync-<executorId>` (`{syncId,executorId,teamFolder,createdAt}`); missing/relocated→`root_missing`.
- `syncRootRefusal`: abs, writable existing dir (default `~/Documents/Nessie` auto-created), no link, disjoint from workspace/`~/Nessie`/state/`root_inside_other_sync`. Scans skip other markers. Never add to `workspaceFolders`.

## Watching and timing

Recursive `fs.watch` (Win/macOS) hints subtree; Linux periodic. Single pass: dirty re-runs immediately; idle waits on hint, 25 s long-poll (`pg_notify`/reconnect/5 s fallback re-reads status/auth/spaces), 2 s settle, or 10 min full (6th = snapshot). Backoff 1 s→5 min.

## Security and disclosure

- Confine paths (no `..`/abs/NUL/symlinks); Win `\\?\`; deletes→owner trash.
- Sig domain `nessie.executor.daemon.sync.v1`. Admission: sig→conn lock→epoch/freshness→private→rate→status→live auth→viewer.
- Paired team = selected team ([team-model](team-model.md#the-team-is-the-data-boundary)); unencrypted copy ([disclosure-boundaries](disclosure-boundaries.md#folder-sync-disk-mirror)); quota `systemComponent: executor.folder_sync` ([file-storage](file-storage.md#folder-sync-multipart-uploads)).
- Audits: `executor.folder_sync.requested`; writes `kb.page.{created,updated,moved,archived}` `{via:'folder_sync',executorId}`; archive once w/ `heldDeleteBatchId` or `heldDeleteDecidedOnComputer: true`.
- Limits/min: IP `executorSyncIp` 300, `executorSyncDownloadIp` 1,200, `executorSyncBytesIp` 120; executor 600 calls, 600 DL, 60 parts.

## Retention

`runFolderSyncSweeps` every 15 min (`withSweepLock('executor-folder-sync-retention')`), purge before prune:

| Item | Kept | By |
|---|---|---|
| Journal rows | 31 d (advances floor) | worker |
| Sync-archived bytes | 30 d (`lockNativePage` + same op; UI delete immediate) | worker |
| Receipts / completed uploads | 7 d | worker |
| Abandoned uploads | 24 h (retired keys 1 h read lease; sweeps uncertain PUTs/unbound) | worker |
| Local trash / merge bases | 30 d daily / until advance | engine |

## Not in v1 & known limitations

- **Not in v1:** 2-way xlsx; per-page share-only; agent homes/private/per-space choice; local cross-space move; HTML lossy mirror; bandwidth/package/SQLite coordination; `version_not_disclosed`.
- **Limitations:** purge misses pages failing >1 d past 30 d; Nessie held-delete/conflict choices unaudited; no admin realtime; unjournaled rollbacks/ownership changes; stale editor overwrites downloaded lines; orphaned markers persist; honest status duplicated in `engineStateOf`, `sync.js`, `sync_status.rs`, `FolderSyncLine.swift`, `computerSyncState`; `knownConflictIds` unbounded.

## Limits

| Constant | Value |
|---|---|
| `FOLDER_SYNC_PART_BYTES` / `FOLDER_SYNC_MAX_FILE_BYTES` | 8 MiB / 5 GiB (min w/ `FileService`) |
| `FOLDER_SYNC_MARKDOWN_MAX_BYTES` / `FOLDER_SYNC_MERGE_MAX_BYTES` | 5 MiB |
| `FOLDER_SYNC_STABLE_MS` / `FOLDER_SYNC_DELETE_BRAKE` | 2 s / `max(10,20%)` |
| `FOLDER_SYNC_RETENTION_DAYS` / `FOLDER_SYNC_UPLOAD_SESSION_MS` | 30 d (journal +1 d) / 24 h |
| `FOLDER_SYNC_TIMING` | pull 5 s, LP 25 s, full 10 min (6th snap), backoff 1 s→5 min, wait 5 min |
| `FOLDER_SYNC_CONCURRENCY` | 3 DL, 2 UL |
| `FOLDER_SYNC_SNAPSHOT_PAGE_SIZE`, `FOLDER_SYNC_CHANGES_PAGE_SIZE` | 500 |
| `FOLDER_SYNC_REPORT_LIMITS` | 200 conflicts, 500 resolved, 20 held samples |

## Verification

Writers run hooks under freshly admitted owner context (indexing uses owner's team+identity, never personal page's nullable column). Settled reports never override visible `resolving`. Gates: `test:folder-sync` (5 pkgs) + `test:e2e:folder-sync` ([focused-gates](../testing/focused-gates.md#folder-sync)); live `sync verify --json` w/ empty `missing`/`mismatched`.
