# File conflict handling — external research (input to the folder sync design)

Provided by the user on 2026-11-03 (research from another assistant, official documentation checked 3 November 2026; vendor sections condensed, sections 2–11 kept in full). It describes a recommended conflict model. The full 10,700-word specification it mentions (51 acceptance scenarios, TypeScript/SQL examples) lives in a private ChatGPT page and is not available to us. Treat this as input to evaluate against `2026-11-03-nessie-folder-sync.md`, not as a requirement.

## Recommendation

Build around **revision-checked saves, immutable file versions, and explicit preservation of conflicting edits**; then add automatic merging for formats the application understands.

> **Every save must identify the exact version the editor started from. If that version has changed, preserve the proposed edit and handle the conflict explicitly. Never silently attach old content to a freshly fetched version number.**

## 1. What Dropbox, iCloud and Google Drive do

Synchronizing whole files and collaboratively editing a document are different problems.

- **Dropbox sync:** concurrent edits, offline edits and saves from an app that still has the file open produce a conflicted copy with identifying info in the filename; manual combination is recommended. The API is a useful model: `add` (no blind replace), `overwrite` (no revision guard), `update(rev)` (conditioned on the supplied revision), `autorename`, `strict_conflict`. The protection is only as good as `rev` being the revision actually edited — fetching a newer revision just before uploading an old edit defeats it. Dropbox separates file ID (survives rename/move), revision ID and content hash, and warns against trusting the client-supplied modified time.
- **iCloud:** `NSFileVersion` exposes the current version and conflicting alternatives; resolving a conflict and deleting its stored content are separate actions (keep recovery history after a choice). `NSFileCoordinator` coordinates local readers/writers only; remote version validation is still needed across devices.
- **Google Drive:** Office files opened locally via Drive for desktop use presence warnings, but simultaneous edits can still need reconciling. Ordinary-file `version`/`headRevisionId` are observational; the reviewed `files.update` documents no `expectedVersion`, so do not promise protected in-place updates through a Drive connector without confirming the route's contract. Google Docs `requiredRevisionId` / `targetRevisionId` apply to Docs operations, not Drive blob replacement. Revision history has retention limits, so "it is probably in history" is not protection. Drive allows duplicate names; names are not identity.

Borrow: first-class conflicting versions, guarded resolution, separation of local file access from remote commit checks.

## 2. Define a conflict by ancestry

A conflict is: two edits diverge from a common starting version, or an operation's assumptions about identity, lifecycle or location no longer hold. They need not be simultaneous (A reads R7; B reads R7; A saves R8; ten minutes later B submits an edit based on R7 → conflict).

Use a central authoritative service: a transactional metadata database plus immutable content storage, serialising commits. The final commit must validate the version while committing (conditional update or equivalent transaction); read-check-then-unconditional-update leaves a race. HTTP analogue: strong validators and `If-Match`.

## 3. Data model

Separate identity, content and placement:

| Concept | Purpose |
|---|---|
| `fileId` | stable identity of the logical file, independent of name/path |
| `revisionId` | one immutable content revision |
| `contentHash` | verified identity of the bytes |
| `headRevisionId` | current shared revision |
| `placementVersion` | guard for parent/name changes |
| `lifecycleVersion` | guard against stale operations across deletion and restoration |
| `stateVersion` | guard for operations (e.g. delete) that must consider the whole reviewed state |
| `conflictSetVersion` | changes when unresolved alternatives are added, advanced or resolved |
| `branchId` + branch version | identify and guard an evolving competing edit |
| `operationId` | makes retries refer to the same logical operation |

Do not use a content hash as a revision ID. Do not use a path as a file ID. Persist: files, immutable revisions (content ref, parent/base, operation id, provenance), conflict branches (original base, candidate head, status, version), operation receipts (request fingerprint + exact committed result), durable change events, blob references and retention pins. Content updates and structural updates have separate contracts (a content save must not resend stale filename/parent/permission fields).

## 4. The save protocol

**A. Read bytes and revision together.** A read returns `{ fileId, revisionId, lifecycleVersion, content }` and the content truly belongs to that revision (bind to an immutable blob reference). Broken: metadata says R8, download returns "latest" which is already R9.

