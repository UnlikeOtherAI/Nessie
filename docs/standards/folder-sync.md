# Folder sync

Folder sync mirrors a person's Documents in one paired team into a folder on
their own private computer and keeps both sides converged. The executor daemon
runs it; the server is the arbiter; every write is conditional on a base
revision; no bytes are ever discarded. This file is the authoritative
standard. The daemon's wire format is in
[the executor protocol](../executor-protocol/folder-sync.md), the CLI in
[executor packages](../running-the-apps/executor-cli.md#folder-sync), the
Nessie Computer's Documents tab in [local executor controls](../executor-local-controls.md),
and the real-data check in
[the verification runbook](../testing/folder-sync-verification.md). The design
and its reasoning are in [the plan](../done/2026-11-03-nessie-folder-sync.md)
and [its amendments](../done/2026-11-03-nessie-folder-sync-amendments.md);
where they and this file disagree, this file states what was built.

Status: built end to end — the change journal, the server service, the daemon
and person routes, the engine, the CLI, Nessie Computer's Documents tab, and the
admin's Sync tab with its doorways and bell arm.

## Where the code lives

| Area | Code |
|---|---|
| Wire contracts | `executor/packages/protocol/src/executor-folder-sync.ts` (domain, limits, error codes, states, report, heartbeat), `-projections.ts` (`SyncSpace`, `SyncPage`, `JournalRow`), `-conflicts.ts` (kinds, reason codes, matrix map, `ConflictReport`), `-daemon.ts` (every daemon request and answer), `-person.ts` (person routes, console state and commands, `sync verify`) |
| Change journal | `packages/knowledge/src/change-journal.ts` |
| Document ⇄ Markdown | `packages/knowledge/src/sync-projection/` |
| Server service | `packages/executor-manage/src/folder-sync-*.ts` |
| Daemon routes | `api/src/routes/executor-daemon-sync-routes.ts` |
| Person routes | `api/src/routes/executor-folder-sync.ts` over `packages/executor-manage/src/folder-sync-person.ts`; realtime in `executor-status-realtime.ts` (`publishFolderSyncStatus`) |
| Admin | `admin/src/components/features/executors/home/ComputerSyncTab.tsx` and `computer-sync-state.ts`, `admin/src/facades/executors/folder-sync.ts`, `admin/src/components/features/knowledge/finder/FolderSyncChip.tsx`; the bell arm in `packages/db/src/user-alerts.ts` |
| Multipart bytes | `packages/runtime/src/files/multipart-store.ts` (part of `FileService`) |
| Retention sweeps | `packages/executor-manage/src/folder-sync-sweeps.ts`, ticked by `worker/src/control/folder-sync-sweeps.ts` |
| Engine | `executor/src/folder-sync/` — `reconciler.ts` and `reconcile-*.ts` are pure; `engine*.ts` (the pass, with the folder's identity in `engine-folder.ts`), `local-fs.ts`, `transport.ts` do the I/O |
| Console | `executor/packages/executor-console/documents.js`, `documents-words.js` (the Documents tab, renamed from `sync*.js` by the Nessie Computer redesign); native bridges in `executor/tray-windows/src-tauri/src/console_commands.rs` and `executor/menubar-macos/Sources/App/ExecutorConsoleBridge.swift` |

The engine's own types, `SyncEntry` and the `ReconcileAction` union, are in
`executor/src/folder-sync/types.ts`.

## Invariants

1. Sync runs only on a `private` executor and acts only for its pairing owner,
   with that person's live authority, inside the executor's paired team.
2. The server decides. Every content, placement and lifecycle write is
   conditional on the page's `revision` under `lockNativePage`; the client
   merges, the server never does.
3. No bytes are discarded. A losing edit is a conflicted copy (a file and a
   page), a read-only edit is kept beside its file, a delete is an archive that
   keeps file bytes 30 days plus a local trash copy kept 30 days.
4. Decisions use content hashes and `(versionId, revision)`, never clocks.
5. A host path never leaves the machine: only `basename(root)` and paths
   relative to the team folder do.
6. The mirror shows exactly what the owner's own Finder shows, minus the
   spaces it deliberately leaves out. Nothing is listed by title that the
   Finder would hide.
7. A 2xx is never "synced". An entry is `synced` only after a typed outcome
   and a matching re-hash; `up_to_date` only when the counts are settled.
8. Every effect on Nessie is receipted, so a lost answer replays rather than
   writing twice or minting a conflicted copy of identical content.

## Principals and consent

- Sync is offered only on a `private` executor and acts only for its pairing
  owner. A shared computer is refused with `EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY`
  and its console shows `not_private`.
- Enabling takes two acts. On the machine, the person picks a main folder
  (suggested: the one another team on this computer already syncs into, else
  `~/Documents/Nessie`) and, on Nessie Computer's Documents tab, turns on
  **Keep a copy of {team}'s documents on this computer**; the daemon's
  handshake creates the row as `requested` and its heartbeat carries
  `folderSync.requested = true`. In Nessie, the owner allows sync on the
  computer with one press (the app's **Allow in Nessie** button opens that
  step directly), which captures their live `AuthorizedActionContext` (the owner, with
  the computer's team selected) as the row's `humanAuthority` and sets it
  `live`. There is no password step-up: it is the person's own documents on
  their own computer.
- The handshake answers the team's display name (`teamLabel`) and, only when
  the request carries `wantsOrganizationName: true`, the organisation's
  (`organizationName`), read live as the pairing claim reads it (UOA for a
  bound organisation) and never stored. Earlier daemons parse the answer
  strictly, so it never goes to one that did not ask; a name that cannot be
  read now is left out, and the daemon reads it from its pairing claim rather
  than naming a folder from a guess.
- The handshake is the only path that creates the row. A handshake on a
  `disabled` row asks again (`requested`); a row whose owner or team no longer
  matches the pairing (the computer was paired again) starts over as
  `requested` without the old authority.
- Until confirmed, every other sync route answers
  `EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED`.
- Every request re-prepares the captured authority live
  (`prepareActorHumanAuthority`). The captured context must name the row's
  owner, the executor's pairing owner, its organisation and the row's team;
  the executor's `pairingTeamId` (a local or UOA team id) must still resolve to
  that team. `denied`, or any mismatch, moves the row to
  `needs_reauthorization` (`EXECUTOR_FOLDER_SYNC_REAUTHORIZE`, one alert);
  `unavailable` answers `EXECUTOR_FOLDER_SYNC_UNAVAILABLE` and the daemon
  retries. Nothing is decided from persisted membership.
- Only the owner sees file names (conflicts, held deletes) and manages the
  sync. Organisation owners and admins see the status and may turn it off
  (`FolderSyncStatusResponse.canManage` / `canDisable`). Anyone outside the
  computer's team gets `NOT_FOUND`, as for a computer that does not exist.

Row statuses (`ExecutorFolderSync.status`): `requested` → `live` ⇄ `paused`;
any → `disabled` (authority dropped; the daemon stops and leaves its files) and
`needs_reauthorization` (cleared only by the owner's reauthorize). `paused`
refuses reads (snapshot, changes, downloads) and writes alike with
`EXECUTOR_FOLDER_SYNC_PAUSED`, so a pause stops downloads as promptly as
uploads; the handshake and the report still answer, which is how the daemon
learns of the resume. A long-poll in progress re-reads the row at each
fallback poll (5 s) and answers `PAUSED` (or `DISABLED`, …) when it is no
longer `live`, so an idle daemon learns within seconds rather than at its next
write or ten-minute report. Each
person transition is one conditional update on the status it starts from, so a
stale screen answers `EXECUTOR_FOLDER_SYNC_STATE_INVALID`.

## What is mirrored

Spaces are `readableKnowledgeSpaceWhere` for the owner, filtered by
`isSpaceInViewerTeam` and `canReadSpace` (the team before every grant), then:

| Space | Mirrored | Wire |
|---|---|---|
| Project and organisation spaces the owner can read | yes | `SyncSpace` |
| The owner's personal space | yes, as `<team folder>/My Documents/` (rule 8) | `SyncSpace.personal = true` |
| Agent homes and agent-private spaces | no | `excludedSpaces`, `agent_private_space` |
| `sensitive` and `restricted` tiers | yes, like any other space the owner can read; `SyncSpace.sensitivity` is `sensitive` for both | `SyncSpace` |

Syncing means syncing all of it: there is no per-space, per-tier or
per-document choice, and no organisation or team lock. The retired
`includeSensitive` choice and its `folderSync.includeSensitive` lock were
removed (migration `20261108180000_executor_owner_pause_and_full_folder_sync`
deleted the stored lock rows); the `include_sensitive` column stays unread
only because dropping it is deploy-incompatible, and `restricted_space` and
`sensitive_excluded` stay in the wire's skip vocabulary unsent.

Pages inside a mirrored space are left out when archived or deleted and when
private to an agent. A page is readable when every version's
disclosure basis is satisfied (`readableKnowledgePageFromVersions`); otherwise
its released published body is mirrored read-only (`readOnlyReason:
published`); otherwise the page is absent — not listed, not counted, never
named. Pages the owner reaches only through a per-page share are absent in v1.
Excluded spaces travel as ids and a reason, never names.

A page with no bytes to put on disk yet (no version, unreadable stored bytes,
a workbook that cannot be rendered) is described with `head: null` and
`notSyncedReason: no_content_yet`. It is never described as gone, which would
send the computer's copy to the trash. A new spreadsheet has no version when it
is created; the worker's idle sweep takes its first one within a sweep tick
(about a minute), and its journal row brings the file to the mirror
([spreadsheets](spreadsheets.md#versions-compaction-and-the-sweeps)). The
mirror of any spreadsheet is its latest version, rendered on each download, so
live edits reach the disk when the next version is taken, not before.

### Kind mapping

| Page kind | On disk | Server → local | Local → server | `fidelity` | Read-only |
|---|---|---|---|---|---|
| `folder` | directory | mkdir | `create_page` (`kind: folder`) | `exact` | if the space is |
| `file` | the stored bytes | stream, verify SHA-256 | upload session (`new_version` / `new_page`) | `exact` | if not writable |
| `document` | `<title>.md`, rendered server-side | download the rendering | `write_document` / `create_page` (`kind: document`) | `exact` or `lossy` | `lossy` always (`document_formatting`) |
| `spreadsheet` | `<title>.xlsx` rendition of the version | download the rendition | never (v1) | `oneway` | always (`spreadsheet`) |

`SyncPage` enforces the combinations: a folder has no head and is `exact`;
exactly spreadsheets are `oneway`; a `lossy` page is a document, read-only for
`document_formatting`; a read-only page names its `readOnlyReason`
(`document_formatting`, `spreadsheet`, `published`, `no_write_access`).

`head.contentHash` is the hash of the exact bytes the download route serves
for that version: the Markdown rendition of a document, the canonical xlsx of
a spreadsheet version (memoised per version), a file's stored bytes (its
`sourceContentHash` when Nessie keeps one, otherwise `Attachment.storedSha256`).
Stored bytes never change, so their digest is kept beside them: a sync upload
writes the digest the store computed while writing the bytes, and any other
file is hashed once, the first time a snapshot or change pull describes it
outside a write transaction, and kept (`updateMany … where storedSha256 is
null`, so two replicas hashing at once agree). There is no blocking backfill
and no per-replica cache: a restart or a new replica reads the column, and a
large team's first snapshot after the column shipped reads each file once,
ever. A describe made inside a write transaction hashes an unkept file
without keeping it, because the row lock would come after the journal lock
(see "The change journal"). Images are re-encoded on upload when the
organisation strips metadata, so the stored bytes can differ from the sent
ones; the client always takes the server's head as its new base. When the
head it gets back differs from what it sent (a re-encoded photo without its
EXIF/GPS, Markdown whose front matter, footnotes or raw HTML came back
rewritten), the file is replaced by Nessie's bytes only after the sent bytes
are copied to the local trash (Deleted files, 30 days): the original is never
lost, but the synced file is Nessie's version.

### Documents as Markdown

`documentRendition` (`@nessie/knowledge` `sync-projection/`) writes a
document body as CommonMark + GFM in one fixed style: ATX headings, `-`
bullets, `**bold**`, `*italic*`, `~~strike~~`, fenced code, pipe tables, `[ ]`
/ `[x]` for the editor's `☐` / `☑` glyphs; LF, no BOM, one trailing newline,
zero bytes for an empty page. `markdownToDocumentHtml` is the reverse and is
total: anything the editor cannot hold becomes text (C27).

Fidelity is decided per version against one normaliser, `normalizeHtml`,
which reads HTML the way the editor's TipTap schema does
(`sync-projection/document-model.ts` lists every rule: whitespace collapse,
transparent unknown containers, marks as a set in editor rank order, editor
presentation such as link `target`/`rel` and table wrappers ignored):

    exact ⇔ normalizeHtml(markdownToHtml(htmlToMarkdown(H))) === normalizeHtml(H)
            and H holds nothing Markdown cannot carry

Wikilinks, widget embeds, note anchors and non-text elements are lossy
explicitly; `round_trip_mismatch` covers the rest (underline, merged or
header-column cells, a table without a header row, …). A lossy page is a
read-only mirror and a local edit of it is quarantined (R1).

After `write_document`, the stored body is `markdownToDocumentHtml(markdown)`,
whose rendition can differ from the uploaded bytes (`_em_` → `*em*`, `*` →
`-`, setext → ATX). The answer's `head.contentHash` is the new rendition's
hash; the client rewrites the file with the server's rendering only while the
file is still what it uploaded. That is how the sides converge without an
upload loop.

### Package directories

macOS package directories (`.pages`, `.numbers`, `.sketch`) sync as ordinary
folders of files. Their internal consistency is not coordinated.

## Path mapping

`executor/src/folder-sync/path-mapping.ts` is a pure function of the manifest,
so every computer and every pass computes the same tree. Disk layout:
`<root>/<Team folder>/<Space dir>/<page tree…>`. Paths on the wire are
`FolderSyncRelPath`: relative to the team folder, forward slashes, no empty,
`.` or `..` segment, at most 900 UTF-8 bytes, segments at most 200
(`FOLDER_SYNC_PATH_LIMITS`).

1. A title becomes a name by NFC, dropping control characters, replacing
   `<>:"/\|?*` with `_`, trimming trailing dots and spaces, prefixing `_` to a
   Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`9`, `LPT1`–`9`) and
   turning a leading `.` into `_.` (hidden names are ignored). An empty result
   is `_`.
2. Extensions: `.md` for documents, `.xlsx` for spreadsheets, none for folders,
   the head's extension for files (appended unless the title already ends with
   it).
3. Siblings compare case-insensitively after NFC on every platform, folded
   through upper case as NTFS and APFS compare (`nameKey`), so final and medial
   sigma, the long s, dotless i and the micro sign collide with their twins. In
   `(createdAt, id)` order the oldest keeps the plain name and later ones take
   ` (2)`, ` (3)`, … — the suffix belongs to the mapping, not the title.
4. A name over its budget keeps as much of its base as fits, then
   `~<first 6 hex of the page id>`, the sibling suffix and the extension. Each
   segment is capped at 200 bytes and at what is left of the 900-byte path, so
   the deepest segment absorbs a long path first.
5. Space directories are siblings under the team folder; the personal space is
   `My Documents` and sorts first, the rest by id.
6. A page that cannot fit a tagged stub, or whose parent is not a mapped
   folder, is unmappable with its subtree; it never blocks the rest (C20) and
   `sync verify` reports it as `missing`.
7. Reverse mapping (`titleForLocalName`): a document drops `.md`, a
   spreadsheet `.xlsx`, a file keeps its whole name; a ` (N)`, `~` tag or `_.`
   prefix is kept literally. Renaming `Report (2).md` to `Report.md` asks for
   the title `Report`, which Nessie accepts (duplicate titles are legal) and
   the mapping re-suffixes.
8. Several teams share one main folder, each in its own team folder
   `<Organisation>/<Team>` (`team-folder.ts`): the organisation's and the
   team's display names, each cleaned like any folder. A new team folder never
   is, holds or sits inside another sync's team folder on this computer
   (`foldersOverlap`, names compared as siblings are). On a clash the executor
   id's short tag goes on the team segment; when the clash is the organisation
   folder itself (an older sync's one-segment `<Team>` folder of that name), on
   the organisation segment; then on both. The folder is named once, when the
   engine first syncs, from the handshake's `teamLabel` and `organizationName`
   (or the pairing claim's organisation when the handshake has none), and then
   fixed. A sync named before this layout keeps its one-segment `<Team>`
   folder.
9. A mapped name the ignore rules below would match (`x.tmp`, `~$deck.docx`,
   `Thumbs.db`) is escaped so the folder syncs it: a leading `_`, or a
   trailing `_` after the extension when the extension is the reason
   (`x.tmp_`), or after the name for a folder.
10. The index remembers the directory that last held each space
    (`spaceDirs`; an older index has none), so a renamed space with nothing
    tracked in it is still renamed, and a lost one's empty directory goes to
    the trash.

Ignored names (`ignore.ts`), never picked up from disk: `.DS_Store`,
`Thumbs.db`, `desktop.ini`, `~$*`, `*.tmp`, `*.temp`, `*.part`,
`*.crdownload`, `*.swp`, `*.swo`, `#*#`, every name starting with `.` (which
covers `.nessie-sync*`, `.~lock.*#`, `.#*`, `.*.sw?`), and R1's
`(your edit – not synced – …)` copies. Nothing below an ignored directory
syncs. Links (symlinks, junctions, reparse points) are never followed or
synced and are listed once (`link_not_synced`, C17); hard links are ordinary
files.

## The change journal

`KnowledgeChangeJournal` (`knowledge_change_journal`) holds one row per
canonical write, inserted in the writer's own transaction by
`recordKnowledgeChange` / `recordKnowledgeChanges`.

- Within a space, `seq` order is commit order: the writer takes
  `pg_advisory_xact_lock(hashtext(spaceId), hashtext('knowledge_change_journal'))`
  immediately before the insert, as the transaction's last lock, and holds it
  to commit. A multi-row write locks its spaces in id order.
- Readers keep one cursor per space (`FolderSyncCursors`), never a global one,
  and never derive a cursor from another space's rows.
- A row's `spaceId` is the page's space after the change; a cross-space move is
  one `page_moved` row in the destination. `page_archived` and `page_restored`
  name the root of the subtree they changed. Every path that brings a page
  back into view journals `page_restored`: `restoreArchivedPage`, and
  DeepWater's `restoreDeepWaterReportPage` for a deleted report page or an
  archive with no recorded operation.
- `page_renamed` covers every row-only change (title, visibility, sensitivity,
  metadata) and carries the new revision; a no-op autosave writes nothing.
  Spreadsheet live-op commits bump the revision without a row, so a sync move
  or archive of a spreadsheet may 409 and replan.
- `space_updated`, `space_archived` and `access_changed` carry no page and set
  `spacesChanged`, which sends the client to a snapshot.
- On the wire the actor is withheld except `actorExecutorId`, the echo key a
  client uses to skip its own writes.
- Each insert sends one `pg_notify` per space on `nessie_knowledge_change`
  (`{organizationId, spaceId, seq}`) at commit. The row is the truth; a
  missed notification costs latency only.
- Rows older than 31 days are pruned: the archived bytes' 30 days plus a
  day (`FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS`), see Retention. One global floor
  (`knowledge_change_journal_floor`) records the highest pruned `seq`; a
  cursor below it is expired and comes back in `cursorExpired`, and the client
  snapshots that space.

A snapshot answers with cursors read *before* it lists anything
(`readKnowledgeChangeCursors`), the same on every page, so changes pulled from
them replay whatever happened while it was paged. Its paging cursor carries
them and a digest of the mirrored space set; a space-set change, a cursor
below the floor, or a paging cursor older than 6 hours answers
`EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED` and the snapshot restarts. A changes
answer describes every page its rows name: each is in `pages` (readable now,
as the owner) or in `gonePageIds`. A row about a page the owner may not read
there (agent-private, undisclosed) keeps
only the page id, and the version id a version row needs — never a title or a
parent.

Not journaled yet: hard-delete rollbacks in
`api/src/routes/knowledge-archives.ts` and `knowledge-base-file-extract.ts`,
and agent ownership changes in `packages/team-admin`. A snapshot (every sixth
full reconcile) corrects anything they leave behind.

## Lock order

Every sync mutation takes its locks in this order and never takes one after
the journal lock:

1. The operation receipt claim: `INSERT … ON CONFLICT DO NOTHING RETURNING` on
   `executor_folder_sync_operations`, the transaction's first statement. An
   upload completion first locks its session row `FOR UPDATE`.
2. The canonical writer's own locks, which sync calls rather than
   pre-empting: `lockNativePage` for content; `movePage` locks the page, then
   the space's tree (`lockKnowledgeTreeMoves`); `archivePage` and
   `restoreArchivedPage` lock the subtree's pages in id order, then the tree.
   Sync never takes the tree lock before calling these writers.
3. Lifecycle, ancestry and the revision CAS, under those locks.
4. `FileService` work. Upload bytes are stored before the write transaction
   opens; a refusal inside it frees them again (`onlyUnreferenced`).
5. `recordKnowledgeChange`, last.

Write transactions run with a 60 s budget (`writeTransaction`). A
document write locks the page itself before deciding its outcome by hash.

## Operation receipts

`write_document`, a `new_version` upload (in its intent), `move` and
`archive` carry an `operationKey`. The daemon derives it from the operation,
the page, the base revision and the content or target (`operationKeyFor`), so
a retry from the pending journal and a fresh plan of the same write both reuse
it, and a lost response replays instead of conflicting. A write at a new base
revision is a new key. Creates are keyed by `pageKey` (the existing
`KnowledgePageCreationReceipt`) and upload sessions by `sessionKey`, which for
a new version includes the operation key and for a new page its page key, so a
write planned again never resumes the old session. The schema leaves the key optional on
three bodies only so earlier bodies parse; the server refuses a write without
one (`EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID`).

After the signature, the epoch and the owner's live authority — so a replay
is only revealed to an authorised caller — the server looks the receipt up
first, before the CAS and before an upload session must exist:

- unknown key: the write runs, claims the key in its own transaction and
  settles the answer there; a refused write rolls the claim back, so only
  effects are receipted;
- same key, same digest: the original answer, `outcome` included, even if the
  page has moved on since;
- same key, different digest: 409 `EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH`.

The digest covers the body without `signature`, `connectionEpoch` and
`observedAt`; for an upload, the intent with the session's `digest` and
`byteLength`. A move that also renames runs as two receipted steps: the rename
stores `{ pending: renamed, revision }` and the move continues from that
revision, so a retry after a crash between them resumes. `upload_complete`
answers from its completed session (kept 7 days) or from the intent's
receipt, so a complete retried after the session expired never writes twice.
Receipts are kept 7 days; an older key with no row is a fresh request that
fails its own CAS.

## Write outcomes and conflicts on the wire

Every write answers `FolderSyncPageResponse`: the page as it now is and an
`outcome`, decided by hash on the server before anything is stored.

| `outcome` | When | Client does |
|---|---|---|
| `written` | A new version, a rename or a move was stored | base ← the answer's head; `synced` after a matching re-hash |
| `already_current` | The bytes equal the head's; nothing stored | base ← the head; `synced` after a matching re-hash |
| `remote_only` | The bytes equal the base's while the head moved on; nothing stored, no 409 | download the head; `preserved` until it is installed |
| `created` | `create_page`, or a `new_page` upload | base ← the new page's head |

For a document, "the bytes" are compared both as the submitted Markdown and as
its normalised body, so a re-rendered Markdown of the same content is
`already_current`.

A 409 `EXECUTOR_FOLDER_SYNC_CONFLICT` carries `details.page` (the head that
won) and `details.reason`:

| `reason` | Meaning | Client does |
|---|---|---|
| `base_unknown` | `baseVersionId` is not a version of this page (collapsed, or never was) | keep the bytes, take R2 |
| `head_changed` | A content or placement write moved the revision on | replan; when the head version is still the base's, apply the placement locally and resend the same bytes at the new revision |
| `lifecycle_changed` | An archive, restore or publish moved the revision on (read from the page's journal rows) | replan |
| `subtree_changed` | An archive's descendant count, ids or revisions differ from the observed plan, or a new child was not locked | replan; the brake rules are unchanged |

An archive binds its descendants with required `descendantHash`: SHA-256 of
the canonical JSON array of `[pageId, revision]` pairs, sorted by page id,
prefixed `sha256:`. It excludes the root (guarded by `baseRevision`) and pages
already archived. The plan journals this hash with the operation; replay never
recomputes it from a newer manifest. The server compares it while holding all
subtree page locks and the tree lock, before archiving anything. A child edit
after the pull therefore wins over the old folder delete even when the root
revision and descendant count did not change.

An archive takes only pages the mirror shows: if any live page under it is
one the computer was never shown (agent-private, undisclosed), the whole
archive is refused
`EXECUTOR_FOLDER_SYNC_READ_ONLY` and the daemon restores the folder (R1); a
`descendantCount` is required on every archive. A move or archive of a page
read-only on the computer is refused the same way.

An archived or deleted page answers `EXECUTOR_FOLDER_SYNC_NOT_FOUND`; sync
never recreates a page implicitly — the client keeps its edit as a new page
(C2). A cycle (a folder moved below itself) is `head_changed`.

`archivePage`, `movePage`, `publishPage` and `restoreArchivedPage` all bump
the revision of every page they touch, so one CAS counter guards content,
placement and lifecycle. Publishing the same current head again is a no-op
at its current revision; an older revision still conflicts. A sync archive
stamps `archivedAt` and one
`archiveOperationId` on the whole subtree without purging its bytes;
`restoreArchivedPage` restores only rows carrying that operation id.

## Reconciler

`reconcile()` is pure. It takes the index entries, the local scan, the remote
manifest, the held-delete decision and the merge bases it holds, and returns
`ReconcileAction`s. For each entry it classifies the local change
(`LocalChange`: same, modified, deleted, created, moved) and the remote change
(`RemoteChange`: same, modified, deleted, created, moved, access lost, read-only
now) against the entry's base, then applies the rules below. Every action
carries the base it was planned on (`ActionExpectation`); the runner re-checks
the local hash and the server revision and drops the action — and every later
action on the same page or path — back to planning on drift. Actions on one
page or path run in list order; downloads run three at a time and uploads two
when they touch different pages and paths.

- **Hash decides.** Equal size, mtime and file id is a cheap "unchanged";
  anything else is hashed. A save that keeps size and mtime but changes the
  file id is still found (C9/T05). L equal to the base never uploads.
- **Stability.** A local change is acted on only once the file has been still
  for 2 s (`FOLDER_SYNC_STABLE_MS`). A file is also unstable while an editor
  holds it (`heldByEditor`): a lock or temp sibling (`~$name`, `.~lock.name#`,
  `name.tmp`, `name.sb-*`) exists, or it is a SQLite database with a `-wal`,
  `-shm` or `-journal` sidecar.
- **Upload.** On Windows a file is opened with an exclusive share mode while it
  streams; a held file is `waiting` with backoff (1 s → 5 min) and reported
  as `file_in_use` after 5 minutes (C18). The upload hashes while it streams;
  a final hash that differs from the plan's is a torn read and replans.
- **Unreadable folders.** A directory access or I/O failure aborts the scan
  and the pass retries with backoff. Only a missing path is a deletion; an
  unreadable subtree is never treated as empty.
- **Download installation.** The target is checked after the install journal
  has flushed and immediately before replacement. A save during that flush
  refuses the install and retains both the target and the staged download.
- **Acknowledgement (A5).** On an answer the base becomes the submitted
  generation regardless of the file's current hash; the file is rescanned, so
  text typed during the upload stays `modified` against the new base (C30).
- **Echo suppression.** A journal row whose `actorExecutorId` is this executor
  and whose page matches the entry is already applied. A download's own write
  is recognised by path, size and hash, never by suppressing watcher events
  for a time window.
- **Merge (R3).** Exact documents and text files (`text/*`, or `md`,
  `markdown`, `txt`) up to 5 MiB are merged line-wise (diff3) when the base
  text is held locally in `bases/<pageId>`. Insertions at one anchor on both
  sides collide. Line endings, BOM and final newline merge as whole-file
  properties. It refuses binary (NUL), invalid UTF-8, mixed line endings in
  one input, over 5 MiB and more than 4,000 edits on a side; a refusal or any
  overlap is R2. A missing base is R2, never a fabricated ancestor. The base
  advances to the merged version only after the merged text is the file on
  disk. Change comments: `Synced from <computer>`, `Merged edits from
  <computer>`, with the computer's label from the handshake.
- **Open conflict (A4).** While an entry's conflict row is open, further local
  divergence of the canonical file is uploaded as new versions of the copy
  page, never as another copy. Once the row is resolved the next divergence is
  planned afresh (C31).
- **Local moves.** A path that disappears while an untracked path appears with
  the same file id is a move, not a delete and a create. A move to a folder in
  another space is never sent: the item is moved back and one
  `moved_to_other_space` row says files cannot move between spaces here and to
  move it in Nessie. The server refuses such a move anyway
  (`EXECUTOR_FOLDER_SYNC_READ_ONLY`, `details.reason: other_space`); the
  engine replans on that answer without marking the page read-only.
- **Snapshots never trash dirty work.** A page absent from a complete
  snapshot whose local file is dirty is C2, not a delete. Access loss is never
  a delete in Nessie.
- **Case-only renames.** When both sides rename an item to the same name in a
  different case, Nessie's spelling is taken here and no row is made; only a
  different name is `renamed_in_nessie`.
- **Nesting inversion.** When Nessie put a folder inside what is its own
  subfolder here, the subfolder is parked under a hidden
  `.nessie-sync-move-<tag>` name beside it, the folder moves out to its place,
  and the parked one moves in. The same sequence applies when the folders
  were separate locally and the new parent takes its child’s old path. All
  three legs are journaled before the first runs, so a crash finishes them.
- **Rename dependencies.** A conflicted copy or quarantined edit inside a
  moving folder waits until the folder reaches its new path. Cycles of two
  or more tracked names park their physical owners before installing their
  final names. A longer folder cycle moves its roots first and plans their
  children from the next scan. Every carried entry counts as touched, so an
  earlier scan cannot replace its identity with another folder's child. Space
  renames reserve every tracked space directory, including ones outside a
  scoped scan, and move its previous owner away before reusing a name.
- **Stopping.** Any stop code from any call of a pass (`DISABLED`, `PAUSED`,
  `REAUTHORIZE`, …) ends the pass with the server's status. When Nessie says
  the sync was turned off, the engine also turns its own switch off, so it
  does not ask again; only a person turning it on here asks Nessie again.
  An idle journal long-poll refused with a stop code wakes a pass immediately;
  the computer settles that status without waiting for the ten-minute scan.
- **Transient answers.** Any 429, like a network error or a 5xx, backs off
  (1 s → 5 min) and leaves the action pending rather than re-planning.

### Install journal

A download goes to `pending/<pageId>.<versionId>.part`, is verified against
its expected hash, then the target is `lstat`-ed and re-hashed immediately
before the rename (it must still equal what the plan saw, or be absent); an
`install` record `{ pageId, versionId, hash, relPath }` is flushed to
`journal.ndjson`; the `.part` is renamed into place (on Windows the old target
is renamed aside first and put back on failure); the entry is marked. The
mark hashes the file as it then is, never the hash just installed: a save
that landed after the rename stays a local change and uploads, and the merge
base is the verified version's bytes, not the file's (the same holds after a
write's answer). A
mismatch leaves the `.part` and replans (C1). A `.part` that is already
complete (an install refused after its fetch) goes straight to the hash
check instead of asking past its end; a longer one starts over. On restart, install records
whose bookkeeping never came are settled by hash, then every action left
pending is replayed with its original operation key, each re-checking what it
expects. The cursor is persisted in the same `index.json` write as the
manifest it implies.

Keep mine's replace (the canonical file taking the copy's bytes) is a
journaled `keepMine` action: the staged copy and the canonical file renamed
aside carry its action id, so a replay after a crash puts the canonical file
back and finishes the replace.

### Mass-delete brake

One pass that would archive more than `max(10, 20 %)` of the team's entries
(`FOLDER_SYNC_DELETE_BRAKE`), or any pass while a whole space folder or the
team folder is missing, holds every archive of that pass. Downloads, uploads
and every other action continue. The held set is named by its contents
(`batchId` is derived from the sorted page ids), so it keeps its id from pass
to pass. A person confirms or restores *that* batch — in the console, with
`sync confirm-held` / `restore-held`, or in Nessie (relayed in the report
answer only while the daemon still holds that batch). Confirmed archives carry
`heldDeleteBatchId`, which the server audits; restored files come back.
While deletes are held every pass walks the whole folder, never only a
watcher's or the journal's hinted subtree, so the held set (and a decision
sent for it) is never dropped, and the engine is not `up_to_date` until a
person decides. A missing root or marker is `root_missing`, not a delete of everything (C21).

## Conflict resolution

Rules, in priority order:

- **R1 Read-only wins.** A local edit to a page the owner cannot write is
  never uploaded. The edited bytes move to `<name> (your edit – not synced –
  <yyyy-mm-dd HHmm>).<ext>` beside the file (ignored by the scanner from then
  on), the mirror is restored, and a row says why. Something new created in a
  space the owner cannot write stays on disk and is never sent.
- **R2 Server is the arbiter.** When both sides changed, the server's head
  keeps the canonical path; the local version becomes a conflicted copy on
  disk, `<name> (conflicted copy – <computer label> – <yyyy-mm-dd HHmm>).<ext>`,
  and a sibling page of that name in Nessie. The computer label is the
  computer's name as Nessie shows it (the handshake's `computerLabel`, never
  the host name, so two computers on one host differ), cleaned like a title
  and cut to 64 bytes so the file's own name and extension survive. The name
  is allocated once at planning, checked against index and disk, stored in
  `openConflict.copyRelPath` and never renamed by a retry. The steps are local move, receipted create,
  head download, row — each journaled. Exception R3.
- **R3 Clean three-way merge for text.** See the merge rule above; the
  pre-merge local text stays in the local trash for 30 days.
- **R4 Edit beats delete.** The side that edited wins over the side that
  deleted; the content is restored or recreated and the other side is told.
- **R5 Deletes are soft.** Local → server is an archive that keeps file bytes
  30 days; server → local is a move to the local trash, kept 30 days.
- **R6 Names are structural.** Server wins the name; the local name is
  reported. A local move into another space's folder is put back
  (`moved_to_other_space`). A create–create at one path with different
  content is R2.
- **R7 Everything is told once.** Every row is one `ExecutorFolderSyncConflict`
  (unique per executor and `clientConflictId`), one alert to the owner, and one
  line in the console.

Copy-name stamps use the computer's local time. `clientConflictId` is a
stable id derived from the reason, the page, the path and a discriminator, so
a re-planned conflict upserts its row instead of adding one.

The row's kind follows from its reason (`FOLDER_SYNC_CONFLICT_REASON_KIND`):
`conflicted_copy` (R2, names its copy), `quarantined` (R1, names the copy
beside the file, or none when the edit went to the trash), `info`, and
`error`. The reason codes are a closed set (`FOLDER_SYNC_CONFLICT_REASONS`):

| Reason | Kind |
|---|---|
| `edited_on_both_sides`, `created_on_both_sides` | `conflicted_copy` |
| `read_only_document_formatting`, `read_only_spreadsheet`, `read_only_published`, `read_only_no_write_access`, `access_removed_edit_kept` | `quarantined` |
| `deleted_in_nessie_edit_kept`, `deleted_here_restored`, `folder_deleted_here_child_restored`, `folder_deleted_in_nessie_child_recreated`, `renamed_in_nessie`, `moved_to_other_space`, `type_changed`, `access_removed`, `link_not_synced` | `info` |
| `too_large`, `storage_full`, `file_in_use`, `name_not_supported` | `error` |

The admin and the console translate each one (`sync-reasons-words.js` in the
console), so a new code is a new translation in every locale.
The database reason constraint must accept the same vocabulary. The report
gate stores every wire reason and reads it back as the owner, including
`moved_to_other_space`, so a note cannot reject an entire status report.

### The conflict matrix

The *Row reason* column is `FOLDER_SYNC_CASE_REASONS`; an empty cell means the
case leaves no row. Every case and rule is a named test through the whole
engine against the fake server: C1–C9 and C24 in
`executor/test/folder-sync-matrix.test.ts`, C10–C23 in
`folder-sync-matrix-local.test.ts`, C25–C36 and A1 in
`folder-sync-matrix-receipts.test.ts`, R1–R7 in
`folder-sync-matrix-rules.test.ts`.

| # | Case | Resolution | Row reason |
|---|---|---|---|
| C1 | Same file edited on both sides | R3 if text and clean; else R2. The losing upload's 409 carries the head. | `edited_on_both_sides` |
| C2 | Edited locally, deleted in Nessie | R4: a new page at the same path with the local content; the old page stays archived | `deleted_in_nessie_edit_kept` |
| C3 | Edited in Nessie, deleted locally | R4: re-download the head; the local delete is not propagated | `deleted_here_restored` |
| C4 | Renamed or moved differently on both sides | R6: the local file follows Nessie's name | `renamed_in_nessie` |
| C5 | Folder deleted on one side, a child edited on the other | Restore the folder and that child (locally, or as new pages); untouched siblings follow the delete through the brake. A second computer adopts the folder the first recreated | `folder_deleted_here_child_restored`, `folder_deleted_in_nessie_child_recreated` |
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
| C19 | Disk full | Downloads pause; engine state `disk_full`, retried; one alert | |
| C20 | Path too long or illegal name | Mapping truncates; an unmappable name never blocks the rest | `name_not_supported` |
| C21 | Sync folder deleted or moved | Engine state `root_missing`; no deletes propagate; choosing the moved folder (marker intact) resumes | |
| C22 | Pointing sync at a non-empty folder | The console asks first (`confirm_existing_files`). The count leaves out other teams' folders in it — their team folders and any folder holding another sync's marker — which are never this team's new files | |
| C23 | Mass delete | Held deletes, confirmed or restored by a person | |
| C24 | Two computers both offline-edit one file | C1 on whichever reconnects second | `edited_on_both_sides` |
| C25 | Page moved across spaces in Nessie | Local move; a pending local edit goes with it | |
| C26 | Space renamed | Local directory rename; pending edits re-pathed, not re-uploaded | |
| C27 | Markdown the editor cannot hold | Markdown → HTML is total; nothing refused | |
| C28 | Committed save whose response was lost | The retry carries the same `operationKey` and gets the original answer; no copy | |
| C29 | Retry after the upload session expired | `upload_complete` answers from the completed session or the receipt; nothing is written twice | |
| C30 | Typing continues during an upload | The base moves to the uploaded generation; the file stays `modified` and uploads again | |
| C31 | Autosave after the conflict row was resolved | Planned afresh, never appended to the old copy; a late save against the resolved copy fails its own base and replans | |
| C32 | Resolution racing a newly advanced copy or an unscanned canonical save | Keep mine / Keep Nessie's applies only while `occurredAt`, the head version, copy hash and last-scanned canonical bytes match; otherwise the row is re-reported `open` with a new `occurredAt` | `edited_on_both_sides` |
| C33 | Three writers, one base | The CAS admits the first; identical bytes answer `already_current`; a differing later writer is C1 | |
| C34 | Archived-bytes purge racing reference creation | The purge takes `lockNativePage` and re-checks; `upload_complete` holds its session row `FOR UPDATE`; neither frees what the other references | |
| C35 | Delete, restore, then an old edit | The restore moved the revision on, so the old edit gets 409 `lifecycle_changed` and replans | |
| C36 | No-op save from an old base, or from head | `remote_only` (download the head) or `already_current`; no version, no 409 | |

### Honest status

- An entry is `synced` only after a write answered `written`, `created` or
  `already_current` and the file re-hashes to what was sent. It is
  `preserved` when its bytes are safe in Nessie but are not the shared
  version: a conflicted copy holds them, or the write answered `remote_only`.
  A `preserved` entry is not pending; its conflicted-copy row counts in
  `openConflicts`.
- The engine reports `up_to_date` only when `folderSyncCountsAreSettled`
  holds: `pendingUploads + pendingDownloads + waiting = 0`,
  `openConflicts = 0`, `errors = 0` and `heldDeletes = 0`. Otherwise it is
  `syncing` (work pending) or `needs_attention` (open conflicts, errors or held
  deletions, nothing pending). The console derives its status line from the counts the same way, whatever the engine last called
  its state, and the admin's Sync tab derives it from the report's `counts`,
  never from a 2xx.
- Engine states, most decisive first: `off`, `not_private`, `paused`,
  `needs_reauthorization`, `waiting_for_confirmation`, `offline`,
  `root_missing`, `disk_full`, `starting`, then the counts.

### Guarded resolution

A Keep mine or Keep Nessie's choice acts on the row as the person saw it. The
row carries `occurredAt` (its version: every re-report sets a new one),
`headVersionId` (Nessie's head it was decided against, null when the page had
none) and `copy.contentHash` (the copy's bytes when reported). The person
route takes `expectedOccurredAt` and sets `resolving` only when it matches the
row, otherwise it answers 409 `EXECUTOR_FOLDER_SYNC_STATE_INVALID` and the
screen reloads. The report answer relays it as
`resolveConflicts[].expectedOccurredAt`; the daemon applies the choice only
while `occurredAt`, the head version, copy hash and last-scanned canonical
bytes all still match, and
otherwise re-reports the row as `open` with a new `occurredAt`. A choice
stays `resolving` in Nessie, and is relayed in every report answer, until the
daemon reports the row resolved, so a lost answer loses nothing; the pass that
receives a choice asks for another to carry it out. A console choice is
queued in `requests/` and applied the same way on the next pass.

Applying a choice only changes local files; the next pass carries it to Nessie
the ordinary way — a trashed copy archives its page, a canonical file holding
the copy's bytes uploads. `dismiss` closes the row and leaves both copies
("Keep both" in the console). Keep Nessie's never sends the edits the copy
already holds.

## Health and alerts

The row owns the way its owner finds out sync stopped
([capability health alerts](capability-health-alerts.md)). Health reasons:
`needs_reauthorization`, `root_missing`, `disk_full`, `held_deletes`,
`engine_error`. Every transition bumps `healthRevision` through one
conditional UPDATE carrying the revision it read, and writes at most one
`executor_folder_sync` `UserAlert` keyed `folder-sync-health:<executor>:<revision>`;
a transition to healthy rings nothing. Reports move `root_missing`,
`disk_full` and `held_deletes` in both directions as the engine's facts
change; `needs_reauthorization` is cleared only by the owner's reauthorize.
Each new conflict row rings the owner once, keyed
`folder-sync-conflict:<row id>`; the same row with the same `occurredAt`
changes nothing, and a new `occurredAt` reopens it without a second alert.

The heartbeat carries the small `FolderSyncHeartbeatSummary` while the switch
is on, stored as `heartbeatSummary` on an existing row only, so Nessie's
status is live between reports.

**The bell.** `executor_folder_sync` rows surface to the computer's pairing
owner only (`packages/db/src/user-alerts.ts`), and only while the computer is
private, not removed, still theirs and its sync not `disabled`, in the team
the sync belongs to. A health row surfaces while the row still has a
`healthReason`; a conflict row while the computer has any open conflict
(Prisma cannot join the row's `conflictId` from metadata, so it is "any",
not "this one"). Reauthorizing or deciding stops the row surfacing with
nothing to delete; removing the computer cascades it away. The bell line
(`ExecutorFolderSyncAlertSummary`: `{ type: health, reason }` or
`{ type: conflict }`) names neither the computer nor a file, because it can
reach a lock screen; it opens `/admin/computers/<executorId>?tab=sync`.

## Person routes and Nessie's surfaces

`api/src/routes/executor-folder-sync.ts`, session-authenticated, each a thin
wrapper over `folder-sync-person.ts`, which decides who may do what:

| Route | Who | Does |
|---|---|---|
| `GET /api/executors/:executorId/folder-sync` | owner; org owner or admin | `FolderSyncStatusResponse`; file names (conflicts, held deletes) for the owner only; `?conflictsCursor=` pages open and resolving rows, 50 at a time |
| `POST …/confirm` `{}` | owner, with the computer's team selected | `requested` → `live`, capturing the owner's `AuthorizedActionContext`; one press, nothing to choose (an older admin's `includeSensitive` is accepted and ignored) |
| `POST …/pause`, `…/resume` | owner | `live` ⇄ `paused` |
| `POST …/disable` | owner; org owner or admin | any but `disabled` → `disabled`; authority dropped, health cleared |
| `POST …/reauthorize` | owner, team selected | re-captures authority; clears `needs_reauthorization` |
| `POST …/held-deletes/confirm`, `…/held-deletes/restore` `{ batchId }` | owner | records the decision for that batch; `HELD_DELETES_CHANGED` when the batch moved on |
| `POST …/conflicts/:conflictId/resolve` `{ resolution, expectedOccurredAt }` | owner | `dismiss` closes the row; `keep_mine`/`keep_nessie` mark it `resolving` for the daemon |
| `GET /api/executors/folder-sync` | anyone | the caller's own computers with a sync in the selected team: name, status, open conflicts |

Anyone else, or a computer outside the selected team, gets `NOT_FOUND`; a
non-owner who may see the computer gets `OWNER_ONLY` for owner actions; a
stale screen gets `STATE_INVALID` and reads again. Confirm, pause, resume,
disable and reauthorize are audited as the person
(`executor.folder_sync.confirmed|paused|resumed|disabled|reauthorized`).

**Realtime.** Every person change, and every daemon handshake and report,
publishes `executor.folder_sync` (`FolderSyncRealtimeUpdate`: `executorId`,
`status`, `openConflicts` — no file, no folder) to the owner's sockets in the
sync's team, so their Sync tab and the Documents chip read again without
polling. Announcing never fails the call. An organisation administrator who
is not the owner gets no frame and sees changes on their next read.

Document writes also use the shared knowledge-directory events. When a
document's version or released-view identity changes, its cached body and
history are invalidated; an open document updates and a later reopening
fetches the new contents. Metadata-only changes preserve the cached body.

**The Sync tab** (Computers › computer › Sync, `ComputerSyncTab.tsx`) is the
home. It is hidden on a shared computer, and from an administrator who is not
the owner until the computer has asked. The owner sees the state pill, the
folder's name, counts, the allow step — one press, reached in one click from
the computer's own "Allow in Nessie" link (`manageUrl`) — with its disclosure
(every document they can read, sensitive and restricted ones included, stored
unencrypted on that computer's disk), Pause/Resume, Reauthorize, held
deletions (Put the files back, Delete in Nessie too), the rows in two groups
(`syncConflictGroups`) — "Needs your decision" holds only conflicted copies,
with Keep mine and Keep Nessie's; "Notes from sync" holds every other row
(quarantined edits, closed spaces, refused moves, errors), each with Dismiss —
with Open document where a row names a page, and Turn off. The not-synced line
counts items, not documents: excluded spaces, pages with nothing to copy yet
and links are all in `counts.notSynced`. An administrator sees the state and Turn off,
never a file name. The state is `computerSyncState`, derived from the report's
counts as under Honest status; the tab's badge counts open conflicts.

**Doorways.** The computer's Overview leads with a notice, to the owner,
while a request waits, linking to the Sync tab. The Documents strip
(`FinderStatusBar`) carries `FolderSyncChip`, the reader's own computers in
this team in priority order: a request waiting (Allow), then a sync that needs
them (reauthorization, error, open conflicts), then "Synced to …", then
paused. The Computers list marks a live-syncing computer with the `refresh`
icon. The bell row is the fourth doorway.

## Local state

Everything lives in `<stateDir>/folder-sync/`, owner-only, never inside the
person's folder:

| Path | Holds |
|---|---|
| `config.json` | `{ version, root, rootRealPath, enabled, paused, includeSensitive, syncId, teamFolder }` (`includeSensitive` is retired; the server ignores it). `teamFolder` is the team folder under `root`, forward slashes: `<Organisation>/<Team>`, or one `<Team>` segment for an older sync; null until named. Not in the executor descriptor, so turning sync on or off is never a policy revision |
| `index.json` | Entries, the server manifest, the per-space cursors, each space's last directory (`spaceDirs`), conflict ids already told, merge bases held, actions started but not finished, and the last journal sequence folded in. Written whole and atomically |
| `journal.ndjson` | One record per line, flushed before the side effect it announces; replayed at start and folded into the index |
| `bases/<pageId>` | The base text of a mergeable entry (A7), replaced when its base advances |
| `pending/` | In-flight downloads, `<pageId>.<versionId>.part` |
| `trash/<yyyy-mm-dd>/<relPath>` | Local recycle copies, kept 30 days; `trash/.entries/` holds one record per trashed item for **Deleted files** |
| `status.json`, `conflicts.json` | What the engine last decided and its rows, for `sync status` and the console. `status.json` keeps the team's and organisation's names as last learned (`teamLabel`, `organizationName`; the pairing claim is read once per start, and hourly while a name is unknown), so the console's state can carry `teamFolder` — where this team's files go under the chosen or suggested main folder, named or still to be named — before the first pass |
| `requests/` | Console choices (resolutions, held-delete decisions) waiting for the engine, one file each |

The folder's identity is a marker file in the root, `<root>/.nessie-sync-<executorId>`
(`{ syncId, executorId, teamFolder, createdAt }`), one per executor so several
teams share one root. A marker whose `teamFolder` is not one or two cleaned
names is not one the engine wrote and is ignored. A missing marker or a root
whose real path changed is `root_missing`; choosing a folder that carries
this executor's marker resumes; a fresh folder gets a new `syncId`.

The suggested main folder (`main-folder.ts`) is the folder another team on
this computer already syncs into — the earliest by its marker's `createdAt`,
found from the other teams' state folders — else `~/Documents/Nessie`. Every
team's Documents tab and `sync on` without a folder offer it, so several teams
share one main folder by default.

The root rule (`syncRootRefusal`): absolute; an existing directory the
account can write; not a link; not inside, equal to or containing any
workspace folder or the agents' `~/Nessie`; nowhere near the executor's state;
not inside another sync's team folder on this computer
(`root_inside_other_sync`, found from the markers beside and above the root,
whose team folders are one or two segments under their own root).
Independently, a scan never walks into a directory that holds a sync marker:
another team's mirror there is that team's, never this team's new files.
`~/Documents/Nessie` is created on first use when it is the chosen default;
any other root must exist. The mirror is never added to `workspaceFolders`:
agents reach documents through the knowledge tools under disclosure rules, and
a second path to the same bytes would bypass them.

## Watching and timing

`fs.watch` with `recursive` on Windows and macOS only schedules a scan of the
touched subtree; Linux runs on the periodic reconcile alone. One pass runs at
a time. After a pass that changed something another runs at once; otherwise
the loop waits for a watcher hint, news from the 25 s journal long-poll, a
file settling (2 s), or the 10-minute full reconcile, every sixth of which
takes a full snapshot. A watcher error or overflow asks for a full rescan.
Failures back off from 1 s to 5 minutes. The server's long-poll wakes on the
journal notification for a mirrored space, a listener reconnect or a 5 s
fallback poll, which also ends the wait when the sync is no longer `live`.
The wait ends early only when the daemon hangs up (the response closes before
it is written). After a wait the answer is read afresh: the row's status, the
owner's live authority and the mirrored spaces, so access lost during the
wait is never answered with what was readable before it.

## Security and disclosure

- Confinement: every local path is resolved from the team folder and a mapped
  relative path; `..`, absolute segments, NUL and any segment that resolves
  through a link are refused; Windows I/O uses `\\?\` paths; removals are moves
  into the owner-only trash.
- The machine key signs every call under `nessie.executor.daemon.sync.v1`;
  admission order is signature, connection lock, epoch and freshness, private
  computer, per-executor rate, row status, live authority, viewer.
- Team boundary: the executor's paired team is the selected team for every
  viewer; nothing from another team is listed, per
  [the team model](team-model.md#the-team-is-the-data-boundary).
- What the disk copy may hold is set out in
  [disclosure boundaries](disclosure-boundaries.md#folder-sync-disk-mirror).
  The documents are stored unencrypted under the OS account; the confirm step
  in Nessie must say so.
- Accounting: every byte uploaded or served is the owner's
  (`systemComponent: executor.folder_sync`); see
  [file storage](file-storage.md#folder-sync-multipart-uploads).
- Audit: `executor.folder_sync.requested` at the handshake, the person's
  transitions as above, and every sync write under the existing
  `kb.page.created|updated|moved|archived` actions with
  `metadata: { via: 'folder_sync', executorId }`. An archive is audited once,
  when it is applied — a receipt replay is not audited again — and names
  `heldDeleteBatchId` only when the owner confirmed that batch in Nessie; a
  batch the daemon names that Nessie did not record (confirmed on the
  computer) is audited as `heldDeleteDecidedOnComputer: true`.
- Rate limits: per IP before parsing, `executorSyncIp` (300/min) for the JSON
  routes, `executorSyncDownloadIp` (1,200/min) for downloads and
  `executorSyncBytesIp` (120/min) for upload parts; per executor after the
  signature, 600 calls/min, 600 downloads/min (a window of their own) and 60
  parts/min. An initial sync is one download per file, so 600 a minute brings
  a team of 5,000 files down in about nine minutes; the per-IP download floor
  is twice that so two computers behind one address sync at full rate. The
  engine backs off on any 429.

## Retention

| What | Kept | By |
|---|---|---|
| Journal rows | 31 days (archived bytes + 1); the floor rises with each prune | worker sweep |
| File bytes of pages a sync archived | 30 days after the archive, then purged under `lockNativePage`, re-checked as still archived by the same operation | worker sweep |
| Operation receipts | 7 days | worker sweep |
| Abandoned upload sessions | parts freed and rows deleted after expiry (24 h; a completion leases at least 1 h) | worker sweep |
| Completed upload sessions | 7 days, for a retried complete | worker sweep |
| Local trash | 30 days, swept daily by day folder | engine |
| Merge bases | until the base advances | engine |

The worker ticks `runFolderSyncSweeps` every 15 minutes on every replica;
`withSweepLock('executor-folder-sync-retention')` lets one run it. The purge
runs before the journal prune in the same tick, because it finds sync
archives by their `page_archived` rows. The journal keeps a row a day longer
than the bytes' window, and both windows derive from one pair of constants
(`FOLDER_SYNC_RETENTION_DAYS` is `archivedBytes` plus
`FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS` for the journal): the row is
stamped at the archive transaction's start and the page's `archivedAt` a
moment later on the application clock, so with equal windows the prune could
take the row in the very tick that skipped the page as too young. The UI's own delete still purges at
once and is unchanged.

## Deliberately not in v1

- Spreadsheets are a one-way mirror; a local edit is quarantined. Two-way xlsx
  needs an import door on the live spreadsheet head.
- Pages reachable only through a per-page share are not mirrored.
- Agent homes and agent-private spaces are not mirrored, and there is no
  per-space selection.
- A local move into another space's folder is put back, with a row saying so;
  move between spaces in Nessie.
- Lossy documents are read-only; there is no HTML mirror.
- Bandwidth is not shaped; package directories and live SQLite files are not
  coordinated beyond the editor-held rule.
- `version_not_disclosed` is in the skip vocabulary but the server never sends
  it: a page with an undisclosable version is absent unless its published body
  is released.

## Known limitations

- **The archived-bytes purge can miss a page.** The purge finds sync archives
  through their `page_archived` journal rows, which the journal keeps one day
  past the bytes' window. A page whose purge keeps failing for that whole day
  keeps its bytes forever: a storage leak, not data loss.
- Held-delete decisions and conflict resolutions made in Nessie are not
  audited (the confirmed archives carry `heldDeleteBatchId`, which is).
- A non-owner administrator's view of a computer's sync refreshes only on
  their next read; realtime frames go to the owner alone.
- Not journaled: the hard-delete rollbacks and agent ownership changes listed
  under the change journal.
- **An editor that saves a stale buffer replaces what sync downloaded.** A
  program that does not reload a file sync updated, and saves its older text
  over it seconds later, makes an ordinary local edit that removes the
  downloaded lines; it uploads as the next version. Nessie's earlier version
  keeps them, but no copy or row is made. Sync cannot tell this from a person
  deleting those lines on purpose.
- **A stale marker blocks a folder.** A `.nessie-sync-<executorId>` marker
  left by a sync that no longer exists still makes the scanner skip its
  directory and still counts for `root_inside_other_sync`; nothing removes it.
- **The honest-status rule is re-derived four times.** Beside the engine's
  `engineStateOf`, the console's `sync.js`, the Windows tray line
  (`sync_status.rs`), the macOS menu line (`FolderSyncLine.swift`) and the
  admin's `computerSyncState` each derive "up to date" from the counts on
  their own, so they can drift from `folderSyncCountsAreSettled`.
- **`knownConflictIds` is never pruned.** The index keeps every conflict id it
  has told, so it grows for the life of the sync.

## Limits

| Constant | Value |
|---|---|
| `FOLDER_SYNC_PART_BYTES` | 8 MiB |
| `FOLDER_SYNC_MAX_FILE_BYTES` | 5 GiB (the handshake announces the lower of it and `FileService`'s ceiling) |
| `FOLDER_SYNC_MARKDOWN_MAX_BYTES`, `FOLDER_SYNC_MERGE_MAX_BYTES` | 5 MiB |
| `FOLDER_SYNC_STABLE_MS` | 2 s |
| `FOLDER_SYNC_DELETE_BRAKE` | `max(10, 20 %)` |
| `FOLDER_SYNC_RETENTION_DAYS` | archived bytes and local trash 30 days; journal 31 (archived bytes + `FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS`) |
| `FOLDER_SYNC_UPLOAD_SESSION_MS` | 24 hours |
| `FOLDER_SYNC_TIMING` | pull 5 s, long-poll 25 s, full reconcile 10 min, snapshot every 6th, backoff 1 s → 5 min, waiting reported after 5 min |
| `FOLDER_SYNC_CONCURRENCY` | 3 downloads, 2 uploads |
| `FOLDER_SYNC_SNAPSHOT_PAGE_SIZE`, `FOLDER_SYNC_CHANGES_PAGE_SIZE` | 500 |
| `FOLDER_SYNC_REPORT_LIMITS` | 200 conflicts, 500 resolved, 20 held-delete samples per report |

## Verification

Canonical sync writers run their hooks inside the freshly admitted owner's
actor context. Indexing uses that person's selected team and captured identity;
it never infers the team from a personal page's nullable storage column.
Document edits, page creation, file creation and new file versions share this
context through the API's existing inference-origin boundary.

A choice remains pending in the admin until the computer acknowledges it.
A settled report cannot override a visible resolving row; the tab says Syncing
and waits for that acknowledgment. Decision rows wrap their complete paths.

The focused gate is `test:folder-sync` in `@nessie/executor` (engine, matrix,
simulator), `@nessie/knowledge` (journal, document projection),
`@nessie/executor-manage` (service), `@nessie/runtime` (multipart store) and
`@nessie/api` (daemon and person routes, bell), the last four against
Postgres, plus the headless admin `test:e2e:folder-sync` journey; see
[focused gates](../testing/focused-gates.md#folder-sync) for the command,
the simulator's replay switches and what each package covers. The real-data
acceptance is [the verification runbook](../testing/folder-sync-verification.md):
`sync verify --json` with `missing` and `mismatched` empty, two-way edits and
a simultaneous-edit conflict against the real app.
