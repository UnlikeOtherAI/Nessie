# Folder sync

Status: contract skeleton. Sections marked *filled in by T9* get their full
detail when the implementation lands; everything else here is already the
contract the code is written against. The design and its reasoning are in
[the implementation plan](../plans/2026-11-03-nessie-folder-sync.md).

Folder sync mirrors a person's Documents in one paired team into a folder on
their own private computer and keeps both sides converged. The executor daemon
runs it; the server is the arbiter; every write is conditional on a base
revision; no bytes are ever discarded.

The wire contracts live in `@nessie/schemas`:

| Module | Holds |
|---|---|
| [`executor-folder-sync.ts`](../../packages/schemas/src/executor-folder-sync.ts) | Signature domain, limits, error codes, states, path and hash primitives, counts, held deletes, the report, the heartbeat summary |
| [`executor-folder-sync-projections.ts`](../../packages/schemas/src/executor-folder-sync-projections.ts) | `SyncSpace`, `SyncPage`, `JournalRow` |
| [`executor-folder-sync-conflicts.ts`](../../packages/schemas/src/executor-folder-sync-conflicts.ts) | Conflict kinds, reason codes, the matrix map, `ConflictReport` |
| [`executor-folder-sync-daemon.ts`](../../packages/schemas/src/executor-folder-sync-daemon.ts) | Every daemon route's request and answer, the byte-route header envelope |
| [`executor-folder-sync-person.ts`](../../packages/schemas/src/executor-folder-sync-person.ts) | Person routes, the native console's state and commands, `sync verify` |

The engine's own types — `SyncEntry` and the `ReconcileAction` union — are in
[`executor/src/folder-sync/types.ts`](../../executor/src/folder-sync/types.ts).

## Principals and consent

- Sync is offered only on a `private` executor and acts only for its pairing
  owner. A shared computer is refused with `EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY`
  and its console shows `not_private`.
- Enabling takes two acts. On the machine, the person picks a folder (default
  `~/Documents/Nessie`) and turns **Sync documents** on; the daemon's
  handshake creates the row as `requested` and its heartbeat carries
  `folderSync.requested = true`. In Nessie, the owner presses **Allow sync on
  this computer**, which captures their live `AuthorizedActionContext` as the
  row's `humanAuthority` and sets it `live`.
- Until then every other sync route answers `EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED`.
- Every request re-prepares the captured authority live. `denied` moves the
  row to `needs_reauthorization` (`EXECUTOR_FOLDER_SYNC_REAUTHORIZE`, one
  alert); `unavailable` answers `EXECUTOR_FOLDER_SYNC_UNAVAILABLE` and the
  daemon retries. The viewer is built with the executor's `pairingTeamId` as
  the selected team; nothing is decided from persisted membership.
- Only the owner sees file names (conflicts, held deletes). Organisation
  owners and admins see the status and may turn sync off
  (`FolderSyncStatusResponse.canManage` / `canDisable`).

## What is mirrored

| Space | Mirrored | Wire |
|---|---|---|
| Project and organisation spaces the owner can read | yes | `SyncSpace` |
| The owner's personal space | yes, as `<Team>/My Documents/` | `SyncSpace.personal = true` |
| Agent homes and agent-private spaces | no | `excludedSpaces`, `agent_private_space` |
| `restricted` tier | never | `excludedSpaces`, `restricted_space` |
| `sensitive` tier | yes, unless the organisation locks it out | `excludedSpaces`, `sensitive_excluded` |
| Pages reachable only through a share | no (v1) | absent |
| A version whose disclosure basis the owner cannot satisfy | no bytes | `SyncPage.notSyncedReason = version_not_disclosed` |
| Archived pages | no (treated as deleted) | absent, or `gonePageIds` |

Excluded spaces travel as ids and a reason only, never names.

### Kind mapping

| Page kind | On disk | Server → local | Local → server | `fidelity` | Read-only |
|---|---|---|---|---|---|
| `folder` | directory | mkdir | `create_page` (`kind: folder`) | `exact` | if the space is |
| `file` | the attachment bytes | stream, verify SHA-256 | upload session (`new_version` / `new_page`) | `exact` | if not writable |
| `document` | `<title>.md`, rendered server-side | download the rendering | `write_document` / `create_page` (`kind: document`) | `exact` or `lossy` | `lossy` always (`document_formatting`) |
| `spreadsheet` | `<title>.xlsx` rendition | download the rendition | never (v1) | `oneway` | always (`spreadsheet`) |

