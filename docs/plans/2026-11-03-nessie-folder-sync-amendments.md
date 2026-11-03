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
