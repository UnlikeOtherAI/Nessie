# Folder sync — amendments from the conflict-handling research

Amends `2026-11-03-nessie-folder-sync.md`, based on `2026-11-03-folder-sync-conflict-research.md` and the T0 contracts at 2ff7b83eab. Where this file and the plan disagree, this file wins. "T0.1" is one small additive schemas change that lands before T2 and T5 start.

## A1 — Revision is the single placement and lifecycle guard (T1, T2, T4, T5)

`KnowledgePage.revision` already guards content. It becomes the placement and lifecycle guard too, **provided every structural writer bumps it**. Today `archivePage` (`native-provider.ts`, `updateMany { status }`) and `movePage` only check the revision.

- **T1:** `movePage`, `archivePage`, the sync restore path and `publishPage` do `revision: { increment: 1 }` on every page they touch (subtree included); the journal row carries the new revision.
- **T2 write routes**, in this order: page archived / `deletedAt` / space gone → `NOT_FOUND` (the client treats it as C2: its edit is kept as a new page; the server never recreates implicitly); then `baseRevision === revision` CAS under `lockNativePage`. Delete → restore → old edit is refused by the CAS because the restore bumped it.
- **T4 reconciler and T5 transport:** a rename bumps the revision, so a pending upload gets 409. When a 409's `details.page.head.versionId` equals the upload's `expect.base.versionId`, the content ancestor is unchanged: apply the placement change locally (R6) and resubmit the same bytes with the new revision. This is not the prohibited "fresh token + old content" retry because the ancestor is intact. When `head.versionId` differs, it is C1.
- Tests (T4): `rename-then-upload`, `delete-restore-stale-edit`.

## A2 — Operation receipts for lost responses (T1 schema, T0.1, T2)

Gap: `write_document`, `new_version` uploads, `move` and `archive` carry no operation id. A lost response followed by a retry from the same base returns 409 against the client's own head, and the client would mint a conflicted copy of identical content.

- **T1:** new table `ExecutorFolderSyncOperation` (`executor_folder_sync_operations`): `executorId`, `operationKey uuid`, `requestDigest`, `result Json`, `createdAt`; `@@unique([executorId, operationKey])`; index on `createdAt` (7-day prune). Written in the write's own transaction. `ExecutorFolderSyncUpload` gains `completedAt DateTime?` and `result Json?`; completed sessions are kept for 7 days (the parts sweep frees bytes, not rows).
- **T0.1:** `operationKey` on `FolderSyncWriteDocumentRequest`, `FolderSyncMoveRequest`, `FolderSyncArchiveRequest` and the `new_version` upload intent; new error code `EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH`.
- **T2:** receipt lookup happens FIRST — before the CAS and before the upload session must exist. Same key + same digest → the original result (even if the page moved on since). Same key + different digest → 409 `OPERATION_MISMATCH`. `upload_complete` retried after the session expired answers from the receipt keyed by `sessionKey`.
- Tests (T2): committed-save lost-response replay; retry after part expiry; mismatch refusal.

## A3 — `already_current` / `remote_only` outcomes (T0.1, T2, T4)

- **T0.1:** `FolderSyncPageResponse.outcome: 'written' | 'already_current' | 'remote_only' | 'created'`.
- **T2:** `write_document` and `new_version` completion compute the submitted hash. Equal to head's `contentHash` → no version, `already_current`. Equal to the base version's hash while head ≠ base → `remote_only`, no version, no 409. Otherwise `written`. The route must short-circuit before calling `updatePage`, which with `versionIntent` undefined would write a duplicate version for identical content.
- **T4:** the reconciler classifies L by hash against base, so L == B never uploads. Add the explicit test "stale base, L == B, R modified → download only; typing after the plan is not erased".

## A4 — One conflict copy per lineage; guarded resolution (T4, T0.1, T7)

Pile risk: the editor keeps the canonical file open and saves repeatedly while a conflict row is open.

- **T4:** `SyncEntry` gains `openConflict: { clientConflictId, copyPageId, copyRelPath, copyHash }`. While that row is open, further local divergence of the canonical file is uploaded as **new versions of the copy page** (rewriting `copyRelPath`), never as another copy. Edits made to the copy file itself are ordinary edits of that page.
- **T0.1:** `ConflictReport` gains `headVersionId` and `copy.contentHash`; `resolveConflicts[]` gains `expectedOccurredAt`.
- **Daemon:** applies a Keep mine / Keep Nessie's only if the row's `occurredAt`, head version and copy hash still match; otherwise it re-reports the row (`resolving` → `open`, new `occurredAt`) and the person refreshes. **T7 server resolve route:** sets `resolving` only when `expectedOccurredAt` matches.
- Tests (T8): "autosave after conflict open", "resolve racing advanced copy".

