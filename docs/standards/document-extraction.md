# Reading uploaded documents

Documents owns uploaded files. Its existing upload/version flow queues
`knowledge.extract` for indexing; agents read the same stored files through
`attachment_read` from chat, ticket files, downloads and saved mail attachments.
`kb_page_read` opens an admitted file version directly through these same readers,
with its existing character ranges and continuation offset. It never sends a
knowledge file through the generic attachment route, which denies space-owned bytes.
The existing attachment admission and source-provenance checks run before bytes
are opened. There is no separate document-upload surface or identity store.

## Local readers

PDF text is extracted page by page with the shared `worker/src/pdf-text.ts`
reader. DOCX uses Mammoth. Legacy Word uses `word-extractor`, including headers,
footers, notes and text boxes. SheetJS 0.20.3 reads spreadsheets, including
Numbers cell values. Bounded ZIP/XML readers handle OpenDocument slides and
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
`@nessie/knowledge` controls upload admission, indexing and the attachment tool.
RTF is parsed before the generic `text/*` branch, so its control words never
masquerade as the document's text. Readers return document text and tables;
they do not execute macros or open document links. Password-protected,
unsupported and malformed documents can still fail and are never advertised as
complete extractions. Embedded illustrations in non-PDF formats are not OCR'd.

Local Office/iWork readers run in a disposable child process with a 30-second
hard deadline, a 256 MiB JavaScript heap and no persistent extraction cache.
The heap limit does not bound the native library's allocations. Input is capped
at 20 MiB; output at 500,000 characters. Spreadsheet sheets read up to
10,001 rows and mark a truncated sheet; formulas are not executed. Attachment document text supports the
same Unicode character offset/limit as ordinary text files. PDFs show at most
the first 40 pages and the existing tool text budget; indexing accepts at most
1,000 PDF pages and the existing 500,000-character chunking cap.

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
The original PDF bytes accompany the page selection; Mistral receives the
whole file, even though only selected pages are processed. Batches contain at
most 50 pages, have stable dispatch identifiers, refuse redirects, use a
90-second deadline and cap each response at 8 MiB.

Native text remains in page order. On an OCR'd page its native text is retained
alongside the recognized content. Page indexes are validated; unexpected,
duplicate or missing page receipts fail the extraction. Damaged or encrypted
files that the local parser cannot open are refused before provider dispatch;
a verified page count bounds every paid call. With no OCR configuration or
a provider failure, attachment reads mark the result **INCOMPLETE** and retain
any local text. Knowledge jobs throw so queue retry can recover; they do not
silently index a successful partial result. Existing files are not automatically
re-indexed by this change; upload a new version to run the current pipeline.

The live Nessie runtime key was granted only the `mistral-ocr-4-1` model and
`ocr` endpoint on 25 October 2026 through Ledger's audited token-service writer;
all other saved scopes were verified unchanged.

Before indexing sends bytes to OCR, it checks the saved page's team against the
captured origin and uses the existing knowledge-source admission gate. A private
source omitted from deployment inference cannot be sent to external OCR.
Attachment reads on a captured personal inference source also keep document
bytes off the external OCR provider and report that limitation explicitly.

## Verification

Run `pnpm exec turbo run test:document-extraction --filter=@nessie/worker
--concurrency=2` with `DATABASE_URL` exported. The focused gate covers real PDFs,
iWork containers, Word/RTF/OpenDocument readers, mixed-page recovery, incomplete
results, receipt validation and signed Ledger requests with a recording transport.
It makes no live provider calls. The worker must be rebuilt after changing this
pipeline because local mode loads its `dist`.

The backend image uses `node:22-trixie-slim`: Kreuzberg's Linux native binding
requires glibc 2.39 and `GLIBCXX_3.4.31`, which Node 22's default Bookworm slim
does not provide. Every backend image build runs
`node scripts/check-document-readers.mjs` against its compiled worker and real
document fixtures. This catches missing bindings and incompatible system
libraries before the image can be promoted.