`SyncPage` enforces the combinations: a folder has no head and is `exact`;
exactly spreadsheets are `oneway`; a `lossy` page is a document, read-only for
`document_formatting`; a read-only page names its `readOnlyReason`
(`document_formatting`, `spreadsheet`, `published`, `no_write_access`).

A document's `head.contentHash` is the hash of the Markdown the server
renders. After `write_document` the client compares it with the hash of what
it uploaded; when they differ, it rewrites the file with the server's
rendering, provided the file is still what it uploaded. That is how the two
sides converge without an upload loop.

## Path mapping

*Filled in by T9* from `executor/src/folder-sync/path-mapping.ts`. Fixed
already: paths on the wire are `FolderSyncRelPath` — relative to the team
folder `<root>/<Team label>/`, forward slashes, no empty, `.` or `..` segment,
at most 900 UTF-8 bytes; segments at most 200 bytes
(`FOLDER_SYNC_PATH_LIMITS`). Only `basename(root)` ever leaves the machine
(`FolderSyncRootLabel`).

## The change journal

`KnowledgeChangeJournal` holds one row per canonical write, written in the
writer's own transaction by `recordKnowledgeChange`. Ordering rule:

- Within a space, `seq` order is commit order: the journal lock is taken
  immediately before the insert, as the last lock of the transaction.
- Readers keep one cursor per space (`FolderSyncCursors`), never a global one.
- A row's `spaceId` is the page's space *after* the change. A cross-space move
  is one `page_moved` row, in the destination space.
- `page_archived` and `page_restored` name the root of the subtree they
  changed; descendants changed with it.
- `space_updated`, `space_archived` and `access_changed` carry no page and
  set `spacesChanged`, which sends the client to a snapshot.
- On the wire the actor is withheld except `actorExecutorId`, the echo key a
  client uses to skip its own writes.
- Rows older than 30 days are pruned. A cursor below `retentionFloorSeq` comes
  back in `cursorExpired`, and the client snapshots that space.

A snapshot answers with the cursors read *before* it began, the same on every
page, so changes pulled from them replay whatever happened while it was paged.
A changes answer describes every page its rows name: each is in `pages`
(readable now, as the owner) or in `gonePageIds`.

## Reconciler

*Filled in by T9* from `reconciler.ts`. The contract: the reconciler is pure,
classifies each entry's local change (`LocalChange`) and remote change
(`RemoteChange`) against its base, and returns `ReconcileAction`s. Every
action carries the base it was planned on (`ActionExpectation`); whoever
carries it out re-checks the local hash and the server revision and drops the
action back to planning on drift. Actions on the same page or path run in list
order. A local change is acted on only after it has been still for
`FOLDER_SYNC_STABLE_MS` (2 s). One pass archiving more than
`max(10, 20 %)` of a team's entries (`FOLDER_SYNC_DELETE_BRAKE`), or a missing
space or team folder, holds those deletes for a person.

## Conflict resolution

Rules, in priority order:

- **R1 Read-only wins.** A local edit to a page the owner cannot write is
  never uploaded. The edited bytes move to `<name> (your edit – not synced –
  <yyyy-mm-dd HHmm>).<ext>` beside the file, the mirror is restored, and a row
  says why.
- **R2 Server is the arbiter.** When both sides changed, the server's head
  keeps the canonical path; the local version becomes a conflicted copy on
  disk, `<name> (conflicted copy – <computer label> – <yyyy-mm-dd HHmm>).<ext>`,
  and a sibling page of that name in Nessie. Exception R3.
- **R3 Clean three-way merge for text.** For exact `.md` documents, Markdown
  files and `text/*` files up to 5 MiB of valid UTF-8, a line diff3 over
  (base, local, remote) with no overlapping hunk is uploaded as a new version
  and written locally; the pre-merge text stays in the local trash for 30
  days. Any overlap is R2. Never for binary or xlsx.
- **R4 Edit beats delete.** The side that edited wins over the side that
  deleted; the content is restored or recreated and the other side is told.
- **R5 Deletes are soft.** Local → server is an archive that keeps file bytes
  30 days; server → local is a move to the local trash, kept 30 days.
- **R6 Names are structural.** Server wins the name; the local name is
  reported. A create–create at one path with different content is R2.
- **R7 Everything is told once.** Every row is one `ExecutorFolderSyncConflict`
  (unique per executor and `clientConflictId`), one alert to the owner, and one
  line in the console.

