# Live expense receipts

Open **Finance → Receipts** for the selected team. **Add receipt** accepts a PDF,
JPEG or PNG and requires the amount shown on the receipt. Open the saved row and
select the original to preview or download it. **Record expense** uses the saved
amount and currency, and asks for the account and date the payment occurred.
Open the expense in Transactions from the receipt, or open the receipt from its
transaction.

For itemised evidence, open **Line items** and choose **Add receipt line**.
Enter the description, quantity, unit price and tax treatment shown on the
original. For **Standard VAT**, include the rate. If the printed unit price
includes VAT, choose **Including VAT** and enter that price. Save or discard
changes to the lines before recording or linking the expense. A mismatch
prevents recording or linking an expense until you correct the lines or
receipt amount. Earlier
line revisions and the uploaded original remain available.

If you already uploaded a file with different details, choose **Open kept receipt**
to inspect its original and edit its details if it is still unposted. A file
saved by someone else, or without a recorded uploader, returns a duplicate
notice without a receipt link.

## Receipt access and history

An administrator with access to **Access rules** selects the team and opens
**Admin → Advanced → Access rules**. Under **Team cash book**,
grant **View** to everyone who needs the receipt workflow. Add **Edit** for
uploading receipts and editing their details or lines. Add **Create** for recording
an expense, **Link** for matching or unmatching a receipt against an existing expense,
and **Revoke** for voiding a receipt. A team can grant Edit to a person who captures
receipts and Create to someone who reviews and posts them. Review existing Create grants
and add Edit or Revoke explicitly where those people still need the corresponding actions.

New receipt history events identify the person who acted. Display names are resolved
from the selected team's current directory. The event keeps the person's stable reference.
Earlier events may have no recorded actor.

If the payment is already in **Transactions**, open the receipt and select
**Find an existing expense**, or open the transaction and select **Find a
receipt**. Choose a candidate and confirm **Link receipt**. Candidates have the
same amount and currency, belong to the selected team, and come from an open
cash period. They must be ordinary outgoing entries and cannot already have a
receipt. If both records have a supplier, they must name the same one.

To correct that link, open the receipt, select **Unlink receipt**, and enter a
reason. You can then link a different payment. The history records both links
and the unlink reason. The payment, bank match and original receipt stay
available. Reopen a closed bank period before correcting a link in that period.

To correct an expense recorded from a receipt, remove its match in **Bank reconciliation**, if one
exists. **Void receipt** records a reason and adds an opposite entry on the
chosen correction date. Use a date after the last closed statement. The
original, prior details and both entries remain available. A voided original
can be uploaded again with corrected details. Voiding an unposted receipt
changes its status without creating a ledger entry.

## Focused checks

The receipt detail route accepts `X-Nessie-Finance-Receipt-Detail: 2` for the
original's media type, tax-inclusive lines and their history. Without the header,
the response uses the original strict contract. If the current lines or
requested history include a tax-inclusive price, the original contract returns
`FINANCE_CASH_RECEIPT_UPGRADE_REQUIRED` with HTTP 426.

Set `DATABASE_URL` to a disposable migrated database with `clients_finance` in
its name and export `TZ=UTC`. Run the focused suite.

```sh
pnpm exec turbo run test:finance-cash --filter=@nessie/api --concurrency=2
```

The receipt route case covers the actual download response bytes, selected-team
isolation, view-only policy, separate capture and posting grants, actor history,
currency precision, command replay, private duplicate references, stale edits,
bank match refusal, and compensating entries. Link and
unlink assertions cover both candidate directions, link replay, stale revisions,
competing receipts, supplier and currency conflicts, transfer and reversal
exclusion, closed bank periods, and retained bank matches and original bytes.

In a desktop and phone browser, select a team with cash-book write access.
Upload a sample file, edit its reference, download the original, then record the
expense to an account of the same currency. Reload and inspect the receipt,
transaction and account balance. Void it and inspect both entries and the
history. For an expense already recorded, link the receipt from Transactions,
open it from the transaction, unlink it with a reason, and select a different
expense from the receipt. Check the account balance and bank match. Switch teams and verify the saved receipt URL and original are
unavailable in the second team. Keep evidence outside Git.
