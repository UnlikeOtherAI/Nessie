# Reading uploaded documents

Documents owns uploaded files. Its existing upload/version flow queues
`document.index` for indexing (older queued `knowledge.extract` jobs retain their original receipts); agents read the same stored files through
`attachment_read` from chat, ticket files, downloads and saved mail attachments.
`kb_page_read` opens an admitted file version directly through these same readers,
with its existing character ranges and continuation offset. It never sends a
knowledge file through the generic attachment route, which denies space-owned bytes.
The existing attachment admission and source-provenance checks run before bytes
are opened. There is no separate document-upload surface or identity store.

## Word uploads as native documents

New `.docx` uploads in Documents, including a project's Docs tab and **Save to
Docs** from a chat attachment, become native editable documents. The API enables
the import at the canonical knowledge creation boundary. Existing file pages
and computer folder-sync uploads retain their original file contract.

Mammoth converts the uploaded bytes to semantic HTML once. Headings, lists,
tables, links and supported embedded raster images use the existing native
document editor and reader. The original attachment remains on the document's
versions; subsequent edits change the native body, not that attachment. Native
body integrity remains independent of the original file's digest. Native
indexing reads the body and does not enqueue a file extraction that could
replace it with plain text.

The document shows **Formatting may differ from the original.** and **Download
original**. Download uses the existing exact-version file route and its page,
team and source-disclosure checks. A published projection alone never grants
access to the original. No separate Word viewer or conversion dialog is added.

Import reads at most 10 MiB of source bytes and checks actual ZIP expansion
against 32 MiB and 2,000 entries. Converted HTML is capped at 5 MiB. External
file access is disabled; links are sanitised and inline images accept only
bounded raster data. Malformed or oversized imports fail without creating a
partial document. The native page update route allows a bounded 10 MiB JSON
request so imported images remain editable. These limits do not change the
other file upload or extraction limits below.

For native knowledge documents, an explicit `action=read` uses the same exact
version and character-offset read as an omitted action. File-only section,
search, research and notes controls return an actionable error naming a valid
native read; they never claim that an offset was returned when it was not.

## Local readers

PDF text is extracted page by page with the shared `worker/src/pdf-text.ts`
reader. DOCX uses Mammoth. Legacy Word uses `word-extractor`, including headers,
footers, notes and text boxes. Large XLSX/XLSM sources use the streaming ZIP/XML reader described below.
SheetJS 0.20.3 reads other spreadsheets, including Numbers cell values. Bounded ZIP/XML readers handle OpenDocument slides and
HWPX sections. Kreuzberg 4.10.2 supplies the remaining local readers:

| Family | Extensions |
| --- | --- |
| Word | doc, docx, docm, dot, dotx, dotm, rtf |
| Spreadsheets | xls, xlsx, xlsm, xlsb, ods |
| Presentations | ppt, pptx, pptm, ppsx, odp |
| Apple iWork | pages, numbers, key |
| OpenDocument text | odt, ott |
| Books | epub, fb2 |
| Mail documents | eml, msg |
| Hangul | hwp, hwpx |

Text/source formats keep their streaming reader. A single shared classifier in
`@nessie/schemas` controls upload admission, indexing and the attachment tool.
RTF is parsed before the generic `text/*` branch, so its control words never
masquerade as the document's text. Readers return document text and tables;
they do not execute macros or open document links. Password-protected,
unsupported and malformed documents can still fail and are never advertised as
complete extractions. Embedded illustrations in non-PDF formats are not OCR'd.

Local Office/iWork readers run in a disposable child process with a 60-second
hard deadline, a 512 MiB JavaScript heap for direct small-file reads.
The heap limit does not bound the native library's allocations. Input is capped
at 20 MiB; output at 500,000 characters. Spreadsheet sheets read up to
10,001 rows and mark a truncated sheet; formulas are not executed. Attachment document text supports the
same Unicode character offset/limit as ordinary text files. PDFs show at most
the first 40 pages and the existing tool text budget; legacy indexing accepts at most
1,000 PDF pages and the existing 500,000-character chunking cap. Larger sources and explicit section reads use the process below.

## Mistral OCR 4.1

Extraction always tries the PDF text layer first. OCR selects zero-based pages
with no readable text, more than 5% replacement glyphs, failed local rendering,
or raster imagery covering at least 20% of a page. This catches a scan beside
native text and an image-heavy page with a readable heading. Small logos do
not alone trigger OCR. Grouped/repeated image placements are conservatively
selected because their coverage is uncertain. These are structural extraction
signals, not natural-language intent classification.