The row's kind follows from its reason (`FOLDER_SYNC_CONFLICT_REASON_KIND`):
`conflicted_copy` (R2, names its copy), `quarantined` (R1, names the copy
beside the file, or none when the edit went to Deleted files), `info`, and
`error`. The *Row reason* column is `FOLDER_SYNC_CASE_REASONS`; an empty cell
means the case leaves no row.

| # | Case | Resolution | Row reason |
|---|---|---|---|
| C1 | Same file edited on both sides | R3 if text and clean; else R2. The losing upload's 409 `EXECUTOR_FOLDER_SYNC_CONFLICT` carries the head. | `edited_on_both_sides` |
| C2 | Edited locally, deleted in Nessie | R4: a new page at the same path with the local content | `deleted_in_nessie_edit_kept` |
| C3 | Edited in Nessie, deleted locally | R4: re-download the head; the local delete is not propagated | `deleted_here_restored` |
| C4 | Renamed or moved differently on both sides | R6: the local file follows Nessie's name | `renamed_in_nessie` |
| C5 | Folder deleted on one side, a child edited on the other | Restore the folder and that child (locally, or as new pages); untouched siblings follow the delete through the brake | `folder_deleted_here_child_restored`, `folder_deleted_in_nessie_child_recreated` |
| C6 | Create–create with the same name | Identical hash: adopt. Different: R2 | `created_on_both_sides` |
| C7 | Type change (file ↔ folder) at one path | The local item gets ` (2)`; the remote kind takes the path | `type_changed` |
| C8 | Offline edits, remote edits meanwhile | Replay the journal first, then plan each pending entry (C1/C2/C4) | `edited_on_both_sides`, `deleted_in_nessie_edit_kept`, `renamed_in_nessie` |
| C9 | Clock skew | Decisions use hashes and `(versionId, revision)`, never time | |
| C10 | Rapid successive saves | Downloads coalesce to the newest head; sync writes are sealed versions | |
| C11 | Agent edits arriving mid-sync | Every action re-checks its base; a 409 goes back to planning (C1) | `edited_on_both_sides` |
| C12 | Document live-edited, spreadsheet locked | Documents as C10/C11; a spreadsheet re-downloads, retrying while the file is open | `file_in_use` |
| C13 | Read-only page edited locally | R1 | `read_only_document_formatting`, `read_only_spreadsheet`, `read_only_published`, `read_only_no_write_access` |
| C14 | Access revoked | The mirror moves to the trash; an unsynced local edit goes there too and is flagged | `access_removed`, `access_removed_edit_kept` |
| C15 | Very large file or storage full | Error entry, retried hourly, never deleted | `too_large`, `storage_full` |
| C16 | Zero-byte file | Valid; one empty upload part | |
| C17 | Symlink, junction, hard link | Links ignored and listed once; a linked root is refused | `link_not_synced` |
| C18 | File open or locked | `waiting` with backoff; reported after 5 minutes | `file_in_use` |
| C19 | Disk full | Downloads pause; engine state `disk_full`, one alert | |
| C20 | Path too long or illegal name | Mapping truncates; an unmappable name never blocks the rest | `name_not_supported` |
| C21 | Sync folder deleted or moved | Engine state `root_missing`; no deletes propagate | |
| C22 | Pointing sync at a non-empty folder | The console asks first (`confirm_existing_files`) | |
| C23 | Mass delete | Held deletes, confirmed or restored by a person | |
| C24 | Two computers both offline-edit one file | C1 on whichever reconnects second | `edited_on_both_sides` |
| C25 | Page moved across spaces in Nessie | Local move; a pending local edit is re-based | |
| C26 | Space renamed | Local directory rename; pending edits re-pathed | |
| C27 | Markdown the editor cannot hold | Markdown → HTML is total; nothing refused | |
| C28 | Committed save whose response was lost | The retry carries the same `operationKey` and gets the original answer from the receipt; no copy | |
| C29 | Retry after the upload session expired | `upload_complete` answers from the completed session or the operation receipt; nothing is written twice | |
| C30 | Typing continues during an upload | The acknowledgement moves the base to the uploaded generation; the file stays `modified` against it and uploads again | |
| C31 | Autosave after the conflict row was resolved | The entry's open conflict is cleared; the next divergence is planned afresh, never appended to the old copy. A late save against the resolved copy fails its own base and replans | |
| C32 | Resolution racing a newly advanced copy | Keep mine / Keep Nessie's applies only while `occurredAt`, the head version and the copy hash match; otherwise the row is re-reported `open` with a new `occurredAt` | `edited_on_both_sides` |
| C33 | Three writers, one base | The CAS admits the first; identical bytes answer `already_current`; a differing later writer is C1 and its row is C1's | |
| C34 | Archived-bytes purge racing reference creation | The purge takes `lockNativePage` and re-checks; `upload_complete` holds its session row `FOR UPDATE`; neither frees what the other references | |
| C35 | Delete, restore, then an old edit | The restore moved the revision on, so the old edit gets 409 `lifecycle_changed` and replans | |
| C36 | No-op save from an old base, or from head | `remote_only` (download the head) or `already_current`; no version, no 409 | |

