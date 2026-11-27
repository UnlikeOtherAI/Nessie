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

A posted journal retains its actor, accepted source identities and exact lines.
A reversal adds the opposite lines in an open period. **Period close** counts
unposted saved source identities from the first accounting date through the
selected cutoff. It uses the known links for both legs of a transfer and for
supplier payments with a cash entry. Review potential duplicates in **Source
review**. Close requires access to every source type, records the reviewed
count and fingerprint alongside the journal sequence, and locks the selected
date and all earlier dates. It refuses a stale review if the journal sequence
or saved source coverage changes. To post a late source from a closed period,
open it in **Source review**, choose an open accounting date and enter the
reason. The adjustment retains the source date, its original identity and any
recorded rate for that date. Income and expenses stay in their original
accounts after close. The balance sheet includes prior and current earnings.

Connected programs can request setup, a chart account, a posting, a reversal,
or a period close via `nessie_finance_ledger_propose`. Review these requests in
**Finance → General ledger → Ledger approvals** or open the proposed review
address. The shared Finance decision writes the approved effect and its
receipt in the same transaction. The receipt links to the saved record.

## Shared presentation

The web General Ledger consumes the catalogue form, table and fact models for
journal fields, the chart of accounts, audit history, source review, journal lines and proposal evidence. History
rows carry the saved actor and close coverage. Posting and reversal rows link to the journal. The ledger
adapter still owns signed requests, draft lifetime, navigation and write-time
checks. A native adapter still needs to bind journal line editing, counterpart
selection, period-close acknowledgement and proposal decisions to those
commands.

## Focused checks

Run `pnpm exec turbo run test:finance-general-ledger --filter=@nessie/api --concurrency=1`
against a dedicated migrated database with `DATABASE_URL` and `TZ=UTC`.
The PostgreSQL check exercises journal and approval-completion rollback,
repeated commands, stale close coverage, a late reversal, a USD source recorded
as an open-period adjustment, and cross-team statement isolation. The isolated
MCP SDK leg exercises discovery, the signed decision API, proposal and receipt
addresses, and all five approved effects against `clients_finance_journey_*`.

For a manual journey, follow the [Finance fixture](finance-postgres-journey.md)
and use an isolated Kelpie partition on dictator. Open **General ledger** from
Finance. Set up the books, add one asset and one equity account, and post a
balanced opening on the chosen start date. Reload the page and inspect its
lines through the account's history. Try an unequal journal. Close through the
opening date, verify a new posting on that date is refused, and reverse the
opening on the following day. Open both entries and verify that each links to
the other.