`worker/src/documents/mistral-ocr.ts` sends only selected pages to
`POST ${LEDGER_PUBLIC_URL}/v1/mistral-ocr/ocr` with model
`mistral-ocr-4-1`, the existing product `LEDGER_PROXY_TOKEN`, and the signed
`X-Nessie-Context`/`X-UOA-Delegation` from the originating user/team/run/tool.
Ledger must grant the Nessie product key the exact `mistral-ocr` service,
`mistral-ocr-4-1` model and `ocr` endpoint. Ledger owns provider credentials,
commercial admission and page metering; Nessie never accepts a Mistral API key
or invents a page price. Bytes are inline data, never a public download URL.
Direct reads and legacy jobs send the original PDF bytes with the page selection. The new section pipeline physically copies one selected page into a separate PDF before dispatch, preserving the original page number in its cache. Batches contain at
most 50 pages, have stable dispatch identifiers, refuse redirects, use a
90-second deadline and cap each response at 8 MiB.

Native text remains in page order. On an OCR'd page its native text is retained
alongside the recognized content. Page indexes are validated; unexpected,
duplicate or missing page receipts fail the extraction. Damaged or encrypted
files that the local parser cannot open are refused before provider dispatch;
a verified page count bounds every paid call. With no OCR configuration or
a provider failure, attachment reads mark the result **INCOMPLETE** and retain
any local text. Knowledge jobs throw so queue retry can recover; they do not
silently index a successful partial result. Existing files are not swept for a backfill. Opening a readable preview or
requesting sections prepares them on demand; retry indexing or upload a new
version to run the shared indexing pipeline.

The live Nessie runtime key was granted only the `mistral-ocr-4-1` model and
`ocr` endpoint on 25 October 2026 through Ledger's audited token-service writer;
all other saved scopes were verified unchanged.

Before indexing sends bytes to OCR, it checks the saved page's team against the
captured origin and uses the existing knowledge-source admission gate. A private
source omitted from deployment inference cannot be sent to external OCR.
Attachment reads on a captured personal inference source also keep document
bytes off the external OCR provider and report that limitation explicitly.

## Verification

Run `pnpm exec turbo run test:document-workflow test:document-extraction --filter=@nessie/worker
--concurrency=2` with `DATABASE_URL` exported. The focused gate covers real PDFs,
iWork containers, Word/RTF/OpenDocument readers, mixed-page recovery, incomplete
results, receipt validation and signed Ledger requests with a recording transport.
It makes no live provider calls. The `test:document-workflow` task on API and knowledge covers the contents route, team/version boundaries and indexing state; admin covers the cache-key contract and indexing limit copy. Run the headless admin `test:e2e:document-preview` journey locally for viewer evidence. The worker must be rebuilt after changing this
pipeline because local mode loads its `dist`.

The backend image uses `node:22-trixie-slim`: Kreuzberg's Linux native binding
requires glibc 2.39 and `GLIBCXX_3.4.31`, which Node 22's default Bookworm slim
does not provide. Every backend image build runs
`node scripts/check-document-readers.mjs` against its compiled worker and real
document fixtures. This catches missing bindings and incompatible system
libraries before the image can be promoted.

## Whole-file reading and research

`attachment_read` and `kb_page_read` accept `action=read|search|research|notes`,
`section`, `query`, `question`, `researchId` and explicit `retry`.
Research is a machine-only agent operation; its human entry point is asking an
agent about an attached or saved document in the existing conversation. Files above the
20 MiB direct-read bound automatically prepare sections. Smaller files can use
these controls to read beyond the direct 40-page or 500,000-character preview.
Follow `nextSection` until preparation is complete and the cursor is null;
partial sections never certify that the whole file has been read.

The shared pipeline accepts sources up to 128 MiB, 25,000 PDF pages and
50 million extracted Unicode characters for whole-output readers, or 250 million
for streaming XLSX/XLSM and plain text. These are persisted-output quotas; neither
quota raises the child memory limit. Sections contain at most 6,000 Unicode
characters. A disposable reader uses a 512 MiB JavaScript heap, a 180-second
per-step deadline and IPC backpressure. Source streams are copied with backpressure to a private scratch file outside the
checkout, enforcing the 128 MiB cap against actual bytes. Only its path crosses
IPC. Scratch files are removed after the child exits on success, failure or
cancellation. PDF and non-streaming Office libraries still buffer this bounded
source inside the isolated child; their native allocations are not bounded by
the JavaScript heap.

