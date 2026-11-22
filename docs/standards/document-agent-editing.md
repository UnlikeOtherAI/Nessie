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

Use `nessie_doc_file_create` (`documents_write`) to upload a file to a writable
Documents space. Supply the filename, MIME type and complete base64 content,
and optionally a folder’s page id. The upload uses the same storage and access
rules as the Documents uploader.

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
read with that observation, or with `versionId` on MCP.
MCP continuation reads request only their inclusive byte range through
`FileService.openStream`; filesystem, S3 and GCS backends fetch that range
directly rather than replaying preceding bytes. Empty end-of-file reads do
not open a storage stream.
WebMCP text-read offsets are UTF-16 character offsets; binary-read and staging
offsets are bytes. Text chunks retain a UTF-8 BOM and stop before splitting a Unicode character. Staging
requires contiguous chunks and the complete encoded byte length. A version
change, navigation, team retirement, permission loss or covering business dialog
prevents an old observation from authorizing a write. Unsaved inline HTML edits
also prevent source replacement. The filename and MIME come from the original
source, and every save names the source version it amended. The API exposes
`Content-Disposition` to allowed browser origins so a document's display title
cannot replace its original filename during a cross-origin source edit.
A server version conflict refreshes the document metadata before returning a
structured refusal, so a fresh read can amend the newer source without losing it.

Wireframe operations use the shared `PackageDeltaSchema` and package writer.
WebMCP requires reading an existing file before editing or deleting it. Package
revisions refuse concurrent edits; exact replacements must match once and all
operations commit together. The normal query invalidation refreshes the preview
and Files view after a save.

External MCP tools use `documents_read` or `documents_write`, the selected team's
space/page-share predicates, source-disclosure filtering and the policy engine.
`nessie_doc_get` advertises the appropriate editing tools for the returned kind.
File source writes use the same storage, rollback, compare-and-swap, extraction
and indexing path as a human file-version upload, with MCP audit attribution.
They cannot edit active agent instruction files through this general source
writer. A document type never bypasses a protected document's separate permissions.

`nessie_doc_update` edits native document bodies; it directs file, spreadsheet and
package callers to their own writers instead of accepting a misleading body
change. A readable published projection does not authorize reading the original
file or writing hidden drafts.

Verification is catalogued in [focused gates](../testing/focused-gates.md#document-editing-through-agents).
