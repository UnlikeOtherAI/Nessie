# Clients import API

Clients → Contacts → Add contacts owns this person-authorized create-only
workflow ([what a person sees](client-import.md)). The shared request and
response schemas live in `packages/schemas/src/comms-customer-imports.ts`;
lists and sign-in sources are in
[their own standard](standards/comms-contact-lists.md).

All routes use `/api/comms/customer-imports`. Mutations require a current human
session and the ordinary mutation-origin check. Every request checks ownership,
current destination team entitlement/authority and live exact document version
access. There is no unattended worker. CRM profiles remain in the provider.
Import responses use `Cache-Control: no-store`.

| Method / suffix | Request | Result |
| --- | --- | --- |
| GET `/sources` | Optional `query`, `cursor` | Entitled saved file/native spreadsheet versions |
| POST `/` | `CommsCustomerImportCreate` | Staged batch with sheets, source hash/version/save time; `reading` for another service |
| POST `/:id/read` | `{}` | Up to twenty seconds of another service's pages; repeat while `reading` |
| POST `/:id/prepare` | `{}` | Sheet and heading chosen, mapping suggested and saved if whole, every row checked |
| GET `/:id/people` | Optional `afterOrdinal`, `limit` (max 1,000) | The staged people to check, with why a row cannot be added |
| PUT `/:id/choice` | `{includedOrdinals, listId}` | Which rows are added and the list they join |
| GET `/:id` | Optional `afterOrdinal`, `limit` (max 200) | Read-only progress, receipts and preview |
| POST `/:id/preview` | `{sheet, headerRow}` | Selected literal table, live properties and model mapping |
| POST `/:id/suggest` | `{}` | Retry the model suggestion; manual state on error |
| PUT `/:id/mapping` | `{mappings}` | Structurally validated mapping and hash |
| POST `/:id/validate` | `{}` | Every row checked through the import conversion path; no mutations |
| POST `/:id/confirm` | `{}` | Prepare explicit new text properties, re-read schema, then ready |
| POST `/:id/execute-next-page` | `{mappingHash}` | At most five authenticated row operations |
| POST `/:id/retry-row` | `{mappingHash,ordinal}` | Deliberate eligible DeepCRM replay within 24 hours |
| POST `/:id/cancel` | `{}` | Cancel and clear encrypted source staging |
| GET `/:id/issues.csv` | None | Formula-safe source ordinals and bounded issue reasons |

## Sources

`source.kind` is `upload`, `document`, `text`, `mailchimp`, `linkedin` or
`hubspot`. Every kind is staged as one table and takes the same path from
there.

- `text` carries up to 30,000 characters. One model call reads the people out
  of it into fixed columns (first name, last name, email, phone, company, job
  title). It answers `IMPORT_TEXT_UNAVAILABLE` without a model,
  `IMPORT_TEXT_NO_PEOPLE` for none, `IMPORT_TEXT_TOO_LONG` when the answer was
  cut off, and `IMPORT_TEXT_FAILED` otherwise; none of them stages anything.
  Only the text's hash is kept.
- `mailchimp` names a sign-in session and an audience; `linkedin` a sign-in
  session; `hubspot` a list id or `null` for every contact. The batch is
  created `reading` with `reading.rows`, and `POST /:id/read` fills the table
  until the state is `source`. The service's own field names are the
  headings. A value too long to stage marks its row instead of being cut.
  `IMPORT_REMOTE_UNAUTHORIZED` means the sign-in or connection no longer
  allows the read, `IMPORT_REMOTE_BUSY` a rate limit, `IMPORT_REMOTE_TOO_LARGE`
  more people than one import takes.
- An upload may be a `.zip` of CSV tables, as LinkedIn hands a member their
  connections: its `Connections.csv` when it names one, else the only CSV in
  it, else `ARCHIVE_TABLE`. The archive passes the same preflight as a
  workbook.

`POST /:id/prepare` takes the first sheet with a heading and something under
it. A heading is the first row with two values or more, which steps over an
export's preamble of notes; counting cells is all it does. It then does what
`preview`, `mapping` and `validate` do, with their guards. Where the model
cannot complete a mapping the batch stays at `mapping` with no hash, for the
person to finish.

A property of type `personal_name` may take several columns, joined in column
order with a space: a given name and a family name are one name. Every other
property takes one column.

`GET /:id/people` needs a saved mapping. It returns every row with something
in it, in source order: the cells that make the name, the first three other
mapped cells, and `issue` where the row cannot be added. `total`, `addable`
and `blank` count the whole selection. `PUT /:id/choice` names source rows
only, so it can be saved as often as the person changes their mind up to the
first write; a new table or mapping clears it. Rows left out never reach
conversion. `listId` must be a list of the batch's team.

Whether a person already exists is decided at the write: the provider is
asked for the row's email and phone immediately before each create. A match
is `skipped` with `EXISTING_IDENTITY` and the existing record's key, and
joins the chosen list as a created one does. The batch reports them as
`existingRows`.

Upload accepts filename and base64 bytes, not attachment IDs or URLs. Document
selection names both the page and its immutable saved version. Native sources
use that saved XLSX attachment, with its save time visible. Human destination
confirmation permits original ordinary files; a retained private-conversation
lineage cannot be widened into CRM. Such sources are refused before any model
processing or external mutation.

