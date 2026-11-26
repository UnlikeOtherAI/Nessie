# Live expense receipts

Open **Finance → Receipts** for the selected team. **Add receipt** accepts a PDF,
JPEG or PNG and requires the amount shown on the receipt. Open the saved row to
download the original or correct its details. **Record expense** uses the saved
amount and currency, and asks for the account and date the payment occurred.
Open the expense in Transactions from the receipt, or open the receipt from its
transaction.

To correct a posted receipt, remove its match in **Bank reconciliation**, if one
exists. **Void receipt** records a reason and adds an opposite entry on the
chosen correction date. Use a date after the last closed statement. The
original, prior details and both entries remain available. A voided original
can be uploaded again with corrected details. Voiding an unposted receipt
changes its status without creating a ledger entry.

## Focused checks

Set `DATABASE_URL` to a disposable migrated database with `clients_finance` in
its name and export `TZ=UTC`. Run the focused suite.

```sh
pnpm exec turbo run test:finance-cash --filter=@nessie/api --concurrency=2
```

The receipt route case covers the actual download response bytes, selected-team
isolation, view-only policy, currency precision, command replay, duplicate
originals, stale edits, bank match refusal, and compensating entries.

In a desktop and phone browser, select a team with cash-book write access.
Upload a sample file, edit its reference, download the original, then record the
expense to an account of the same currency. Reload and inspect the receipt,
transaction and account balance. Void it and inspect both entries and the
history. Switch teams and verify the saved receipt URL and original are
unavailable in the second team. Keep evidence outside Git.