**B. Capture and stage an immutable candidate.** The client durably records `{ operationId, fileId, baseRevisionId, expectedLifecycleVersion, editLineageId, finalizedUploadId }`. Editing lineages distinguish independent editors (two tabs = two lineages). Upload to immutable staging, verify, finalise; keep transfers, hashing, parsing and merge computation outside the metadata transaction. The final version check happens at commit, not at upload start.

**C. Apply atomically.** B = the base the editor read, L = submitted candidate, R = current shared revision. After validating identity and authorisation, in order:

| Condition | Outcome |
|---|---|
| File deleted, or effective lifecycle changed | Preserve an authorised recovery candidate; never recreate implicitly |
| L has same content as R | `already_current`; do not close unrelated conflicts |
| L has same content as B while R changed | `remote_only`; nothing to publish |
| Base revision == current head | Append an immutable revision, advance head |
| Otherwise | Preserve L as a conflict candidate; R stays the shared version |

Order matters (identical-content before lifecycle could accept an operation across a delete/restore boundary). The `L == B` case matters (a no-op autosave from an old base must not overwrite a real remote change). An intentional restore/revert is a separate command.

**D. Commit all related effects together:** new revision or preserved candidate; blob references and retention pins; file/branch/conflict version changes; operation receipt; durable change event. A preserved conflict is a successful preservation but not a successful replacement of the shared version, e.g. `{ kind: "conflict_preserved", operationId, branchId, savedRevisionId, headAtCommit, canonicalUpdated: false }`. UI: "Your changes are saved as a conflicting version. Review is needed." — never "fully synced". If storage/quota prevents preservation, return failure and keep the local draft; never acknowledge a candidate that exists only in temporary storage.

**E. Safe retries.** Same operation ID + same request → original receipt; same ID + different request → reject; rolled-back transaction has no receipt; a receipt describes history and does not assert the revision is still current; a timeout means outcome unknown. Look up the receipt BEFORE requiring the staging upload to still exist, or a successful operation becomes unrecognisable once its upload token expires.

## 5. Evolving conflict branches

Creating a new conflict file per autosave is unusable. Preserve the first conflicting candidate, return a stable branch ID, direct later saves from that editing lineage to the same branch (require expected branch head AND branch version AND that the branch is still **open** — resolution can close a branch without changing its head), keep the current shared version separate until resolution. If the branch closed, preserve the local draft and require reconciliation or an authorised recovery draft. Server branch records are authoritative; a desktop "conflicted copy" is a local projection (creating an extra server file is a structural operation with its own id, naming checks and transaction).

**Resolution must be guarded too.** Decisions: Keep current (keep shared content, explicitly resolve reviewed alternatives); Use this version (new shared revision from the candidate); Keep both (materialise separate addressable files before closing); Merge (new revision from the exact reviewed inputs). The request carries `expectedHeadRevisionId`, `expectedLifecycleVersion`, `expectedConflictSetVersion`, `reviewedBranches[{branchId, expectedHeadRevisionId, expectedBranchVersion}]` and the decision. If the reviewed state changed, refresh. Never "mark every conflict for this file resolved" unguarded.

## 6. Automatic merging is a separate capability

Default for arbitrary files: preserve both.

| Format | Initial behaviour |
|---|---|
| Plain text, Markdown, source | Optional tested three-way merge |
| JSON/structured | Merge only with explicit schema and domain rules |
| PDF, images, audio, video, CAD, unknown binaries | Preserve competing versions |
| Office files as whole-file snapshots | Preserve unless using a supported document-aware engine |
| Application-owned rich documents | Use an established collaborative engine |
| Databases / multi-file packages | Use their snapshot/transaction mechanisms; whole document is the unit |

A three-way merger needs the REAL base, local and remote. A syntactically clean merge is not necessarily semantically correct. Compute merges outside the transaction, then validate that the exact inputs are still current before publishing; otherwise rerun or preserve the proposed merge. Live collaboration: Yjs/Automerge converge but still need application decisions about meaningful conflicts. Never make an LLM an invisible arbiter; it may propose a reviewable merge while originals stay preserved.

## 7. Client-side correctness