The reason codes are a closed set (`FOLDER_SYNC_CONFLICT_REASONS`); the admin
and the console translate each one, so a new code is a new translation in
every locale.

### Honest status

- An entry is `synced` only after a write answered `written`, `created` or
  `already_current` and the file re-hashes to what was sent. It is
  `preserved` when its bytes are safe in Nessie but are not the shared
  version: a conflicted copy holds them, or the write answered `remote_only`.
  A `preserved` entry is not pending; its conflicted-copy row counts in
  `openConflicts`.
- The engine reports `up_to_date` only when `folderSyncCountsAreSettled`
  holds: `pendingUploads + pendingDownloads + waiting = 0` and
  `openConflicts = 0`. Otherwise it is `syncing` (work pending) or
  `needs_attention` (open conflicts). The admin's Sync tab derives its state
  from the report's `counts` with the same function, never from a 2xx.

### Guarded resolution

A Keep mine or Keep Nessie's choice acts on the row as the person saw it. The
row carries `occurredAt` (its version: every re-report sets a new one),
`headVersionId` (Nessie's head it was decided against, null when the page had
none) and `copy.contentHash` (the copy's bytes when reported). The person
route takes `expectedOccurredAt` and sets `resolving` only when it matches the
row, otherwise it answers 409 `EXECUTOR_FOLDER_SYNC_STATE_INVALID` and the
screen reloads. The report answer relays it as
`resolveConflicts[].expectedOccurredAt`; the daemon applies the choice only
while `occurredAt`, the head version and the copy hash all still match, and
otherwise re-reports the row as `open` with a new `occurredAt`. While a row is
open, further local edits of the canonical file become new versions of the
copy page, never another copy. The new fields are optional on the daemon wire
only so rows and answers from before them parse; the daemon and the server
always send them.

## Wire

All daemon sync routes are public routes verified by the machine key under
the executor connection lock, with epoch fencing and `observedAt` freshness.
They sign under one domain, `sync` (`nessie.executor.daemon.sync.v1`). The
signed payload is the request body without `signature`; its `operation` field
keeps one request from being replayed as another, and path ids are repeated in
the body so the signature binds them. The two byte routes carry the same
envelope, as canonical JSON, in `x-nessie-executor-sync`, and its signature in
`x-nessie-executor-signature`.

| Route | Request | Answer |
|---|---|---|
| `POST /api/executor-daemon/sync/handshake` | `FolderSyncHandshakeRequest` | `FolderSyncHandshakeResponse` |
| `POST /api/executor-daemon/sync/snapshot` | `FolderSyncSnapshotRequest` | `FolderSyncSnapshotResponse` |
| `POST /api/executor-daemon/sync/changes` | `FolderSyncChangesRequest` | `FolderSyncChangesResponse` |
| `GET /api/executor-daemon/sync/pages/:pageId/versions/:versionId/bytes` | `FolderSyncDownloadEnvelope` (header), `Range` | bytes; `ETag` from `folderSyncDownloadEtag` |
| `POST /api/executor-daemon/sync/pages` | `FolderSyncCreatePageRequest` (folder or document) | `FolderSyncPageResponse` |
| `POST /api/executor-daemon/sync/pages/:pageId/document` | `FolderSyncWriteDocumentRequest` | `FolderSyncPageResponse` or 409 |
| `POST /api/executor-daemon/sync/uploads` | `FolderSyncUploadBeginRequest` | `FolderSyncUploadBeginResponse` |
| `PUT /api/executor-daemon/sync/uploads/:uploadId/parts/:partNumber` | `FolderSyncUploadPartEnvelope` (header), raw part | `FolderSyncUploadPartResponse` |
| `POST /api/executor-daemon/sync/uploads/:uploadId/complete` | `FolderSyncUploadCompleteRequest` | `FolderSyncPageResponse` or 409 |
| `POST /api/executor-daemon/sync/pages/:pageId/move` | `FolderSyncMoveRequest` | `FolderSyncPageResponse` or 409 |
| `POST /api/executor-daemon/sync/pages/:pageId/archive` | `FolderSyncArchiveRequest` | `FolderSyncArchiveResponse` or 409 |
| `POST /api/executor-daemon/sync/report` | `FolderSyncReportRequest` | `FolderSyncReportResponse` |

The heartbeat carries `FolderSyncHeartbeatSummary` as an optional
`folderSync` field (`ExecutorDaemonHeartbeatWithFolderSyncRequestSchema`),
signed exactly when present, like `localMcp`.

Uploads: parts are `FOLDER_SYNC_PART_BYTES` (8 MiB), numbered from 1; a file of
`n` bytes has `folderSyncPartCount(n)` parts (an empty file has one empty
part), and part `k` is `folderSyncPartByteLength(n, k)` bytes. A file page is
created by completing an upload whose intent is `new_page`; `create_page` makes
folders and documents only. `pageKey` makes page creation idempotent and
`sessionKey` makes beginning an upload idempotent.

An archive names the live descendants its plan saw (`descendantCount`); the
server counts them under the tree lock and answers 409
`EXECUTOR_FOLDER_SYNC_CONFLICT` with `details.reason = subtree_changed` on a
difference, and the client replans (the brake rules are unchanged).

### Write outcomes

Every write answers `FolderSyncPageResponse`: the page as it now is and an
`outcome`, decided by hash on the server before it calls `updatePage`.

| `outcome` | When | Client does |
|---|---|---|
| `written` | A new version, or a move, was stored | base ← the answer's head; `synced` after a matching re-hash |
| `already_current` | The bytes equal the head's; nothing stored | base ← the head; `synced` after a matching re-hash |
| `remote_only` | The bytes equal the base's while the head moved on; nothing stored, no 409 | download the head; `preserved` until it is installed |
| `created` | `create_page`, or a `new_page` upload | base ← the new page's head |

A 409 `EXECUTOR_FOLDER_SYNC_CONFLICT` carries `details.page` (the head that
won) and `details.reason`:

| `reason` | Meaning | Client does |
|---|---|---|
| `base_unknown` | `baseVersionId` is not a version of this page (collapsed, or never was) | keep the bytes, take R2 |
| `head_changed` | A content or placement write moved the revision on | replan; when the head version is still the base's, apply the placement and resend the same bytes at the new revision |
| `lifecycle_changed` | An archive, restore or publish moved the revision on | replan |
| `subtree_changed` | An archive's `descendantCount` no longer matches | replan |

### Operation receipts

`write_document`, a `new_version` upload (in its intent), `move` and
`archive` carry an `operationKey`: a uuid minted when the action is planned,
kept in the pending journal and reused by every retry of that action. A
replanned action gets a new key. Creates stay keyed by `pageKey`, and an
upload session by `sessionKey`. The schema requires the key on `move` and
leaves it optional on the other three only so earlier bodies parse; the daemon
always sends it and the server refuses a write without one as an invalid body.

After the signature, the epoch and the owner's live authority, the server
looks the receipt up **first — before the CAS, and before an upload session
must exist**:

- unknown key: the write runs, and its receipt (request digest and answer) is
  written in the write's own transaction;
- same key, same digest: the original answer, `outcome` included, even if the
  page has moved on since;
- same key, different digest: 409 `EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH`.

The digest covers the body without `signature`, `connectionEpoch` and
`observedAt`; for an upload, the intent with the session's `digest` and
`byteLength`. `upload_complete` answers from its completed session (kept 7
days after its parts are freed) or from the intent's receipt, so a complete
retried after the session expired never writes twice. Receipts are kept 7
days; an older key with no row is a fresh request that fails its own CAS.

The report answer carries the person's decisions from Nessie: a held-deletes
decision for a named `batchId`, applied only while the daemon's held set is
still that batch, and `keep_mine`/`keep_nessie` choices for the daemon to carry
out, each with the `expectedOccurredAt` the person saw (see
[Guarded resolution](#guarded-resolution)). `dismiss` needs no daemon work and
is never relayed.

### Error codes

Every failure uses the `{ error: { code, message, details? } }` envelope.
Signature, epoch and freshness failures keep the daemon's existing codes.

| Code | HTTP | Client does |
|---|---|---|
| `EXECUTOR_FOLDER_SYNC_NOT_REQUESTED` | 409 | handshake |
| `EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED` | 409 | wait; console shows `waiting_for_confirmation` |
| `EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY` | 403 | stop; console shows `not_private` |
| `EXECUTOR_FOLDER_SYNC_PAUSED` | 409 | stop writing until resumed |
| `EXECUTOR_FOLDER_SYNC_DISABLED` | 409 | stop; files stay in place |
| `EXECUTOR_FOLDER_SYNC_REAUTHORIZE` | 409 | stop; console shows `needs_reauthorization` |
| `EXECUTOR_FOLDER_SYNC_UNAVAILABLE` | 503 | retry with backoff |
| `EXECUTOR_FOLDER_SYNC_CONFLICT` | 409 | replan with `details.page` as the head, by `details.reason` |
| `EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH` | 409 | a client defect: the key names another request; drop the key and replan (the new plan mints a new one) |
| `EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED` | 410 | restart the snapshot |
| `EXECUTOR_FOLDER_SYNC_READ_ONLY` | 403 | quarantine (R1) |
| `EXECUTOR_FOLDER_SYNC_NOT_FOUND` | 404 | treat the page as gone |
| `EXECUTOR_FOLDER_SYNC_TOO_LARGE` | 413 | error entry `too_large` |
| `EXECUTOR_FOLDER_SYNC_QUOTA_EXCEEDED` | 507 | error entry `storage_full` |
| `EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID` | 400 | re-hash and re-send |
| `EXECUTOR_FOLDER_SYNC_UPLOAD_EXPIRED` | 410 | begin a new session |
| `EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID` | 400 | a client defect |
| `EXECUTOR_FOLDER_SYNC_RATE_LIMITED` | 429 | retry with backoff |
| `EXECUTOR_FOLDER_SYNC_OWNER_ONLY` | 403 | person routes only |
| `EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED` | 409 | person routes: reload |
| `EXECUTOR_FOLDER_SYNC_STATE_INVALID` | 409 | person routes: reload |

### Person routes

Session-authenticated, under `/api/executors/:executorId/folder-sync`: `GET`
(`FolderSyncStatusResponse`), `POST …/confirm` (`FolderSyncConfirmRequest`),
`…/pause`, `…/resume`, `…/disable`, `…/reauthorize`
(`FolderSyncTransitionRequest`), `…/held-deletes/confirm` and `…/restore`
(`FolderSyncHeldDeletesDecisionRequest`), `…/conflicts/:id/resolve`
(`FolderSyncResolveConflictRequest`, which names the row's
`expectedOccurredAt`). `GET /api/executors/folder-sync` lists
the caller's own computers in the selected team for the Documents doorway
(`FolderSyncComputersResponse`). Realtime updates are
`FolderSyncRealtimeUpdate`.

### The native console

The consoles read `nessie-executor sync --executor <id> status --json`
(`FolderSyncConsoleState`) and send `FolderSyncConsoleCommand` JSON on stdin
to `sync --input-stdin`, so no path or choice is on argv. Each command answers
`FolderSyncConsoleCommandResult`: `applied` with the new state,
`confirm_existing_files` for a non-empty folder (C22), or `refused` with a
translated reason. `describe --json` gains `folderSync`
(`FolderSyncDescription`); `sync verify --json` prints
`FolderSyncVerifyReport`.

## Limits

| Constant | Value |
|---|---|
| `FOLDER_SYNC_PART_BYTES` | 8 MiB |
| `FOLDER_SYNC_MAX_FILE_BYTES` | 5 GiB (the handshake may announce less) |
| `FOLDER_SYNC_MARKDOWN_MAX_BYTES`, `FOLDER_SYNC_MERGE_MAX_BYTES` | 5 MiB |
| `FOLDER_SYNC_STABLE_MS` | 2 s |
| `FOLDER_SYNC_DELETE_BRAKE` | `max(10, 20 %)` |
| `FOLDER_SYNC_RETENTION_DAYS` | journal, archived bytes, local trash: 30 days |
| `FOLDER_SYNC_UPLOAD_SESSION_MS` | 24 hours |
| `FOLDER_SYNC_TIMING` | pull 5 s, long-poll 25 s, full reconcile 10 min, snapshot every 6th, backoff 1 s → 5 min |
| `FOLDER_SYNC_CONCURRENCY` | 3 downloads, 2 uploads |
| `FOLDER_SYNC_SNAPSHOT_PAGE_SIZE`, `FOLDER_SYNC_CHANGES_PAGE_SIZE` | 500 |

## Local state, security and verification

*Filled in by T9*: the state directory layout, confinement and link rules,
disclosure tiers, accounting, the focused gates and the real-environment
runbook.
