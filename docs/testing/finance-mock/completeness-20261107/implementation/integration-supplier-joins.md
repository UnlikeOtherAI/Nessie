# Supplier association integration checkpoint

All eleven `t3/finance-supplier-joins` commits through
`f8b18f887d709f0b1694239dc86f2ff53f560df5` are integrated with the receipt,
cash, collection, agent and report authorities. The supplier remains a stable
ID on the receipt draft/commit; document names are preserved as document text.
Supplier merge aliases, defaults and picker ownership remain in the existing
business collection. Payment allocation readback keeps the cash policy selector.

Conflict resolution retained source origins/filenames, Eurotrain tags/revision,
agent delivery metadata and receipt/movement/schedule route identity. The three
seeded supplier associations and intentionally unassociated documents are
explicit. Structured select options now retain their stable values alongside
the existing translated string options, disabled/read-only semantics and field
accessibility. Supplier list search also retains the typed cash/receipt queries.

The fixture server keeps its single options-object contract for existing compact
callers, adding `immutableRevision` alongside plugins/cache names. The supplier
caller uses that contract. Its replay reads foreground task content and uses
real dialog Close for Back, preserving the underlying record state.

The integrated Turbo Finance gate passes 249 unit cases, zero failures/skips,
with no database coverage. Scoped Finance/page/test ESLint and diff/script syntax
checks pass. Combined strict UI types pass at `9d63a5afad`. The supplier replay
passed defaults, draft cancellation, manual supplier selection and saved defaults,
then attempted menu navigation behind the retained receipt-saved dialog. Its menu
helper now closes that real dialog before navigating, preserving saved records.
The next replay reached picker search/empty recovery and supplier creation,
then exposed nested Cancel returning to the receipt instead of its picker.
The shared task owner now follows an authored parent-task destination while
retaining the same page origin; closing a top-level task still restores its
opener. Menu helpers close each real nested task before navigating. They do
not click through the overlay or reload financial state.
Full supplier browser acceptance is pending; isolated supplier
evidence and per-ID limits remain indexed in [supplier joins](supplier-joins.md).
No C17 rendered closure is inferred from the unit result.

Navigation/copy integration, remaining page-family composition, final screenshot
pairs and the requested post-fix benchmark/Czech/UK accountant comparison remain
open. No API/backend/provider, live SSO or native coverage is claimed.
