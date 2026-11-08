# Final UK review repairs and combined browser replay

The final UK source review at `01e9a757f8` identified three local P2 residuals.
The shared tax validator now enforces GBP/CZK for an explicitly selected GB/CZ
domestic-tax review even on a same-currency original. The canonical invoice
line table includes retained unit price and distinct translated tax treatment.
Credit lines can retain an optional credited quantity with exact four-decimal
cumulative validation. Blank quantity remains a monetary allowance; neither
price nor the original quantity is relabelled as a returned quantity.

The combined focused gate passes 379 cases with no failures/skips or database
coverage. Scoped lint, seven-language translations and strict Finance types pass.
The local `uk-residuals.ps1` journey has matching pre-change captures pinned to
`0aad0ca019`. Desktop/phone acceptance at `dd982a34ef` covers wrong-denomination
refusal, retained line facts, fractional return/Edit/History, exhausted quantity
rejection and a quantity-free allowance. Twelve capture states and two flows
have no runtime errors or API requests. Evidence is external under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-uk-residuals`.

The first automated UK pass was rejected during image inspection: a stacked
six-column invoice kept a desktop minimum width, clipping right-aligned monetary
cells on phones. Stackable Finance tables no longer impose that minimum; the
accepted rerun also asserts every line amount fits within the viewport. The
corrected phone invoice image was inspected. Earlier clipped captures are not
visual acceptance.

The first combined family batch passed receipt decisions, intake/upload and
accounts; the remaining families stopped on failures and are not accepted.
Harness repairs now use actual dialog Close/Cancel and scoped field/loading
locators, include Node test types, inspect identified credit documents instead
of the retired scalar, and explicitly select active schedule accounts.
These changes do not authorize weaker financial assertions.

The import Undo replay additionally reproduced a real shared presentation bug:
inline-size containment collapsed a record list inside an action row to two
pixels. Finance record lists now take the full available width. The durable
journey checks readable retained-row dimensions before its ordinary click.
Current combined replay and this row-layout acceptance remain pending. Source
review findings, broad historical item closure, PR screenshots and the final
single green PR remain coordinator-owned. No native, backend or statutory
acceptance is claimed.

Follow-up diagnosis reproduced a replacement recovery defect through the real
command reducer: an invalid Save re-entered the same replacement route and reset
its return address to itself. The receipt writer now starts that task only when
entering it, preserving the original address across refused submissions. The
new regression covers two refusals then Cancel for both damaged and locked
receipts. All 380 focused cases pass; the current rendered recovery replay is
pending. Saved-receipt acknowledgements and the explicit statement recovery
return now follow their declared destination in the existing task registry;
ordinary Cancel retains its contextual return contract.
