# Business integration

All three business implementation commits are integrated after the receipt and
settings foundations. The coordinator combined the typed records, initial cash
candidates, field handlers, translated validation and recovery controls. The
business reducer receives the pre-command snapshot once; receipt/ledger and
settings reducers retain their prior ordering and scope.

Supplier projections now read canonical receipt values and status rather than
the removed OfficeLab store. Receipt doorways carry explicit OfficeLab, Harbour
and Eurotrain identities. The independent credit note remains after deleting
its original purchase. Unknown receipt amounts remain unknown, and a different
receipt currency is not silently netted against the GBP credit.

Combined tests check that receipt actions leave the cash map unchanged and that
repeated scheduled commits retain their own movement identities. They no longer
assume an empty initial cash map. A cross-domain regression exercises supplier
receipt currency, selection after another receipt, deletion, credit retention
and the surviving Harbour doorway.

At `fc6b0840099cebae231449dc819f2df94f361971`, the combined recheck passed
93 unit cases, 54 business, 40 receipt and 42 settings desktop/phone states.
Translation, source parity, focused ESLint, navigation gates and strict pure
reducer/projection/search TypeScript checks passed. These unit checks used a
dummy database URL and establish no database coverage. No full admin typecheck
or native build was run in this checkpoint.

The coordinator inspected invalid invoice lines, EUR document review, partial
payments, allocation recovery, supplier profile and Clients readback. The phone
supplier email clipped inside its old table; business named facts now declare
the shared KeyValueList presentation with long values allowed to wrap. Invoice
line items remain tables. The affected business journey is being rerun after
that presentation fix. Evidence remains outside Git under the
`integration-business`, `integration-business-receipts` and
`integration-business-settings` directories in the Finance artifact root.

Ledger
corrections, canonical account guards, report/home aggregates and the remaining
supplier association/default joins remain open in the [worker report](business.md).
No final PR, merge, financial backend or statutory-readiness claim is made.