- **Typing during upload:** capture generation G10, upload it, user types G11, server acks G10 → only G10's operation is cleared; **G11 stays dirty**. Do not mark the editor clean or replace its buffer. One in-flight content submission per editing lineage; coalesce never-submitted snapshots; never change the bytes of a submitted operation.
- **Updating the local base:** advance it only when local content actually incorporates that revision. A local edit descending from the pre-merge snapshot cannot be relabelled as descending from the merged result. A `remote_only` response for an older snapshot must not erase newer typing.
- **Receiving remote changes:** verify which immutable revision was downloaded; recheck whether the local file became dirty; defer replacement or preserve a conflict if so; journal the installation so a crash between filesystem replace and local-DB update is recoverable; never download directly over a mutable working file.
- **Desktop folder sync limits:** watching a folder does not guarantee a coherent snapshot (temp-file rename saves, open handles, multi-file packages; copying an active SQLite database). Use platform coordination and app-specific snapshot APIs where available. Debounce, size and mtime are signals, not proof of consistency.

## 8. Rename, delete and recovery races

| Race | Policy |
|---|---|
| Edit vs rename | Edit follows the stable file ID; does not recreate the old path |
| Two renames/moves | Require expected placement version; report the competing change |
| Two creates with the same name | Preserve separate identities; defined naming policy |
| Edit commits before a stale delete | Reject the delete (reviewed state changed) |
| Delete commits before a pending edit | Preserve the edit as recovery; do not resurrect |
| Delete, restore, then old edit | Reject via the old lifecycle guard even if content looks familiar |
| Parent deleted/moved during a write | Serialise; revalidate ancestry and access |
| Permission revoked | Reject publication; retain the client's draft |
| "Keep both" creates a file | Validate destination, permissions, naming, structural transaction |

A content revision guard alone is insufficient for deletion (a new conflict branch may have appeared since the user reviewed). First implementation: shared tree coordination for content-only operations; exclusive coordination for structural operations, recursive delete/restore and ACL changes; consistent lock order; no lock upgrades mid-transaction. Preservation under a shared tree lock creates non-tree records; materialising files needs the structural path. Recursive delete needs a guard covering descendants (a conservative namespace mutation version is acceptable). Restoring a folder restores only children deleted by that operation.

## 9. Change feeds and retention

- Notifications are hints; clients need a durable cursor to reconcile. Persist the cursor together with durable reconciliation work (advancing it first can lose changes on crash). Initial sync needs a consistent snapshot plus the matching feed watermark. Access loss, cache eviction and deletion are distinct; a missing local placeholder is not a remote-delete request.
- **A database sequence is not automatically a safe cursor:** A allocates 101 and stalls, B allocates 102 and commits, the client advances to 102, A commits 101, the client misses it. Allocation order ≠ commit order. Use a commit-ordered mechanism (a short transactional stream-counter lock held through commit, a committed-log/CDC design, or positions assigned after commit). Preserved conflicts and recovery drafts must generate state changes/events even when `canonicalUpdated` is false.
- Retention is part of correctness: protect current heads, unresolved candidates, bases needed for merging, pending uploads with unknown outcomes, reviewed resolution inputs, and recovery versions for the stated period. Coordinate GC with creation of durable references (a commit must not reference a blob being deleted). If a merge base expired, preserve the candidate and disclose it; never fabricate an ancestor or pass off a two-way comparison as three-way.

## 10. Coding-agent (and automated editor) rules

Read content and revision together; retain that revision for the whole task; prefer a narrow patch when safe; guard every assumption the patch depends on (a one-block patch is not independent of other sections/files it depends on); submit with the original base; on conflict reread and recompute or publish a preserved proposal; report whether the result became the shared version or a conflict candidate. **Prohibited retry pattern:** read the newest version token → keep the old full-file content → resend with the new token. Presence and leases can reduce collisions; if leases exist, enforce on every write path with fencing tokens and keep revision checks.

## 11. Build order and acceptance tests

Stages: (1) server correctness — immutable revisions, revision-bound reads, atomic conditional saves, receipts, conflict preservation, recovery; (2) conflict workflow — branches, previews, guarded resolution, keep-both, retention; (3) offline/desktop — durable local operations, generation-aware acks, snapshot/feed bootstrap; (4) supported merging / collaboration engine.

First acceptance tests: two different edits from one base; three writers; offline edit submitted after several remote revisions; identical-content/no-op saves; committed save with lost response; retry after the temporary upload expired; typing continues during upload; autosave after a conflict branch was resolved; edit vs delete including delete–restore–old-edit; resolution racing a new/advanced branch; GC racing reference creation; change events whose allocation and commit orders differ. Race tests must run against the real database and storage adapter. First milestone: a real two-writer race that yields one shared result, preserves the other exact payload, and gives both clients an unambiguous receipt.
