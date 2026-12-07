# Monthly accountant packages

Open **Finance → Reports → Month end**. The initial selection is the last complete calendar month in the cash book’s reporting time zone. The checklist shows unentered receipts and unmatched bank lines dated in that month. Unposted sources use the ledger’s close-review interval through the selected month end. Each check opens the related workspace. The ZIP download requires cash view and creation grants. Finance Reports also offers its existing frozen CSV and JSON reports.

## Reading a package

Open `manifest.json` for the team, period, time zone, currencies, book identifiers, ledger sequences, issuer boundaries, version and file inventory. Read `knownGaps` and each part’s coverage before using the amounts. Conditional review records in `accountantReview` give the accountant the applicability, evidence and authority link. The ZIP is an internal handoff. It performs no filing or transmission.

Accounts give their recorded opening balance, the balance before the first day where applicable and the balance through month end. Movements retain native amounts and recorded conversions, including the rate source and date. Receipts include available line evidence. Statement lines identify their current matches. Journal debits and credits and the trial balance cover posted entries. Invoices and credits group by recorded issuer and currency. Invoice allocations and outstanding balances use the period cutoff. Credit notes link back to the original invoice. The manifest describes the date used for every part. Money is a decimal string in the currency’s recorded precision.

Files in `originals/` retain their bytes. The manifest lists original names, MIME types, sizes and SHA-256 digests. Each selected-team cash record locates its own original. Native documents require invoice, credit and settlement view access, the existing document source checks for CRM and evidence, and current attachment or mail-receipt access. Access is checked again before delivery. Missing or unavailable records are reported. An empty part with no records and an unavailable part have distinct coverage. The package cannot establish the completeness of records outside Nessie.

For a supplier e-invoice, open **Finance → Receipts → Add receipt**, choose the original XML and enter its printed facts. The XML remains opaque and can be downloaded from the receipt. The package retains its name, MIME type, checksum and original bytes.

For an external filing acknowledgement, attach the original to a team ticket. In **Month end**, select its reporting month, choose **Link filing evidence from a ticket**, then select and confirm the attachment. This adds the original to the month without making a cash entry. Linking requires cash view and create grants plus access to the ticket. The archive rechecks the ticket and records unavailable evidence as a gap. The package records the file as evidence supplied for the month without certifying its contents or acceptance by an authority.

## Extending the model

`packages/schemas/src/finance-accountant-package.ts` defines `AccountantPackageModel` and the supported fields by source. Add trusted definitions to `countryAccountantPackageModels(base)` in the sibling country models module. Choose an ID such as `accountant-fr`, an ISO country, a positive version, non-overlapping inclusive effective months, and whether to include originals. Each part selects its source, ordered fields, CSV or JSON and a unique stable filename. Schema validation rejects unknown fields in parts, filename collisions and unsafe paths.

Use `requirements` for unconditional evidence. A requirement naming an unsupported field produces a gap. Use `accountantReview` for questions whose applicability depends on taxpayer, scheme or period. New recorded data needs a scoped reader, a field key, safe serialization and coverage tests. Adding a country using the existing sources takes no route, ZIP writer or UI change.

The authenticated routes under `/api/finance/cash/reports` are `GET /month-end/:month` and `GET /accountant-packages/:model/:month`. Both derive team and organization from the signed actor. The download uses the effective registered model and reads the current records with a repeatable-read database snapshot. Repeating a completed month with unchanged evidence and boundaries yields the same bytes. Corrections, permissions or ledger positions can change the next download. Save a copy of the ZIP and its manifest for the handoff.

The archive limit is 32 MiB. Cash movements, journal lines, receipts, statements and bank lines each have a 10,000-row ceiling. Above the native-document ceiling of 1,000 invoices or 1,000 credits, that part reports a population gap. Oversized downloads fail before sending a partial archive.

Run the `test:finance-cash` tasks in the [Finance checks](focused-gates/clients-finance.md) with an isolated migrated PostgreSQL database. The package cases cover period boundaries, model validation, filenames, selected fields, formatted amounts, original bytes, missing evidence, repeat downloads and team isolation.