Columns keep zero-based original indexes; source row ordinals are one-based.
Mappings use `destination.kind` (`ignore`, `existing` with `key`, or `new` with
explicit lowercase snake-case `key` and `label`). New properties are text.
Required writable fields without defaults and the configured name require
mappings. Required derived/read-only fields remain unmappable and provider-owned.
A mapping edit invalidates validation/confirmation. Once row
execution starts, source and mappings are immutable.

The practical budgets are 8 MiB input, 32 MiB expanded ZIP content, 20 sheets,
10,000 rows, 100 columns, 4,000 characters per cell, five sample rows and 20,000
sample characters. The complete literal model input (headings, sample and CRM
metadata) is limited to 40,000 characters; oversized contexts require manual
mapping. Identity duplicate checks accept at most ten email/phone values per
row. ZIP preflight measures actual inflation under a native output cap and
checks entry directory/size consistency and rejects duplicate archive names
before SheetJS reads it. Parsing runs
in a worker with a ten-second deadline and a 256 MiB V8 heap cap. Two parser
workers are admitted per API process; further
requests receive retryable `PARSER_BUSY` rather than entering an unbounded queue.
Over-limit input fails; no rows or cells are silently truncated.
CSV uses quotes-aware structural detection of comma, semicolon or tab; ambiguous
delimiters are refused. Text supports UTF-8 and BOM-declared UTF-16LE/BE; invalid
or undeclared unsupported encodings are refused.

Pinned SheetJS 0.20.3 reads XLS/XLSX/XLSM/XLSB/ODS and CSV/TSV/TXT; the focused
suite generates and parses each claimed workbook format. Formulas/macros/links
are never evaluated. Formula-disabled comparison reads distinguish fabricated
parser placeholders from saved cached values, including a genuine cached zero.
Empty XLSX string formula caches are additionally verified from the bounded ZIP
worksheet XML using its workbook relationship; document types are refused.
An unrelated XML namespace cannot prove a cached value: the relationship and
cell/value namespaces must match the pinned reader's supported spreadsheet format.
An empty formula cache that another format cannot prove is an explicit
`UNCACHED_FORMULA` issue. Export plain values, recalculate and save as XLSX, or
ignore that column. No evaluator or guessed replacement value is used.

Staged source/preview contents are encrypted, expire after 24 hours and are
erased on completion, cancellation or the API maintenance sweep. Non-null
staging participates in the existing at-rest key-rotation inventory under its
batch-bound purpose; ciphertext compare-and-swap preserves concurrent changes
or erasure before an old root can be retired. Durable
receipts keep only row ordinals, provider keys and bounded issue codes/reasons.
Document batches also retain the attachment identity and a metadata fingerprint
of its immutable storage reference/digest/size. Reads recheck exact-version access
and this fingerprint without reopening file bytes.
`total = imported + skipped + invalid + failed + uncertain + pending`.
Provider permission/policy may still reject a row that passed validation.
Unknown writes remain uncertain. Stable DeepCRM row keys permit a deliberate
identical-argument replay within its 24-hour contract; HubSpot and new property
writes are never automatically retried. A read-only progress request never
executes another page.

Source choices use `nextCursor` to continue an entitled saved-version listing.
The cursor is the last scanned UUID; keyset comparison still advances if that
document is deleted between requests.
Property metadata includes an opaque fingerprint of validation/default/type
semantics so preparation detects changing definitions without copying defaults.
Validation checks all row values and in-file identities; existing CRM identities
are checked read-only immediately before each create.
Each property preparation rechecks source access, renews the database lease and
compares the original schema fingerprints after the new definition is read back.
Only the final live schema can confirm the rewritten existing-property mapping
as ready. Confirmation may return a new `mappingHash`; execution must use it.
HubSpot property-group read failures return `CRM_PROPERTY_DENIED` or
`CRM_PROPERTY_UNAVAILABLE` before any property POST; a later explicit confirm
may retry. An unknown property POST remains `PROPERTY_WRITE_UNCERTAIN` without
automatic replay, including after source-selection or mapping edits. A blocked
preparation cannot execute rows until confirmation succeeds; only an
already-started row execution may resume from blocked state.

The separate live customer field route
`GET /api/comms/customers/:provider/:teamId/:recordId/fields` returns
`CommsCustomerFieldsResponseSchema`, with current schema keys/labels/types and
bounded display values. It verifies the ordinary customer authority/record read
and the provider object type; DeepCRM redacted attributes remain absent. This
makes imported custom values inspectable from the ordinary record link without
storing a CRM profile in Nessie. The interactive record surface now uses the
shared `/api/comms/crm-records/contacts` schema/value editor; the bounded display
projection remains available to API callers. Both reads accept canonical local
team IDs and refuse ambiguous legacy external-team references.
The existing record detail read remains
independent: schema/property permission errors appear beside the live field
section rather than preventing the person from opening the base record.

Focused verification uses
`pnpm exec turbo run test:customer-imports --filter=@nessie/api --concurrency=2`
with `DATABASE_URL` supplied in the run environment for a dedicated disposable
database. This task builds dependencies first, runs uncached tests with two file
processes and includes existing customer provider/entitlement and at-rest
rotation regressions.
Backend tests prove policy and recovery using provider fixtures; they do not
claim writes under production CRM credentials or production deployment.
