# Clients spreadsheet import API

Clients → Contacts → Import owns this person-authorized create-only workflow.
The shared request and response schemas live in
`packages/schemas/src/comms-customer-imports.ts`.

All routes use `/api/comms/customer-imports`. Mutations require a current human
session and the ordinary mutation-origin check. Every request checks ownership,
current destination team entitlement/authority and live exact document version
access. There is no unattended worker. CRM profiles remain in the provider.

| Method / suffix | Request | Result |
| --- | --- | --- |
| GET `/sources` | Optional `query`, `cursor` | Entitled saved file/native spreadsheet versions |
| POST `/` | `CommsCustomerImportCreate` | Staged batch with sheets, source hash/version/save time |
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

Upload accepts filename and base64 bytes, not attachment IDs or URLs. Document
selection names both the page and its immutable saved version. Native sources
use that saved XLSX attachment, with its save time visible. Human destination
confirmation permits original ordinary files; a retained private-conversation
lineage cannot be widened into CRM. Such sources are refused before any model
processing or external mutation.

Columns keep zero-based original indexes; source row ordinals are one-based.
Mappings use `destination.kind` (`ignore`, `existing` with `key`, or `new` with
explicit lowercase snake-case `key` and `label`). New properties are text.
Required writable fields without defaults, including the configured name,
require mappings. A mapping edit invalidates validation/confirmation. Once row
execution starts, source and mappings are immutable.

The practical budgets are 8 MiB input, 32 MiB expanded ZIP content, 20 sheets,
10,000 rows, 100 columns, 4,000 characters per cell, five sample rows and 20,000
sample characters. The complete literal model input (headings, sample and CRM
metadata) is limited to 40,000 characters; oversized contexts require manual
mapping. Identity duplicate checks accept at most ten email/phone values per
row. ZIP preflight measures actual inflation under a native output cap and
checks entry directory/size consistency before SheetJS reads it. Parsing runs in a worker with a ten-second deadline and a
memory cap. Over-limit input fails; no rows or cells are silently truncated.
Formulas/macros/links are never evaluated. Uncached formula cells are invalid.

Staged source/preview contents are encrypted, expire after 24 hours and are
erased on completion, cancellation or the API maintenance sweep. Durable
receipts keep only row ordinals, provider keys and bounded issue codes/reasons.
`total = imported + skipped + invalid + failed + uncertain + pending`.
Provider permission/policy may still reject a row that passed validation.
Unknown writes remain uncertain. Stable DeepCRM row keys permit a deliberate
identical-argument replay within its 24-hour contract; HubSpot and new property
writes are never automatically retried. A read-only progress request never
executes another page.

Source choices use `nextCursor` to continue an entitled saved-version listing.
Property metadata includes an opaque fingerprint of validation/default/type
semantics so preparation detects changing definitions without copying defaults.
Validation checks all row values and in-file identities; existing CRM identities
are checked read-only immediately before each create.

The separate live customer field route
`GET /api/comms/customers/:provider/:teamId/:recordId/fields` returns
`CommsCustomerFieldsResponseSchema`, with current schema keys/labels/types and
bounded display values. It verifies the ordinary customer authority/record read
and the provider object type; DeepCRM redacted attributes remain absent. This
makes imported custom values inspectable from the ordinary record link without
storing a CRM profile in Nessie. The existing record detail read remains
independent: schema/property permission errors appear beside the live field
section rather than preventing the person from opening the base record.
