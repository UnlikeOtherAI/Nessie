# Document transformation safety

The owning surface is Documents, including a project's Docs tab. Its existing
doorways are **View archive contents → Unarchive**, **Open as spreadsheet**,
**New → Upload…**, **Sharing**, **Move to…**, **Delete**, and an attachment's
**Save to Docs**. Spreadsheet **Find and replace** has an on-screen toolbar
button as well as its shortcut. This change adds no control or separate surface.

The archive, attachment Save to Docs, document context-menu and spreadsheet
browser runners capture no screenshots by default. Pass `--capture` only for
planned evidence within the PR's image budget; flow assertions still run without
capture. Context-menu capture also requires `DOCUMENTS_CONTEXT_MENU_EVIDENCE_DIR`.

## Source and folder ownership

Archive extraction and file conversion admit the exact source version before
reading its bytes. `pinKnowledgeTransformationSource` carries the page revision,
version ID, attachment ID, and the union of every retained version's basis and
private-source records. The final creation transaction locks that source page,
checks the pin again, and rechecks the original caller's current source and
destination access. It never substitutes a newly selected latest version.

Every derived file version inherits that union. Source-derived names also carry
`KnowledgePage.metadataDisclosure`, including on versionless folders. This field
is owned by the canonical knowledge writer, separate from editable `metadata`.
Creating beneath a restricted folder inherits it. Folder edits union additional
disclosure into it; a rename, empty metadata update, copy, or move cannot clear it.
Ordinary document versions retain their existing publication/release contract.

The canonical full-history reader, published reader, page summaries, SQL search,
worker reads, sharing admission and transfer audience checks enforce this page
boundary. Agent reads record the folder metadata's source scopes in their consumed
sources, so a later answer cannot discard the boundary merely because a folder
has no versions. Unknown source authors remain unknown and cannot authorize a
wider transfer.

All share-management methods, including a grantee removing their own share,
first require the page's selected team. Transfer polling additionally requires
the job's original requester and current source/destination entitlement. Jobs
without the necessary scope fields do not disclose status. Save to Docs supplies
the original admitted `sourceActor` to attachment access; a reconstructed user
record is not UOA authority.

## Creation and cleanup recovery

`KnowledgePageCreationReceipt` remains the creation identity, scoped to
organization, selected team, actor, space and operation UUID. Transformation
routes accept `Idempotency-Key`; when omitted, identical source/input requests
derive the same UUID. Reuse with different input is refused. Completed receipts
do not expire or grant fresh read/write authority.

Archive members are staged against that receipt without visible folders. One
transaction creates the entire tree and finalizes the receipt. Interrupted or
concurrent requests reuse stored members and return one result. Pending members
idle for an hour are retired through FileService; the receipt identity remains
available for a later retry.

Completion clears the receipt's staging marker even for versionless folders at
revision zero. Concurrent retries return the same folder and its current title;
archiving that folder cannot turn its completed receipt into a new extraction.
The archive browser journey checks repeated extraction returns the same folder,
then separately injects the existing sibling-name conflict response.
After extraction, Documents refreshes the space's loaded folder lists as well as
the root metadata, so new descendants appear without a reload or realtime event.
Conversion rejects non-file sources with the existing invalid-request response
after source and destination admission, before looking for an attachment version.

Spreadsheet upload, page, head, creation receipt and parse job commit together.
The worker commits the import journal marker, saved version and head together.
Its marker records the exact saved version for retries. An interrupted older
import marker can finish its missing saved version without replaying the marker
or replacing later edits. The optional engine rendition is retried independently
against that same version, so a missing acknowledgement cannot duplicate it.

Document deletion first archives the exact locked page set and records cleanup
in that transaction. `AttachmentDeletionReceipt` then owns each retired
attachment's immutable original/thumbnail keys, byte counts and accounting scope.
FileService retries leased receipts and settles their negative usage once, after
storage deletion succeeds. A rolled-back archive never deletes bytes. The API
maintenance loop and retired-agent sweep resume this work after restart.

This is attachment-specific ownership. Public references, public generations and
their lifecycle remain owned by `files/public-objects.ts`; no shared generic
deletion abstraction is introduced. Folder-sync archive continues to retain
bytes for its existing recovery window and does not schedule immediate cleanup.

## Bounded spreadsheet operations

Conversion rejects oversized metadata before opening storage. The stream reader
also counts actual bytes, detects the format from its prefix, and stops at the
existing 16 MiB XLSX / 32 MiB CSV limits even when metadata understates the size.

Regex matching and replacement execute in a terminable worker, with a two-second
deadline for the whole operation. The existing supported syntax, Unicode and
replacement captures remain available. A timeout produces no partial edit.
Spreadsheet mutations use a transaction-local model; the shared cache receives
the resulting model only after commit and never replaces a newer committed seq
with an older continuation.

## Focused checks

On Maxis, generate Prisma after applying the migration to an isolated test
database, export that `DATABASE_URL` and the standard test encryption variables,
then run worker before API:

```sh
pnpm exec turbo run test:document-safety --filter=@nessie/knowledge --filter=@nessie/runtime --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:document-safety --filter=@nessie/api --concurrency=1
```

The gate covers transaction rollback, concurrent transformations, lost completion
acknowledgements, full source lineage, folder renames, team/requester polling,
regex deadlines, lying stream metadata and failed storage/accounting retries.
Run applicable lint, typecheck and build checks for the changed knowledge,
runtime, API and worker dependency graphs, including rebuilding the worker.
Validate the Prisma migration/upgrade path and translation/release-note gates.

Browser checks remain local: `test:e2e:archive-documents`, `test:e2e:spreadsheets`,
`test:e2e:attachment-docs` and `test:e2e:documents-context-menu` in `@nessie/admin`.
Also manually exercise restricted source → extraction/conversion → rename →
list/search/share/move as an authorized reader and an unrelated team member;
retry after a lost response; delete through a storage failure and observe cleanup
after recovery. Check warm and reloaded workbook reads after a rejected edit.

Only Delete-dialog copy changes visibly: single file, folder and bulk deletion
no longer promise immediate storage removal, in all seven supported locales.
Capture matching Before/After states for those dialogs on desktop and phone
before the integrating PR. The Documents guide explains retries and inherited
access. No native source or native build input changes; native builds are outside
this task's verification scope.
