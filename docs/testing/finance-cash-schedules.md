# Scheduled cash entries

Open **Finance → Scheduled entries**. Choose **New schedule**, enter an amount
and an account, and check the next dates before saving. Open a saved row to see
its status, the next occurrences and its history. Recorded history rows open
their specific transaction, which retains the schedule as its origin.

A schedule books cash entries when someone selects **Record entry** and confirms
the amount and description. The correction applies to that occurrence. Future
dates remain outside the ledger until a user records them. The configured time
zone defines when a date is due. Monthly and yearly schedules use a calendar
anchor. Choose whether a missing day uses the last day of the month or skips
that month. A count or end date can limit the schedule.

A connected program can request that you record a due entry. Open the schedule
from the request, check the date, accounts and amounts, then choose **Record
entry** or decline. A completed request links to the recorded transaction.

**Pause schedule** holds upcoming dates. **Resume schedule** can keep earlier
dates for review or explicitly skip them. **Skip entry** closes one occurrence.
Skips count toward an occurrence limit and contribute no ledger amount. **Cancel
schedule** closes the remaining dates and preserves history. **Completed** means
the schedule exhausted its rule. **Ended** marks retained legacy records whose
termination reason was not stored.

## Templates and transfers

Open **Finance → Transactions → Transaction templates**. Create a template
with a transaction type, name, account and description. Set an optional default
amount. An income or expense template can also keep its supplier and category.
A transfer template keeps its destination account. Open a template to edit it,
archive it, or choose **Use template**. Review the prefilled transaction and
enter the booking date before recording it. If an account or category was
archived, edit the template and choose an active one.

Choose **Transfer** in the type field of a new schedule to set up a recurring
transfer. For different currencies, enter the actual amount the destination
account receives. Enter an optional fee in the sending account's currency.
Recording the due date posts both account entries and the fee together. Open
the recorded entry from schedule history, then follow the links to the other
account's entry or the fee. The transfer itself is internal to the cash book.
The fee appears in outgoing cash. Reversing a transfer adds offsetting entries
for both accounts and the fee.

The live API reads and writes the admitted selected team's cash book. Writes
are serialised per book, keyed by operation and checked against the exact date
and revision. Recording a date writes its ledger entries and advances the rule in
the same transaction. A transaction's original schedule and date stay attached
when the recurring rule is edited. The separate [receivables calculation](finance-schedule.md)
uses a different source and exposes a different capability.

## Verification

Run the focused gate with an isolated PostgreSQL database whose schema includes
the schedule lifecycle migration.

~~~sh
pnpm exec turbo run test:finance-cash --filter=@nessie/api --filter=@nessie/admin
~~~

The database fixture covers concurrent retries, stale revisions on the same
date, read and write scope, date boundaries, one-time posting correction, skip
history, paused review, skipped dates on resume, cancellation, and natural
completion. Template and transfer coverage includes team isolation, stale archive
commands, missing received amounts, a closed destination period, concurrent due
posting, exact amounts and fee reversal. The render-free admin fixture covers action permissions, due and
future states, date previews, transaction links, and the command emitted from
the review form.

For the rendered check, create a schedule through Finance, view and edit it,
pause and resume it, skip an entry, and record a due entry with an adjusted
amount. Follow the resulting history row into Transactions. Verify a date in
the future offers no **Record entry** action and that the cancelled schedule
still shows its earlier transaction. Test desktop and phone widths with
separate authenticated fixture sessions.
