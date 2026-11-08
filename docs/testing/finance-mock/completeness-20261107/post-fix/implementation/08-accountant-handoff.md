# Joined accountant handoff

Reports → Ask agent for a report or export → Records → Accountant handoff for
this period reuses the existing file editor, retained file and downloader.
CSV/JSON capture the selected date period across all accounts, plus related
records outside it. They preserve receipts and their lines/history/tax review,
cash and payment references, invoices, numbered credits and signed differences,
allocations, corrections, paired transfers, accounts, supplier identities and
statement snapshots/history with preceding opening anchors. Explicit IDs carry
the joins; matching display strings are never an identity rule.

The immutable snapshot derives only from the existing committed record owners.
CSV has typed rows and complete nested JSON details; JSON carries the same
records. Original source bytes remain in the receipt viewer/downloader and are
explicitly excluded from structured exports. This is not an evidence archive or
a vendor/country filing adapter. Handoff always uses All columns; selecting it
resets the optional reference-only choice.

Existing receipt CSV All columns also retains type, explicit document sign,
due/tags/treatment, supplier/cash/source IDs, filename and complete nested facts.
Entered purchase-credit values remain positive magnitudes; documentSign is -1.
Existing report exports retain reference, correction/transfer IDs, receipt and
allocation IDs alongside the unchanged cash-basis totals and exclusions.
Associating an existing payment changes relationship metadata, never cash.

Maxis: 376 focused unit cases passed without failures/skips or database coverage;
scoped lint, strict Finance UI/session types and seven-language translations pass.
Browser acceptance passed at clean `e070d9594a`, 1280/390: 14 captured states and
two continuous flows, no runtime errors or API requests. Ordinary invoice credit
and manual purchase-credit creation precede format refusal, Cancel/reopen,
preview, injected download refusal/retry, and byte-checked JSON/CSV downloads.
The snapshots contain the original credit lines, purchase-credit sign, explicit
cash links, payment allocation and October statement anchor. Desktop preview
and phone editor images were inspected.

The baseline pins `d9c982071c` and observes the former report-only export choice.
Before/after evidence lives outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-accountant-handoff`.
Baseline capture passed at both widths. Initial harness attempts hit unscoped
Records, the File format label and a lazy phone menu; none is acceptance evidence.
The accepted runner scopes fields to their owning dialog and waits for the menu.

This does not establish statutory readiness, VAT entitlement, durable books,
provider behavior or native acceptance. Final integrated browser replay and
accountant/source re-review remain open.
