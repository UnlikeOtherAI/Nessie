# Document editing through WebMCP and MCP

Documents retain one identity and their existing version history when an agent
edits them. The document kind selects the writer; extracted text is never a
replacement for an uploaded binary file.

New Word uploads imported as native documents use the rich-text editing path.
Their editable body is authoritative; the retained original `.docx` attachment
is available through the existing authorised version download and is not
rewritten by a native edit. Existing Word file pages keep the uploaded-file
editing path. Import behaviour and bounds are documented in
[document extraction](document-extraction.md#word-uploads-as-native-documents).

| Document | Page assistant / WebMCP | External MCP |
| --- | --- | --- |
| Rich-text document, including tables | Existing Edit action, registered Markdown editor and normal save | `nessie_doc_get` and `nessie_doc_update` |
| Native spreadsheet | `workbook_inspect`, `workbook_select`, `workbook_write`, `workbook_format` | Existing `nessie_sheet_*` tools |
| Wireframe package | `document_package_read` and `document_package_edit` | `nessie_doc_package_read` and `nessie_doc_package_edit` |
| Uploaded file, of any format | `document_file_read`, `document_file_stage`, `document_file_save` | `nessie_doc_source_read` and `nessie_doc_source_update` |

An open Documents pane or standalone window follows saved HTML and wireframe
YAML changes. The authenticated activity WebSocket signals directory changes,
and the document stream also signals a saved file or package. The window reads
the current version with the viewer's permissions and catches up on reconnect.
An HTML file saves itself as it is typed, in the code or on the page, and
takes another writer's version in place the moment it arrives, with what the
person typed since put on top of it
([knowledge-base requirements](../knowledge-base-requirements.md)). The
viewer's own save does not reload it.

## Active drafts and publication

New documents and uploaded files start with a draft. Each edit before
publication advances its `draftRevision` and the page revision while keeping
the draft's display number. Publishing makes those bytes immutable. The next
edit starts the draft above that publication. Existing stacks keep their
history, and the highest unpublished version is the active draft. A
spreadsheet snapshot and a wireframe package revision keep their own lifecycles.

A run that read a draft keeps going after that draft is edited, by the run itself
or by someone else. Its read records the `draftRevision`, and a higher one on the
same version counts as an edit (`knowledgeVersionBodyHolds`). Losing access to the
page, the version or one of its sources still stops the run, and so does text that
changed without a new revision.

The page row lock serializes content, location and publication. Editors carry
the last page revision or the file version ID and draft revision they read.
A stale save conflicts. Full body replacement through HTTP, MCP or `kb_draft_write`
requires the page revision from the caller's read of the active draft. File uploads send
the version ID and draft revision seen when the editor or upload dialog opened.
Restoring over an active draft requires its observed page revision. A
published-base amendment also requires access to that draft. A published-only
run can start a draft when no draft is open. If a draft is already open, a
document editor must resolve it in Documents before the run can retry.
The last editor and inherited restrictions stay on the draft. The Documents
change journal retains the editor, version number, draft revision and page revision for each write within its
retention window.

A durable reference, such as a run snapshot, a streamed document, a trigger
review, a research handoff or an annotation anchor, keeps its immutable revision and original blob. Its successor keeps
the same display number and advances the revision counter. Unpinned drafts
reuse the row and release replaced attachments through `FileService` after
commit. The write queues a durable retry before it commits. An attachment stays available while any version or other owner still
references it. Genuine drawer ownership protects a shared attachment even after
its last version reference disappears. Copied version sources use version ownership.
For an older copy, the writer detaches a drawer link only when the copy's audit and
storage records prove that it was created for the initial version. Deletion credits
the attachment's charged scope from the storage ledger.

Connected editors refresh when either the head ID or its draft revision
changes. Until the matching body arrives, a directory notification leaves the
cached write revision paired with the older bytes. A late save acknowledgement
leaves a newer displayed revision in place. Overlapping edits in HTML
Preview or Code pause automatic saving. The unsaved edit remains available
while the editor reconciles the source in Code and retries. A further revision
requires fresh reconciliation. If the changes overlap again, Code shows
the latest source and retains the earlier reconciliation separately. Exact-version
file links read retained revisions directly, including revisions hidden from the
version history.

File previews authorize one version snapshot and read the attachment from
that snapshot. Section continuations carry the same draft revision. A
mismatch asks the reader to reopen the file. A workbook's progress link applies
only to its saved source version and draft revision, including on export.

A pending publication card is bound to the page, space, version and revision
that were submitted. Repeating the same request reuses the pending card in its
original conversation. A save that advances the page revision invalidates the request. Ask again to submit
the latest draft. A click on the earlier card returns a conflict and cannot
publish the newer draft.

## The designer's conversation

A wireframe package and an HTML file each have a conversation with the
**Web Designer** beside them (`wireframe-designer`; the slug predates HTML
pages). It is on the left of the document whenever there is room, and **Chat**
in the document's bar shows or hides it. How a person works in it, and how the
page changes while the answer is being written, is the
[design studio](design-studio.md). It is one private thread per person and
document, created by
`POST /api/v1/knowledge/pages/:pageId/design-conversation` after the write check. Each send carries the document it was composed for, and
the designer's tools refuse any other. What it saves is shared with everyone
who can open the document; the conversation is not
([wireframe packages](../plans/2026-11-04-wireframe-packages.md#private-authoring-and-shared-output)).

| Document | The designer reads with | and saves with |
| --- | --- | --- |
| Wireframe package | `wireframe_package_read` | `wireframe_package_edit` |
| HTML file | `html_file_read` | `html_file_edit` |

`html_file_read` returns the saved text in slices of up to 16,000 characters
with its `versionId` and `draftRevision`, or every place a literal text occurs. `html_file_edit`
takes that `versionId` and `draftRevision` and up to 32 find-and-replace pairs. Each `find` must
occur exactly once in the text the pairs before it left. The pairs save
together in a single draft revision, and every byte outside the matches
stays as written, a byte order mark included. `content` replaces the whole
file instead. A newer version refuses the save and asks for a fresh read. The
saved version goes through the same `addFileVersion` writer as an upload, is
queued for text extraction, and reaches open windows as `file.changed`.
Files over 2 MiB and files that are not UTF-8 HTML are refused
(`readHtmlSource` in `@nessie/knowledge`, shared with `nessie_doc_source_*`).

`wireframe_package_edit` takes `files`, one string of whole files, each after a
line `=== content/pages/home.yaml`, and `operations` for find-and-replace,
deletes and the style. Both land in one revision.

Any other agent that holds these two tools uses them under its own document
permissions.

The designer starts from the saved file. The person's typing saves itself a
second after it rests, and putting the cursor in the chat's message box saves
it at once; if a save is refused, the bar says so and the text stays. An open
HTML file takes the designer's version in place: the page and the code change,
the chat and the chosen view stay, and what the person typed meanwhile goes on
top of it. While the designer reads the file it is in the presence strip, and
while it saves it is named as editing (`announcePageRead`, `writingInPage`). Opening
the chat creates the thread, so a writer who opens an HTML file in a wide
pane has one for that file from then on.

Use `nessie_doc_file_create` (`documents_write`) to upload a file to a writable
Documents space. Supply the filename, MIME type and complete base64 content,
and optionally a folder’s page id. The upload uses the same storage and access
rules as the Documents uploader.

For a small edit to a UTF-8 HTML file (including extracted `.htm` and `.html` files), call `nessie_doc_source_read` with
`pageId` and literal `find` text. The response includes a short excerpt, the
matched byte offset, whether the text occurs more than once, `versionId` and
`draftRevision`.
Call `nessie_doc_source_update` with `pageId`, that version as `baseVersionId`,
the revision as `baseDraftRevision`,
a unique `find`, and `replace`. Use an empty replacement to delete the match.
Each string can contain up to 12,000 UTF-8 bytes. A stale version requires
another read. The saved version preserves every byte outside the match.

Set `archiveMode` when uploading an archive through a connected MCP client.

| Mode | Result |
| --- | --- |
| `keep` (default) | Store the original file. |
| `extract` | Store the original `.zip` and unpack its files into a sibling folder. The receipt includes `extraction.folderId`. |
| `wireframe` | Import a `.wf.zip` of up to 8 MiB as a package editable with `nessie_doc_package_edit`. |

All three modes use the connection's `documents_write` grant and selected team.
If extraction fails after saving the ZIP, the error includes `persisted: true`,
`pageId`, `versionId` and `attachmentId`. Use the saved archive in Documents
to retry extraction after resolving the error.

The page assistant's home is the existing document screen, including a standalone
document window. Its doorway is that screen's shared Help/Chat action. The same
source tools work for HTML, Markdown, plain text, PDF, Office documents, images
and other uploaded formats. There is no filename or MIME allowlist. Binary edits
require a format-aware editor to produce a valid replacement file; these tools
transport the original source and edited file. They do not add an in-browser PDF
or Office authoring engine.

Source transfers are limited to 10 MiB; the ordinary Markdown import limit remains
5 MiB. Existing storage, quota and document restrictions still apply. Page tools
stage bounded chunks in the open document's browser memory, so the WebMCP argument
limit does not restrict a file to one small message. Staging has no durable effect.
Only a complete upload can save, and only the normal file upload's successful
response reports `persisted: true`.

Reads return an observation tied to the current source version. Continue a file
read with that observation, or with `versionId` and `draftRevision` on MCP.
MCP continuation reads request only their inclusive byte range through
`FileService.openStream`; filesystem, S3 and GCS backends fetch that range
directly rather than replaying preceding bytes. Empty end-of-file reads do
not open a storage stream.
WebMCP text-read offsets are UTF-16 character offsets; binary-read and staging
offsets are bytes. Text chunks retain a UTF-8 BOM and stop before splitting a Unicode character. Staging
requires contiguous chunks and the complete encoded byte length. A draft
revision change, navigation, team retirement, permission loss or covering business dialog
prevents an old observation from authorizing a write. HTML typing not yet
saved, or text being edited on the page, also prevents source replacement. The filename and MIME come from the original
source, and every save names the source version it amended. The API exposes
`Content-Disposition` to allowed browser origins so a document's display title
cannot replace its original filename during a cross-origin source edit.
A server version conflict refreshes the document metadata before returning a
structured refusal, so a fresh read can amend the newer source without losing it.

Wireframe operations use the shared `PackageDeltaSchema` and package writer.
For an external MCP edit, call `nessie_doc_package_read` with `reads` to
inspect up to 16 named files at once. Give each entry a `path`, a literal
`find` and a small `maxChars` to see the surrounding YAML. When several files
need the same change, send one `edit_files` operation to
`nessie_doc_package_edit` with `paths`, `find` and `replace`. Each selected
file must contain the text exactly once. A package has its own revision;
changes in different packages need separate saves.

For a local HTML mockup, keep editing the original HTML and upload a new
version of the same page. Keep the version ID from the previous receipt so
a conflicting edit is detected. Source reads are for retrieving bytes the
editor needs. A local editor that already has the file and its base version
can send the replacement directly.

WebMCP requires reading an existing file before editing or deleting it. Package
revisions refuse concurrent edits; exact replacements must match once and all
operations commit together. The normal query invalidation refreshes the preview
and Files view after a save.

External MCP tools use `documents_read` or `documents_write`, the selected team's
space/page-share predicates, source-disclosure filtering and the policy engine.
`nessie_doc_get` advertises the appropriate editing tools for the returned kind.
File source writes use the same storage, rollback, compare-and-swap, extraction
and indexing path as a human file-version upload, with MCP audit attribution.
A paired human editor needs the agent's own field authority to save a core
file. That save creates a draft. Only the person can choose the version
on About. `nessie_agent_get` returns the path there when a draft is pending. Worker tools cannot edit core files.

`nessie_doc_update` edits native document bodies; it directs file, spreadsheet and
package callers to their own writers instead of accepting a misleading body
change. A readable published projection does not authorize reading the original
file or writing hidden drafts.

Run the active-draft database gate with `DATABASE_URL` pointing to an isolated
migrated Postgres instance:

```sh
pnpm exec turbo run test:active-document-drafts --filter=@nessie/knowledge --filter=@nessie/api
```

The gate covers draft identity and numbering, published and pinned bytes,
optimistic concurrency, release of replaced files, approval superseding and
both decisions in the About tab. The other editing gates are catalogued in
[focused verification](../testing/focused-gates.md#document-editing-through-agents).

## Upload local files from a terminal

From a Nessie checkout, set `NESSIE_API_URL` to the instance origin and
`NESSIE_ACCESS_TOKEN` to a valid Nessie bearer for the team that owns the
destination. Run the script with Node.js 22 or newer. With `--help` it lists
every command without requiring a session.

```sh
node scripts/nessie-doc-upload.mjs upload --space SPACE_ID design.html notes.md
node scripts/nessie-doc-upload.mjs upload --space SPACE_ID --parent FOLDER_PAGE_ID --zip extract files.zip
node scripts/nessie-doc-upload.mjs upload --space SPACE_ID ERP.wf.zip
```

`upload` prints a JSON receipt with the page and version IDs for each saved
file. A normal ZIP keeps its uploaded bytes. With `--zip extract`, Nessie also
creates a sibling folder and preserves the archive's folder hierarchy.
A `.wf.zip` is an editable wireframe import. It contains `package.json` and
YAML files under `content/`, including a page under `content/pages/`.
The wireframe preview renders from those files. A local HTML document is
uploaded as a separate file.

```sh
node scripts/nessie-doc-upload.mjs update --page PAGE_ID --base-version VERSION_ID --publish design.html
node scripts/nessie-doc-upload.mjs update --page PAGE_ID --base-version VERSION_ID --publish ERP.wf.zip
node scripts/nessie-doc-upload.mjs update --page PAGE_ID --base-version VERSION_ID --package-path content/pages/home.yaml home.yaml
```

`update` keeps the page ID and uses the document's versioned writer.
Use the version ID and `--base-draft-revision` from the edit’s starting point
to refuse a stale local edit.
Supply a Markdown file when editing a native text document.
For a wireframe, pass the whole `.wf.zip` to replace its contents or name one
logical YAML path to add or update it. `--publish` uses the same permissions as
Publish in Documents and targets the saved version.

If extraction or publication fails after a save, take the page and version
IDs from the last receipt. Resolve the reported error and retry only the
remaining step.

```sh
node scripts/nessie-doc-upload.mjs extract --page PAGE_ID --base-version VERSION_ID
node scripts/nessie-doc-upload.mjs publish --page PAGE_ID --base-version VERSION_ID
```
