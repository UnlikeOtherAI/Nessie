# Verify a team's general ledger

The selected team owns one set of books and one functional currency. The chart
classifies balances as assets, liabilities, equity, income or expenses. Account
codes and classifications are immutable. Openings use the first accounting date
and balance-sheet accounts.

Finance → **General ledger** owns the chart, journals, source review and close.
Open a chart account for its journals. The accounting statements use the same
posted lines and can open journals from the statement's sequence. The links
preserve that sequence, including whether a reversal had been recorded.

## Posting coverage and source evidence

Saved cash transactions, issued native invoices and credits, customer payments
and refunds, and supplier bills and adjustments appear in **Source review**.
Posting specifies the accounts and uses the saved amount or the selected,
recorded rate for that effective date. Pending records remain visible. Entries
before the first accounting date are covered by reviewed opening balances.
Source review from a statement uses the same date range and compares each
current source's posting with the statement's journal sequence. A posting
made after the report is shown separately.

Supplier payments and their recorded cash transaction use one source identity.
Both sides of a transfer share the outgoing transaction identity. Where a cash
record and a customer settlement or refund share a date, amount and currency,
review the underlying evidence before recording them together or documenting
why they represent separate payments. Native allocations distribute existing
payments or credits. A team that uses separate clearing accounts can post the
required reclassification as a journal.

A posted journal, its actor, accepted source identities and exact lines are
retained. A reversal adds the opposite lines in an open period. Close stores a
reviewed sequence and locks the given date and all earlier dates. Corrections to
that period post in the next open period. Income and expenses stay in their
original accounts after close. The balance sheet includes prior and current
earnings from those postings.

## Focused checks

Run `pnpm exec turbo run test:finance-general-ledger --filter=@nessie/api --concurrency=1`
against a dedicated migrated database with `DATABASE_URL` and `TZ=UTC`.
The database test exercises journal and approval-completion rollback, repeated
commands, a late reversal, a USD source posted in GBP, cross-team denial, and
statement reconciliation at a pinned sequence and effective date.

For a manual journey, follow the [Finance fixture](finance-postgres-journey.md)
and use an isolated Kelpie partition on dictator. Open **General ledger** from
Finance. Set up the books, add one asset and one equity account, and post a
balanced opening on the chosen start date. Reload the page and inspect its
lines through the account's history. Try an unequal journal. Close through the
opening date, verify a new posting on that date is refused, and reverse the
opening on the following day. Open both entries and verify that each links to
the other.
