# Reviewed tax-document evidence

Invoice, receipt-line, supplier-default and review
default controls now share explicit 20%, 5%, 21% and 12% choices, zero rating,
exemption, outside-scope and reverse-charge treatment. Treatment values remain
distinct even when the supplier-charged tax is zero. No currency change chooses
a rate or jurisdiction. Existing numeric receipt percentages remain supported.

One decimal helper calculates tax from the once-rounded line net in minor
units. Invoice and receipt lines share that arithmetic. Invoice admission also
refuses unsafe aggregate totals. Seven-language option labels are provided.
The focused unit gate passes 371 cases with no failures/skips or database
coverage, including fractional pennies, all supported rates, preserved currency
decisions, aggregate overflow, preview isolation and receipt Save/Discard.

The existing invoice and receipt editors now offer an explicit document format
and tax jurisdiction, retained seller/buyer legal names, addresses and tax IDs,
separate supply/tax/received dates and a tax period. Full-document review checks
its required parties/dates. A chosen foreign-currency UK/Czech VAT review requires
domestic tax evidence when tax is nonzero: amount, exact dated per-unit rate and
source. A differing reviewed amount requires an explanation rather than a
silently substituted rate. Zero tax needs no fictional exchange transaction.
Currency alone never selects jurisdiction, rate, recoverability or a scheme.

These decisions belong to the existing per-document draft, preview and committed
snapshot. Ordinary amount/supplier edits retain that draft; Save/Discard and
receipt revision/history include it. Invoice preview reads its retained preview
snapshot, and issuance retains the reviewed seller even if global preferences
change later. Receipt credit notes can retain an original receipt's ID, revision,
reference and monetary snapshot, or an external original reference. Retired or
changed chosen originals require review. Financial parties are document/company
data, not UOA-owned human identity records.

The local mutex-protected journey is
`admin/e2e/finance-mock/post-fix/tax-documents.ps1 -Mode before|after`, with
the integrated pre-change source `4954d50761` pinned for baseline observations.
Combined strict UI/session-test types, scoped lint and translations pass locally
on Maxis. Browser acceptance passed at clean
`5dbe95f362dc44e3fa3ada3cc5dd64a796ba89ec`, 1280/390: 14 capture/result states,
two complete flows, no runtime errors and no API requests. It covers explicit
21% selection, rejected party/rate input, dated EUR→CZK evidence,
preview/save/reopen/issue readback, receipt original-document selection,
Save/Ready, and Edit/Cancel preserving the saved review. Desktop issued evidence,
phone rejected fields and receipt readback images were inspected.

The pinned baseline at `4954d50761cd90eb11ec136945b037925f347a6d`
captured ten states at both widths, observing fixed prior rates and absent
structured review. It is not acceptance. Matching results/images remain outside
Git under `D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-tax-documents/{before,after}`.
The first attempt used an absent input wrapper; the accepted journey uses the
shared field IDs and ordinary visible callbacks. Its failed artifact is not
acceptance evidence. Per-line corrective allocations and the joined accountant
handoff remain open.

This implementation does not establish VAT recoverability, compute
reverse-charge return entries, choose a tax scheme or approve statutory use.
Those choices belong in the existing document editors and readback, not a
second document dataset. Joined accountant export remains a dependent contract.
