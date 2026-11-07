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

The coordinator is running focused checks and the business, receipt and settings
browser journeys before marking this combined checkpoint accepted. Ledger
corrections, canonical account guards, report/home aggregates and the remaining
supplier association/default joins remain open in the [worker report](business.md).
No final PR, merge, financial backend or statutory-readiness claim is made.