## A5 — Generation-aware acknowledgements (T5 engine rules, no contract change)

- Upload streams the file while hashing; a final hash ≠ `expect.local.contentHash` aborts (torn read) and replans.
- On ack, `base ← { versionId, revision, contentHash: uploadedHash }` **regardless of the file's current hash**; `local` is rescanned, so a file that moved on stays `modified` against the new base. Only the submitted generation is cleared.
- Merge: base advances to the merged version only after the merged text is the file on disk (re-hash before marking).
- Test (T5): type-during-upload leaves the entry dirty with the new base.

## A6 — Journal commit order (T1 pins)

Already covered by the per-space advisory lock. Pin: the lock and INSERT must be in the same interactive transaction as the write (never a separate client); readers select `seq > cursor` under read committed. Conflicted copies are real pages, so they emit `page_created` rows. Quarantines are local-only: no server event, and other computers must not mirror them.

## A7 — Retention (T5, T2)

- **Merge bases (T5 index-store/local-fs; T4 `merge`):** `releaseCollapsedVersion` can delete a base version, so the client keeps the base **content** itself: `<stateDir>/folder-sync/bases/<pageId>` for mergeable text entries ≤ 5 MiB, replaced when the base advances. `merge` takes base text from this store, not a download. A missing base → R2, never a fabricated ancestor.
- **GC vs reference creation (T2):** the 30-day archived-bytes purge sweep takes `lockNativePage` and re-checks `status = archived` and the archive journal row's age; `upload_complete` runs under `SELECT … FOR UPDATE` on the session row so the parts sweep cannot free parts mid-complete. Test: "purge racing complete".

## A8 — Install over a dirty file (T5)

Download execution: verify the `.part` digest → `lstat` + re-hash the target immediately before rename (must equal `expect.local.contentHash`, or be absent) → fsync an `install` entry `{ pageId, versionId, hash, relPath }` in `journal.ndjson` → rename → mark done. A mismatch leaves the `.part` and replans (→ C1). A crash between rename and mark: replay sees the install entry and reconciles by hash. Test: write to the target between plan and install.

## A9 — Editor-held files and non-atomic saves (T4, T5, T9)

- **T4 `ignore.ts`:** a file is unstable while a lock/temp sibling of its stem exists (`~$x`, `.~lock.x#`, `x.tmp`, `x.sb-*`); SQLite groups (`x.sqlite` with `-wal`/`-shm`/`-journal`) are one unit, unstable until the sidecars are gone.
- **T5 `local-fs.ts`:** before upload, open with share-deny-write on Windows (retry); EBUSY → `waiting`.
- **T9:** package directories (`.pages`, `.numbers`, `.sketch`) sync as plain folders; state this in `folder-sync.md`.

## A10 — Added acceptance scenarios (T0.1, T8, T2)

C28 committed save with lost response (receipt replay, no copy); C29 retry after the upload session expired; C30 typing continues during upload; C31 autosave after the conflict row was resolved; C32 resolution racing a newly advanced copy; C33 three writers, one base; C34 GC racing reference creation; C35 delete–restore–old-edit; C36 no-op save from an old base (`remote_only`) and from head (`already_current`). T0.1 adds `C28`…`C36` to `FOLDER_SYNC_MATRIX_CASES` / `FOLDER_SYNC_CASE_REASONS` (C28–C30 and C33–C36 map to empty reason lists; C31 `[]`; C32 `['edited_on_both_sides']`).

## Rejected

Separate `placementVersion` / `lifecycleVersion` / `stateVersion` / `conflictSetVersion` / `branchId` columns: one CAS counter under `lockNativePage` serialises content, placement and lifecycle once A1 holds, and the conflicted copy is itself a page with its own revision history. An exclusive tree lock for structural operations: `lockKnowledgeTreeMoves` per space already does it.

## Summary of schema work

- **T1 (now):** `ExecutorFolderSyncOperation` table; `ExecutorFolderSyncUpload.completedAt`, `result`; revision bumps on move/archive/restore/publish. No change to `KnowledgePage` or `ExecutorFolderSyncConflict` (`headVersionId`, `copyContentHash`, `reportedAt` live in `detail Json`).
- **T0.1 (before T2/T5):** `operationKey` fields, `outcome`, `OPERATION_MISMATCH`, `ConflictReport.headVersionId` + `copy.contentHash`, `resolveConflicts[].expectedOccurredAt`, matrix cases C28–C36.

## A11 — Facts reported by T3 that T2 and T5 must honour

