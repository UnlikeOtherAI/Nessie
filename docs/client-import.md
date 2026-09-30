# Import clients from a spreadsheet

Open **Clients → Contacts → Import**, beside **Add client**. The same action
is available from **Customer records**. One shared dialog owns source choice,
mapping, optional validation, progress and Results.

Choose the destination team explicitly when several accessible teams have a
CRM. A team filter on Contacts is an explicit starting choice. The source is
either an uploaded file or an exact entitled saved document version. Native
workbooks show their saved time; unsaved and newer changes are excluded. Confirm
that the source may be used by that team's CRM. Private conversation lineage
cannot be widened through that confirmation and is refused before AI reads it.

Uploads accept XLSX, XLS, XLSM, XLSB, ODS, CSV, TSV and TXT. Delimited text accepts
UTF-8 and UTF-16 with a byte-order mark, including Excel Unicode Text exports.
CSV columns can use commas or semicolons; TSV and TXT use tabs.
The form displays the shared limits: 8 MiB input, 20 worksheets, 10,000 rows and
100 columns. Formulas and macros are never executed; formula cells need
verifiable saved results. Export plain values, save as XLSX, or ignore an
unverifiable formula column. Malformed, encrypted or over-limit sources show a
named inline error.

Choose the worksheet and one-based header row, then preview. The literal sample
table preserves source column positions, including blank and duplicate headings.
Each column has an editable destination: a live CRM property, **Ignore**, or
**New text property** with a human label. Nessie generates the structural key
from that explicit label. Required properties without defaults need mappings;
read-only and unsupported properties cannot be chosen. AI suggests mappings
only after a successful schema-checked model response. A model failure leaves
manual mapping and **Retry AI suggestions** available.

**Review import** leads to the create-only confirmation. **Validate every row**
is optional and creates no properties or clients. Its paged table includes
every selected source row, with original row numbers, valid outcomes and named
issues. **Correct mappings** returns to the same editable sample. A source-cell
problem requires correcting and saving the original source before a new import.
Changing source or mappings is available until row execution starts.

**Import** first prepares all explicitly requested new text properties. If the
CRM requires approval or more information, or refuses access, the dialog names
that state and creates no client rows. Resolve it in the CRM and explicitly
retry Import. The returned confirmed mapping is used for execution, including
its current hash. Each serialized human-authenticated request imports at most
five rows. Existing clients are never overwritten.

Closing or pausing the dialog stops subsequent pages after the current request.
Its `importId` reference stays in the Contacts URL. Reopening **Import**, or
reloading that URL, performs a fresh authorized read and presents **Resume
import**; a read never resumes writes. A changed account or organization clears
the active dialog and reference. Samples and source bytes stay in memory and
are never saved in browser storage. Source staging expires after 24 hours.
A fresh source, owner or authority refusal clears the visible private draft;
**New import** resets its reference without requiring access to the old batch.

Results reconciles imported, skipped, invalid, failed, uncertain and pending
counts. The paged receipt table reaches every row, including more than 200
receipts, and links successful rows to the existing customer detail page.
**Download issues CSV** uses the authenticated API and its formula-safe export.
An uncertain write may already exist in the CRM. Eligible DeepCRM rows expose
an explicit **Replay this row** action under the provider's bounded replay
contract. No uncertain write is retried automatically. Partially written
blocked imports expose their receipts while keeping source and mappings locked.
After correcting access or the CRM issue, reopen the reference and explicitly
resume remaining rows; each page checks current authority again.

Import results open the shared contact editor, which reads live CRM fields,
including new imported values. The same form edits custom values and opens
Fields for definition management. Property permission errors appear inline
with Retry while the authorized base record remains readable. CRM values are
not copied into a durable Nessie profile.

The request contracts and privacy boundaries are in
[client-import-api.md](client-import-api.md). The durable UI evaluation and its
limits are documented in [the browser guide](testing/client-import-e2e.md).