XLSX/XLSM sections read worksheet XML incrementally in workbook sheet order.
Both Transitional and Strict OOXML SpreadsheetML namespaces are supported across
workbooks, worksheets, shared/rich strings and styles. Each part must have its
recognized root; unknown roots or namespaces fail explicitly instead of
certifying an empty extraction.
The reader retains at most one XML chunk and row, never a whole worksheet,
workbook object or complete CSV string. Shared and rich strings use a disk-backed
value store and fixed-width index with a 2,048-entry cache; cached values are
at most 4,096 UTF-16 units each. Inline/rich strings, sparse cell positions,
booleans and cached formula values are preserved in CSV rows under each sheet
name. Formatting, charts and formula execution are not part of this text view.
Relationships are resolved only to internal ZIP parts; links are never opened.
Duplicate/unsafe paths, encrypted parts, DOCTYPE, malformed indexes and cell/row
order fail explicitly. Archives admit at most 10,000 entries, 2 GiB declared
expansion and 1 GiB per part; streamed actual bytes must also match those bounds.
XML tokens/cell values are capped at 128 KiB, nesting at 256 elements, and one
row's decoded values at 4 MiB.
These are processing/disk bounds, not permission to expand them into memory.
Other Office containers retain their existing ZIP expansion safeguards.

The first complete section is acknowledged immediately, then batches contain at
most 20 sections. The existing viewer fetches one 6,000-character section (or up
to ten search excerpts); it never fetches the source workbook for text preview.
The XLSX/XLSM-only `sections-v2` cache revision prepares a fresh derivative when an old workbook
reader failed, without deleting its extraction, saved sections or source version.
Other formats retain their existing cache revision, including paid PDF OCR results
and existing text derivatives; streaming text changes apply on new preparation,
without an eager backfill.
A v2 retry replays the deterministic stream and skips only its committed prefix.
The memory probe `node --import tsx worker/scripts/measure-spreadsheet-streaming.mjs
<source.xlsx>` reports first-section time, section counts, digest and child peak
RSS under the same 512 MiB heap, with source spool time reported separately and
without printing source values. Add `--legacy` to reproduce the prior whole-workbook
reader under the same heap. `worker/scripts/check-spreadsheet-value-parity.mjs`
compares hashed A:C values at selected row numbers against the independent
.NET XmlReader streaming reference on the Windows verification host; it prints
counts and hashes only. That reference checks inline-string first-sheet sources.

`document.extract` persists each acknowledged PDF page or Office batch. A
claim token fences an older worker; retries resume after the saved prefix.
A final worker lease that dies without a handler receipt is detected from the
queue state and exposes retry instead of leaving a permanent Preparing screen.
The immutable attachment metadata and reader revision identify the cache.
OCR dispatch IDs include the extraction and original page, so resume keeps the
same paid-operation identity. Unsupported, encrypted, oversized or damaged
content fails explicitly while preserving completed sections. Stop requests
are checked between steps. Personal/local inference never authorizes external
OCR or indexing recovery merely by asking for section access.

Literal `search` scans every prepared section, including phrases crossing a
section boundary within the same page, and reports whether preparation
is complete. Research uses the exact requested question with the run's utility
model: on the organisation's models the Low tier of the run's team, resolved
through the installation's plan under the team's residency once per physical
run, at that tier's effort; on a person's own model, the run's own model. A
narrow, smaller model reads bounded excerpts well, and the reduce step only
combines saved notes. It runs on the existing utility inference path. It reads three
sections per step, saves findings and actual model/provider/run receipts, then
combines at most six saved notes per step. Intermediate replies carry progress;
the main agent receives the combined result when complete, avoiding repeated
reads of every helper note. Explicit `notes` access retains all saved findings.
Repeat with the returned research ID
until complete; `notes` pages through the underlying findings. This supports
summaries and structured extraction, with section references and explicit
coverage. A summary can omit detail; exact source sections and notes remain
available. Substantial background work uses the existing `spawn_subtask` worker
and continuation contract. Generic workers still inherit their parent's model.
Personal and local inference keep their own inference lane.

Every API or agent read rechecks the original version/attachment access before
returning cached derivatives. Research is also scoped to its organisation,
conversation, agent and effective human principal. No new tool grant or human
identity store is introduced. New file indexing shares this cache; the global
knowledge semantic index retains its normalized 500,000-character projection.
Full-file section search/research is the path for content beyond that projection.
Failed indexing dependencies can recover through new normal queue jobs after
preparation succeeds; old failed receipts are retained.

## Documents viewer

The existing Documents file viewer owns readable Office, iWork, OpenDocument,
book, mail and Hangul previews. The file row and version history remain the
entry points. It shows preparation, failure/retry, empty and oversized states,
full-file literal search, section navigation and the original download action.
Readable text and tables may differ from the original layout; embedded
non-PDF illustrations are not promised. Existing PDF, image, audio, video,
HTML, Markdown and plain-text viewers keep their renderers. Unsupported binary
formats retain download access rather than claiming a readable preview.