- Renditions return bare lower-case hex in `sha256`; the wire format is `sha256:<hex>`, so T2 adds the prefix.
- Documents: T2 uses `documentRendition(html)` for hash, bytes and fidelity, and `markdownToDocumentHtml(md)` to produce the body for `updatePage`. Markdown re-rendered from the stored body can differ from the uploaded bytes (`_em_`→`*em*`, `*`→`-` bullets, setext→ATX); the response returns the new rendition's hash and T5 rewrites the local file only if it is still the uploaded content.
- Spreadsheets: `spreadsheetRendition(deps, { organizationId, pageId, versionId?, modifiedAt })`; `modifiedAt` must be tied to the content (version `createdAt`); each call runs a synchronous IronCalc export, so memoise per head/version.
- Files: Nessie stores a SHA-256 only for Markdown attachments (`sourceContentHash`). For every other file take the digest from the stored bytes (`digestStream`) or persist one.
- Images: uploads are re-encoded by default (`Organization.stripImageMetadata`), so stored bytes differ from uploaded bytes. The upload response must carry the stored digest and T5 must take the server's bytes as the new base, or every sync will see the local file as changed.
- Task-list items are `☐`/`☑` text in the editor; they map to `- [ ]`/`- [x]`.
- T9 documents the normaliser contract (rules listed in T3's report) in `docs/standards/folder-sync.md`.
- Correction to the plan: there was no HTML→Markdown converter in the worker to move; `knowledge-compose.ts` is unchanged.

## A12 — Decisions on the full-specification addendum

Facts: `KnowledgePage` has no archive-operation column; `archivePage` is one `updateMany { status: 'archived' }`; no page restore exists anywhere; `lockKnowledgeTreeMoves` is exclusive per space (no shared mode); `KnowledgePageCreationReceipt` is immutable and survives deletion.

1. **Unknown base (T2 + T0.1, no Prisma).** `write_document` / `new_version` verify `baseVersionId` belongs to the page (or is null for a page with no head); otherwise 409 `EXECUTOR_FOLDER_SYNC_CONFLICT` with `details.page` and `details.reason: 'base_unknown' | 'head_changed' | 'lifecycle_changed' | 'subtree_changed'`. A collapsed base answers `base_unknown`; the client keeps its draft and takes R2. `base_unavailable` is a client event (missing `bases/<pageId>`). No separate recovery area: the conflicted-copy page is the recovery draft.
2. **Closed conflict (T4).** Once a row is `resolved`, `openConflict` is cleared; the next local divergence of the canonical file is a fresh C1 and is never appended to the old copy. A late autosave against a resolved copy 409s on its own `baseRevision` and replans. No branch-version column.
3. **Lock order for every sync mutation (T2, documented by T9):** (1) receipt claim `INSERT … ON CONFLICT DO NOTHING RETURNING` on `executor_folder_sync_operations`; (2) `lockKnowledgeTreeMoves(spaceId)` for structural ops only (create, move, archive, conflict-copy materialisation); content-only writes take no tree lock; (3) `lockNativePage(…, 'update')` in ascending page-id order (archive: root then descendants); (4) authority, lifecycle (`status`, `deletedAt`, space readable/writable), ancestry, CAS; (5) `FileService` admit/onStored; (6) `recordKnowledgeChange` journal lock last, no lock after it. No shared tree lock is added.
4. **Receipt replay (T2).** Signature/epoch → prepare human authority → only then read the receipt row. Dedupe horizon 7 days; an older key with no row is a fresh request that fails its CAS/lifecycle guard and cannot create (creates are keyed by `pageKey` receipts).
5. **Archived-by-operation marker (T1, Prisma YES).** `KnowledgePage` gains `archivedAt DateTime?` and `archiveOperationId String? @db.Uuid` (index `[archiveOperationId]`). `archivePage` stamps both on every page of the subtree (one uuid per call, `revision + 1`). New `restoreArchivedPage(prisma, orgId, pageId, { operationId })` restores only rows with that `archiveOperationId`, clears both columns, bumps revision, writes `page_restored`.
6. **Archive guard (T2 + T0.1).** `FolderSyncArchiveRequest` gains `descendantCount`; the server counts live descendants under the tree lock and refuses on mismatch (`details.reason: 'subtree_changed'`); the client replans (brake rules unchanged). The whole-state token is rejected: a conflicted copy is a sibling page and survives an archive.
7. **Cursor and snapshot (T5).** The cursor is persisted in the same `index.json` write as the actions it implies. A snapshot never trashes a dirty entry: a page absent from a complete snapshot with a dirty local file is C2, not a delete. Rescan the subtree on `fs.watch` error/overflow.
8. **Conflict-copy name (T4/T5).** Allocated once at planning, stored in `openConflict.copyRelPath`, uniqueness-checked against index and disk (` (2)` rule), extension preserved; `clientConflictId` is the identity.
9. **Keep-both sequencing (T5).** `conflictCopy` (local move) → `createRemote` (receipted) → `download` head → `recordConflict`; each step journaled; replay resumes from the last journaled step.
10. **Merge tests (T4).** Overlapping replacements, insertion at one anchor on both sides (conflict), repeated lines, delete-vs-modify, empty inputs, no final newline, CRLF/LF per side, Unicode compared as bytes, invalid UTF-8 refused (R2).
11. **Simulator oracles (T8).** Add: every acknowledged candidate stays addressable; no canonical write without a base/lifecycle guard (fake server asserts); immutable version bytes; one effect per operation key; convergence of head and open-conflict set; valid names and acyclic parents; no held base collected while referenced; applying remote state never erases later dirty local state; seed printed on failure.
12. **UI honesty (T0.1 gap).** New entry state `'preserved'` in `FOLDER_SYNC_ENTRY_STATES`: your bytes are safe in Nessie as a conflicted copy, not the shared version (a write answered `remote_only` or a copy page created). `'synced'` only after outcome `written | created | already_current` and the file re-hash matches. Console `up_to_date` only when pending uploads + pending downloads + waiting = 0 and open conflicts = 0; otherwise `syncing` or `needs_attention`. The admin Sync tab derives from `FolderSyncReport.counts`, never from a 2xx.
13. **T-id mapping.** T04 → C9 test (mtime ±1 day); T05 → "hash decides" test; T21 → not applicable (one local file is one lineage); T24–T25 → T5 local-fs atomic-replace / old-handle tests; T30 → path-mapping collisions + C7; T31 → T2 test that `assertMoveDoesNotCycle` yields the 409.

## A13 — Corrections from T1's implementation (T2 must follow these, not A12.3's order)

- **Lock order (replaces A12.3 steps 2–3 for writers that already exist):** `movePage` locks the page and then the tree, so the tree-first order would deadlock against it. `archivePage` and `restoreArchivedPage` lock the subtree pages in id order, then the tree, then the journal. T2 must NOT take the tree lock before calling these writers; it calls them and lets them lock. T2's own receipt claim still comes first.
- **Journal last:** `createPageInTransaction` and `upsertPageShare` called with a transaction client journal inside the caller's transaction. Taking any lock after them breaks the "journal last" rule.
- **Sync move + rename:** `movePage` and `updatePage` each open their own transaction and journal one row each. A single-transaction move+rename needs in-transaction variants that do not exist; T2 either adds them in `packages/knowledge` (T2 may edit `native-provider.ts`/`native-version-writer.ts` additively for this, coordinating via the T1 tests) or performs two receipted steps with the page revision carried forward between them.
- **Archive without purge:** call `archivePage` with `purgeFiles: false` and do not purge; the weekly sweep purges 30 days later. The UI delete route still purges before archiving and is unchanged.
- **Restore marker:** `restoreArchivedPage` restores only rows carrying the operation id; folders, spreadsheets and pages whose newest version is the published one come back published, the rest as drafts.
- **Cursors:** use `readKnowledgeChangeCursors` read BEFORE listing a snapshot; a cursor below the floor (`KnowledgeChangeJournalFloor`) is expired. Never derive a cursor from another space's rows.
- **Notification channel:** one fixed channel `nessie_knowledge_change` with payload `{organizationId, spaceId, seq}` (parse with `parseKnowledgeChangeNotification`). The changes long-poll listens on it.
- **`page_renamed`** is emitted for any row-only change (title, visibility, sensitivity, metadata) and always carries the new revision; a no-op autosave writes nothing. Spreadsheet live-op commits bump revision but write no journal row; a sync move/archive of a spreadsheet may 409 and replan.
- **`ExecutorFolderSync.teamId`** is the local `Team.id`; T2 resolves the executor's `pairingTeamId` (possibly a UOA id) to it.
- **Not instrumented (known):** hard-delete rollbacks in `api/src/routes/knowledge-archives.ts` and `knowledge-base-file-extract.ts`; `worker/src/control/deepwater-report-import.ts` un-archives a page directly and should call `restoreArchivedPage`; agent ownership changes in `packages/team-admin`. T2 handles `deepwater-report-import.ts` (it is a one-line switch) and notes the others for T9.
- **Prune sweep** must use `withSweepLock`. Receipt/upload JSON shapes and the conflict row's `detail` contents are T2's to define (document them in `folder-sync.md` via T9).
- **Gate:** `turbo.json` has no `test:folder-sync` task yet; T9 adds it with `DATABASE_URL` and `TZ`. The shared `nessie-local-postgres` container on Minis (port 55432) was started by T1 and is running; use a throwaway database per agent, never the shared one.
