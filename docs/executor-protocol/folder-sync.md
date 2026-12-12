# Folder sync wire protocol

The daemon's folder-sync lane: signed routes under
`/api/executor-daemon/sync/`, which a paired private executor calls to mirror
its owner's Documents. This page is the wire — routes, signing, bodies,
headers and limits. What the operations mean (consent, the mirror's scope,
outcomes, 409 reasons, receipts, conflict rules, retention) is
[the folder sync standard](../standards/folder-sync.md); both sides parse
with the shared schemas in `executor/packages/protocol/src/executor-folder-sync-daemon.ts`,
so a server that drifts from them fails loudly on the daemon.

Server: `api/src/routes/executor-daemon-sync-routes.ts` (routing) and
`packages/executor-manage/src/folder-sync-*.ts` (admission and work). Daemon:
`executor/src/folder-sync/transport.ts`.

## Signing

Every route is public in Fastify terms (`config: { public: true }`) and
authenticated by the machine key, like the other daemon routes in
[the protocol overview](overview.md#5-outbound-control-connection-and-descriptors).

- One signature domain for every sync request: `sync`, which expands to the
  context `nessie.executor.daemon.sync.v1`
  (`EXECUTOR_FOLDER_SYNC_SIGNATURE_DOMAIN`, `…_CONTEXT`).
- A JSON body carries `connectionEpoch`, `executorId`, `observedAt`,
  `operation` and `signature` beside its own fields. The signed payload is the
  body without `signature`, canonicalised by `canonicalExecutorJson`.
  `operation` is a literal per route (`FOLDER_SYNC_OPERATIONS`), so one signed
  request cannot be replayed as another.
- Path ids are repeated in the body so the signature binds them; a body whose
  ids differ from the path is refused with `EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID`.
- The two byte routes have no JSON body to sign. They carry the same envelope
  fields as canonical JSON in `x-nessie-executor-sync` (at most 2,048 bytes)
  and its signature in `x-nessie-executor-signature` (at most 512 bytes). Both
  are checked before anything is read.

Admission order, for every route: signature under the executor connection
lock, connection epoch and `observedAt` freshness (the daemon's existing codes,
such as `EXECUTOR_CONNECTION_FENCED`), a `private` executor
(`EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY`), the per-executor rate window, then — for
reads and writes — the row's status and the owner's live authority. The
handshake and the report need no live authority; neither reads documents.

## Routes

| Route | Request | Answer |
|---|---|---|
| `POST /api/executor-daemon/sync/handshake` | `FolderSyncHandshakeRequest` | `FolderSyncHandshakeResponse` |
| `POST /api/executor-daemon/sync/snapshot` | `FolderSyncSnapshotRequest` | `FolderSyncSnapshotResponse` |
| `POST /api/executor-daemon/sync/changes` | `FolderSyncChangesRequest` | `FolderSyncChangesResponse` |
| `GET /api/executor-daemon/sync/pages/:pageId/versions/:versionId/bytes` | `FolderSyncDownloadEnvelope` (header), optional `Range` | the bytes |
| `POST /api/executor-daemon/sync/pages` | `FolderSyncCreatePageRequest` (folder or document) | `FolderSyncPageResponse` |
| `POST /api/executor-daemon/sync/pages/:pageId/document` | `FolderSyncWriteDocumentRequest` | `FolderSyncPageResponse` or 409 |
| `POST /api/executor-daemon/sync/pages/:pageId/move` | `FolderSyncMoveRequest` | `FolderSyncPageResponse` or 409 |
| `POST /api/executor-daemon/sync/pages/:pageId/archive` | `FolderSyncArchiveRequest` | `FolderSyncArchiveResponse` or 409 |
| `POST /api/executor-daemon/sync/uploads` | `FolderSyncUploadBeginRequest` | `FolderSyncUploadBeginResponse` |
| `PUT /api/executor-daemon/sync/uploads/:uploadId/parts/:partNumber` | `FolderSyncUploadPartEnvelope` (header), raw part | `FolderSyncUploadPartResponse` |
| `POST /api/executor-daemon/sync/uploads/:uploadId/complete` | `FolderSyncUploadCompleteRequest` | `FolderSyncPageResponse` or 409 |
| `POST /api/executor-daemon/sync/report` | `FolderSyncReportRequest` | `FolderSyncReportResponse` |

JSON answers use the API's ordinary success envelope; every refusal uses
`{ error: { code, message, details? } }` with the codes and HTTP statuses in
the table below.

### Handshake

`{ requested: { rootLabel, includeSensitive } }`. `rootLabel` is
`basename(root)`, never a path. `includeSensitive` is retired: a daemon still
sends it and nothing reads it, because sync mirrors every document the owner
can read. The only route that creates the sync row (as
`requested`); see the standard for re-asking and re-pairing. The answer:
`status`, `teamLabel` (the team's display name, for the team folder),
`computerLabel` (the computer's name as Nessie shows it, for conflicted copies
and change comments), `includeSensitive` (always `true` now; kept for daemons that read it),
`manageUrl` (`<admin origin>/admin/computers/<executorId>?tab=sync`, the
console's Open Nessie), `limits` (`maxUploadBytes`, the lower of 5 GiB and the
server's upload ceiling; `partBytes`; `markdownMaxBytes`) and
`retentionFloorSeq`.

### Snapshot and changes

Snapshot: `{ cursor: null }` starts one; pass each answer's `nextCursor` until
it is null. Each page answers `spaces`, `excludedSpaces` (ids and a reason),
up to 500 `pages` in (space id, page id) order, and the same `cursors` on every
page — read before the first page listed anything. A paging cursor older than
6 hours, a change in the mirrored space set, or a carried journal cursor below
the floor answers `EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED` (410); start again.

Changes: `{ cursors: { [spaceId]: seq }, wait }`. Seqs are decimal strings.
The answer holds up to 500 `changes` (`JournalRow`), the current
`SyncPage` of every page they name or its id in `gonePageIds`, the advanced
`cursors`, `hasMore` (pull again at once), `spacesChanged` and
`cursorExpired` (both send the daemon to a snapshot). With `wait: true` an
empty answer is held up to 25 s and wakes on the journal's
`nessie_knowledge_change` notification for a mirrored space, a listener
reconnect or a 5 s fallback poll. A daemon that hangs up ends its long-poll.

### Download

`GET …/pages/:pageId/versions/:versionId/bytes` with the `download` envelope
`{ connectionEpoch, executorId, observedAt, operation: "download", pageId,
versionId }`. It serves the bytes of that immutable version: a document's
Markdown rendition, a spreadsheet's xlsx rendition, a file's stored bytes.
A read-only published mirror serves only its published version.

- `ETag` is `"<versionId>-<contentHash>"` (`folderSyncDownloadEtag`);
  `Cache-Control: private, no-store`; `Accept-Ranges: bytes`.
- One `bytes=` range is honoured (`start-end`, `start-`, `-suffix`) with 206
  and `Content-Range`; an unsatisfiable range is 416 with
  `Content-Range: bytes */<length>`. Anything else serves the whole body.
- Every served byte is accounted to the owner (`recordStorageTransferUsage`,
  `source: executor.folder_sync`).

The daemon verifies the SHA-256 against the `SyncPage` head before installing.

### Writes

- `POST …/pages`: `{ pageKey, spaceId, parentPageId, title, kind: "folder" }`
  or the same with `kind: "document", markdown`. `pageKey` is the creation
  receipt key; a retry never creates twice. A file page is created only by an
  upload whose intent is `new_page`.
- `POST …/pages/:pageId/document`: `{ operationKey, pageId, baseRevision,
  baseVersionId, markdown, changeComment }`. Markdown at most 5 MiB of UTF-8.
- `POST …/pages/:pageId/move`: `{ operationKey, pageId, baseRevision, spaceId,
  parentPageId, title }` — parent and title in one request. `spaceId` must be
  the page's current space; another one is refused with
  `EXECUTOR_FOLDER_SYNC_READ_ONLY` and `details.reason: other_space`.
- `POST …/pages/:pageId/archive`: `{ operationKey, pageId, baseRevision,
  descendantCount, heldDeleteBatchId }`. Archives the subtree without purging
  its bytes and answers `{ archivedPageIds }`. `heldDeleteBatchId` is set when
  a person released this delete from a held batch. `descendantCount` is
  required: an archive that would take a live page the mirror does not show
  (agent-private, undisclosed) is refused
  with `EXECUTOR_FOLDER_SYNC_READ_ONLY`, and the rest are counted against it
  under the tree lock.
- A move or an archive of a page that is read-only on the computer (a
  spreadsheet, a lossy document, a published-only page) is refused with
  `EXECUTOR_FOLDER_SYNC_READ_ONLY`, as its content write is.

`operationKey` is optional in the schema only so earlier bodies parse; the
server refuses a write without one.

### Uploads

A file of `n` bytes is `folderSyncPartCount(n)` parts of 8 MiB
(`FOLDER_SYNC_PART_BYTES`), numbered from 1; an empty file is one empty part;
part `k` is exactly `folderSyncPartByteLength(n, k)` bytes.

1. `POST …/uploads`: `{ sessionKey, intent, filename, mime, byteLength,
   digest, partCount }`. `intent` is `{ kind: "new_page", pageKey, spaceId,
   parentPageId, title }` or `{ kind: "new_version", operationKey, pageId,
   baseRevision, baseVersionId, changeComment }`. Idempotent by `sessionKey`:
   the same key and shape answers the existing session (with `partsReceived`,
   so a retry resumes); the same key with another shape is
   `EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH`. Size and quota are checked here
   (`TOO_LARGE`, `QUOTA_EXCEEDED`). Sessions expire after 24 hours.
2. `PUT …/uploads/:uploadId/parts/:partNumber`, `Content-Type:
   application/octet-stream`, body at most 8 MiB + 1 KiB, with the
   `upload_part` envelope `{ …, operation: "upload_part", uploadId,
   partNumber, byteLength, digest }`. The server checks the size against the
   session and the bytes against the signed digest
   (`EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID`), stores the part as its own object,
   and answers the parts received so far. A part of a completed session
   answers without storing.
3. `POST …/uploads/:uploadId/complete`: `{ uploadId }`. Every part must have
   arrived. The server decides `already_current` / `remote_only` by hash
   before streaming anything, then assembles the parts through `FileService`
   (quota-gated, accounted, whole-file digest checked) and adds the version
   or creates the page. A completed session answers its stored result for 7
   days; a `new_version` completion also answers from its operation receipt
   after the session is gone.

### Report

`{ state, counts, lastReconcileAt, heldDeletes, conflicts, resolved }`:
the engine's `FolderSyncReport`, up to 200 `ConflictReport` rows upserted by
`clientConflictId`, and up to 500 `{ clientConflictId, resolution }` the
daemon carried out. Accepted in every status; a `disabled` row stores nothing.
The answer is `{ status, instructions: { heldDeletes, resolveConflicts } }`:
the row status (`paused`, `disabled` and `needs_reauthorization` tell the
daemon to stop), the person's held-delete decision `{ batchId,
decision }` while the daemon still holds that batch, and each pending
`{ clientConflictId, resolution, expectedOccurredAt }` choice made in Nessie.

### Heartbeat

The ordinary daemon heartbeat gains an optional `folderSync` field,
`FolderSyncHeartbeatSummary` (`requested`, `state`, `pending`,
`openConflicts`, `heldDeletes`, `lastReconcileAt`), signed exactly when
present, like `localMcp` (`ExecutorDaemonHeartbeatWithFolderSyncRequestSchema`).
It updates an existing sync row only.

## Error codes

| Code | HTTP | Daemon does |
|---|---|---|
| `EXECUTOR_FOLDER_SYNC_NOT_REQUESTED` | 409 | handshake |
| `EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED` | 409 | wait; console shows `waiting_for_confirmation` |
| `EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY` | 403 | stop; console shows `not_private` |
| `EXECUTOR_FOLDER_SYNC_PAUSED` | 409 | stop until resumed; every route but the handshake and the report answers it while paused |
| `EXECUTOR_FOLDER_SYNC_DISABLED` | 409 | stop; files stay in place |
| `EXECUTOR_FOLDER_SYNC_REAUTHORIZE` | 409 | stop; console shows `needs_reauthorization` |
| `EXECUTOR_FOLDER_SYNC_UNAVAILABLE` | 503 | retry with backoff |
| `EXECUTOR_FOLDER_SYNC_CONFLICT` | 409 | replan with `details.page` as the head, by `details.reason` |
| `EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH` | 409 | a client defect: drop the key and replan |
| `EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED` | 410 | restart the snapshot |
| `EXECUTOR_FOLDER_SYNC_READ_ONLY` | 403 | quarantine (R1); treat the page as read-only — except `details.reason: other_space` (a move into another space), which leaves the page writable and puts the item back (`moved_to_other_space`) |
| `EXECUTOR_FOLDER_SYNC_NOT_FOUND` | 404 | treat the page as gone |
| `EXECUTOR_FOLDER_SYNC_TOO_LARGE` | 413 | error entry `too_large`, retried hourly |
| `EXECUTOR_FOLDER_SYNC_QUOTA_EXCEEDED` | 507 | error entry `storage_full`, retried hourly |
| `EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID` | 400 | re-hash and re-send |
| `EXECUTOR_FOLDER_SYNC_UPLOAD_EXPIRED` | 410 | begin a new session |
| `EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID` | 400 | a client defect |
| `EXECUTOR_FOLDER_SYNC_RATE_LIMITED` | 429 | retry after `Retry-After` (60 s) |
| `EXECUTOR_FOLDER_SYNC_OWNER_ONLY` | 403 | person routes only |
| `EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED` | 409 | person routes: reload |
| `EXECUTOR_FOLDER_SYNC_STATE_INVALID` | 409 | person routes: reload |

`UNAVAILABLE`, `RATE_LIMITED` and `UPLOAD_EXPIRED` are the retryable set
(`EXECUTOR_FOLDER_SYNC_RETRYABLE_ERROR_CODES`). A network failure or a 5xx
leaves the action pending, and the next pass replays it with the same
operation key.

## Limits

| Limit | Value |
|---|---|
| JSON body | 6 MiB |
| Part body | 8 MiB + 1 KiB |
| Envelope header | 2,048 bytes |
| Per IP, before parsing | `executorSyncIp` 300 POSTs/min; `executorSyncDownloadIp` 1,200 downloads/min; `executorSyncBytesIp` 120 upload parts/min |
| Per executor, after the signature | 600 calls/min (`executor.folder_sync.executor`); 600 downloads/min (`executor.folder_sync.downloads`, not counted as calls); 60 parts/min (`executor.folder_sync.parts`) |
| Write transaction | 60 s |

## Person routes

Session-authenticated, for the admin's Sync tab
(`api/src/routes/executor-folder-sync.ts`), under
`/api/v1/executors/:executorId/folder-sync`: `GET` (`FolderSyncStatusResponse`,
`?conflictsCursor=` for the next 50 rows), `POST …/confirm`
(`FolderSyncConfirmRequest`), `…/pause`, `…/resume`, `…/disable`,
`…/reauthorize` (an empty `FolderSyncTransitionRequest`),
`…/held-deletes/confirm` and `…/held-deletes/restore` (`{ batchId }`), and
`…/conflicts/:conflictId/resolve` (`{ resolution, expectedOccurredAt }`,
answering `{ conflict }`); plus `GET /api/v1/executors/folder-sync`
(`FolderSyncComputersResponse`, the caller's own computers in the selected
team). Who may call which is in
[the standard](../standards/folder-sync.md#person-routes-and-nessies-surfaces).

Every person change and every daemon handshake and report publishes the
realtime event `executor.folder_sync` (`FolderSyncRealtimeUpdate`:
`{ type, executorId, status, openConflicts }`) to the owner's sockets in the
sync's team. A failed announcement never fails the request.
