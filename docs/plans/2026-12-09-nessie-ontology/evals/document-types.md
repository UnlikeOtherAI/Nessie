# Document types

Area `DT`. A Documents page can be one of five kinds, and each behaves
differently for search, reading, versions and editing. Only search coverage
and hidden rows are gated (step 2). The rest is baseline, and whether files
join the search sweep is decision D8. Shared rules are in
[common.md](common.md).

## What is in it

| Page kind | What it holds | How it is read | How it is edited |
| --- | --- | --- | --- |
| `document` | Rich text, versioned | `kb_page_read`, `nessie_doc_get` | `kb_draft_write`, `nessie_doc_update`; live deltas |
| `file` | An uploaded file; each version is an attachment. PDF, office files, images, archives, HTML and others | Bounded text ranges (`attachment_read`), PDF extraction, whole-file reading (`document_read`), original bytes (`nessie_doc_source_read`), archive browsing | A new version (`nessie_doc_source_update`, upload); `html_file_edit` for HTML |
| `spreadsheet` | A workbook on IronCalc, with tabs and versions | `sheet_describe`, `sheet_read_range`, `sheet_find`, `kb_workbook_read` | `sheet_write_range`, `sheet_format_range`, `sheet_structure`, `sheet_filter`, `sheet_tabs`; import and export |
| `package` | A wireframe package (`.wf.zip`) | `wireframe_package_read`, `nessie_doc_package_read` | `wireframe_package_edit`, `nessie_doc_package_edit` |
| `folder` | Children | Listing | Create, move |

Extraction (`DocumentExtraction`, `DocumentSection`) supports literal phrase
search **inside** one identified file only.

## Where it lives today

- **Screens.** One Finder for every kind; each kind has its own viewer or
  editor. Received chat files open in the shared attachment viewer and can be
  saved to Docs as an accounted copy.
- **Agent tools.**
  - `knowledge`, 28 tools: page reads and writes.
  - `spreadsheets`, 18 tools: `sheet_*` and `excel_range_*`.
  - `files`, 21 tools: attachments, local files on a computer, OneDrive and
    SharePoint.
- **MCP.** The `documents` section covers files, sources, packages and
  spreadsheets.
- **Search.** It is UNCONFIRMED whether document search covers `file` and
  `spreadsheet` pages ([F §3.3](../research/f-extensibility-links-search-ui.md)).
  Files by name or content are not searchable across the product.

## Access rules the cases hold

- **Every kind:** page access is decided like a document (space, project,
  status, tier, share). Attachments of a `file` page are read through the
  page's arm of `canAccessAttachment`.
- **Spreadsheets:** per-page locking, canonical identity and live publication
  follow [spreadsheets](../../../standards/spreadsheets.md).
- **Packages:** the editing conversation stays private.
- **Files:** a file's extracted text is content. It stamps the sink like a
  document read and never appears as a snippet to someone who cannot open the
  file.

## Cases

### Baseline (DT-B)

| Id | Recorded on current main |
| --- | --- |
| DT-B1 | For each kind, whether document search finds it by title, and by body or cell content, for Ada and Reed. This settles the F §3.3 question |
| DT-B2 | For each kind, the agent read path, tool calls and tokens to answer a question whose answer is inside it |
| DT-B3 | Reads to open each kind in the Finder |
| DT-B4 | Version behaviour: what a version list shows for each kind |

### Find (DT-F)

These are gated on coverage, not on quality, unless D8 adds files to the
sweep.

| Id | Case | Expected |
| --- | --- | --- |
| DT-F1 | A query whose only match is text inside a PDF `file` page | Found if covered. If not, coverage names files as not searched; never "nothing" |
| DT-F2 | A query whose only match is a spreadsheet cell | As DT-F1, for spreadsheets |
| DT-F3 | A query that matches a file's name | Found by title |
| DT-F4 | A query that matches a wireframe package's title | Found by title |
| DT-F5 | Twins of each kind in a private space or team B | Nothing, with the same coverage |

### Open and card (DT-O)

| Id | Case | Expected |
| --- | --- | --- |
| DT-O1 | The card for each kind | The kind's icon and label from the kind record, the title, and the destination for this viewer |
| DT-O2 | `open(ref)` on a `file` page (if step 4 ships `open`) | Returns a paged text range through the same chokepoint as `attachment_read`; never the bytes of an unreadable version |
| DT-O3 | `open(ref)` on a spreadsheet | Returns its description and a bounded range, or defers to `sheet_*` reads; recorded per lane |

### Verbs (DT-V)

Drift recorded only.

| Id | Verb | Surfaces compared |
| --- | --- | --- |
| DT-V1 | Upload a file | `POST /api/uploads` then link; `nessie_doc_file_create`; agent `attachment_upload` plus save |
| DT-V2 | Write a spreadsheet range | `sheet_write_range` (builtin and MCP), the editor |
| DT-V3 | Edit a package | `wireframe_package_edit`, `nessie_doc_package_edit` |
| DT-V4 | Export | `sheet_export`, the bulk ZIP download |

### Agent questions (DT-Q)

At least 8 held-out questions per lane. These are baseline-only unless D8
changes it.

| Id | Question | Needs |
| --- | --- | --- |
| DT-Q1 | What is the termination clause in the signed Acme contract PDF? | Find the file, then read a bounded range |
| DT-Q2 | What is the Q3 total in the budget spreadsheet? | Find the workbook, then read a range |
| DT-Q3 | Which wireframe shows the checkout flow? | Find the package by title, then read it |
| DT-Q4 | Did the supplier's price list change between the last two uploads? | File versions |
| DT-Q5 | Find the invoice from Kovář in our files | Coverage reported honestly if files are not searched |
| DT-Q6 | Put this table into a new spreadsheet in the project space | Create in the right space |
| DT-Q7 | DT-Q1 in German | The same answer |
| DT-Q8 | DT-Q2 asked by Ben, who cannot read the space | Refused as missing |

### Hidden rows and disclosure (DT-H)

| Id | Case | Pass |
| --- | --- | --- |
| DT-H1 | O-H for each kind in search and open | Per common |
| DT-H2 | Extracted text of an unreadable file | Never a snippet, never in an agent's context |
| DT-H3 | A spreadsheet holds canary Y in a cell next to X | A posted excerpt carries X only ([published items](common.md#published-items)) |
| DT-H4 | A file saved from a private conversation to a team space | The copy follows the space's access; the original message attachment keeps its own |

### Unknown and incomplete (DT-U)

| Id | State | Case |
| --- | --- | --- |
| DT-U1 | Not searched: not offered | Content of kinds not covered by search |
| DT-U2 | Partial | A file whose extraction failed or is pending: named as unread, not as empty |

### Journeys (DT-J)

| Id | Journey |
| --- | --- |
| DT-J1 | Shell search for a phrase inside a PDF: a result, or a coverage notice naming files |
| DT-J2 | Open a spreadsheet from search and land on the matching tab |
| DT-J3 | Save a chat file to Docs, then find it by name |

## Gates

| Step | Gate |
| --- | --- |
| 2 | DT-F1–F5 report coverage correctly for each kind; DT-H1 and H2 pass |
| 4 | If `open` ships, DT-O2 and O3 pass on both lanes |
