# Bank reconciliation

The selected team’s Finance screen links to **Bank reconciliation**. The
workspace offers **Unmatched lines**, **Matched lines** and **Statements**.
A statement opens the two line views in context. A matched line links to its
cash transaction. The account and currency come from the saved team cash book.
Open a line's **Match history** to see the named transactions on either side of
each change, the user ID and the recorded time. Select a transaction to open it.
Only changes made after history was introduced appear here.

## Verification

- Set `DATABASE_URL` to an exclusive migrated PostgreSQL database whose name
  includes `clients_finance`, set `TZ=UTC`, then run
  `pnpm exec turbo run test:finance-cash --filter=@nessie/api --concurrency=2`.
  The database regression exercises source validation, exact JPY precision,
  no writes from a partially valid import, cross-team refusal, deduplication,
  line provenance, candidate eligibility, balance correction, closure and
  reopening with retained history. It replays a match and an unlink using their
  original keys, reads the evidence from a new database client, and verifies
  that rejected and repeated changes do not add audit events.
- Run `pnpm --filter @nessie/admin test:e2e:finance-bank` locally. It renders
  the live router and its real UI at 1280 and 390 pixels using synthetic team
  records and explicit API responses. It covers the CSV upload form, a bad
  row, retry after an unavailable save, a match, close and reopen, an original
  download, match removal and a read-only view. Set `FINANCE_BANK_SHOTS_DIR` to
  retain local screenshots, and allocate dedicated `NAV_E2E_ADMIN_PORT` and
  `NAV_E2E_API_PORT` values when another suite is running.

## Decisions recorded by the service

The review and commit parse the same bounded UTF-8 source. The commit rechecks
current access and the source under the team cash-book write lock. The team
and account bind a statement to its original bytes. An identical source opens
the saved statement. An existing bank reference can be skipped when the amount,
date and description match. A changed row under the same reference requires
review. A file whose lines are all saved already cannot be imported again. A
failed import saves no lines. A row presents its original statement and logical
CSV row number. Older pasted records retain their existing match state.

A header without lines records a period with no bank activity. Its closing
balance equals the previous statement's closing balance, or the account's opening
balance for the first statement, and one statement per account ends on a date.
Because such files repeat between periods, their identity includes the end date.

A match settles one line with unmatched cash transactions from the same account
whose exact signed sum equals the line. The line offers single transactions with
that amount; **Combine transactions** selects up to 20, such as a transfer debit
and its fee listed as one bank row. A transaction settles at most one line, the
destination of a transfer is matched on its own account, and banks that list the
parts separately keep one-to-one matches. Removing a match releases the whole
group. A statement closes at its saved end date when the recorded balance equals
the bank closing balance and all lines and transactions through that date are
matched. Ledger postings and match changes through the closing
date require reopening. Reopen the latest closed statement first. Closing,
reopening and corrections keep append-only history with the recorded balance.
Editing statement details leaves the original source bytes intact.

## Changes proposed by a connected program

A paired program cannot import, close, reopen or correct a statement itself.
Sending one of those commands through `nessie_finance_cash_save` opens a
proposal for the person who approved the credential, in the selected team, and
changes nothing. Import proposals wait on the **Bank reconciliation** list; the
others wait on their statement. The review shows the lines or balances the change
would record. Approving runs the ordinary statement writer as that person and
completes the proposal in the same transaction. It is refused when the reviewed
facts have changed, when the program's grant has ended or when the person lacks
the cash link permission. The person can decline and the program can cancel.
A program can save a single match with `match`. Use `matchGroup` to ask the
person to match or unlink a group on the bank line. The review shows the saved
bank line and the dated amounts before and after the change. A new match-history
event makes an earlier review stale even when the line returns to the same
group. Approval requires cash view and link and records the match and the
proposal receipt together. No cash entries are created or removed.

The legacy `import` command remains callable by older signed clients that send
normalized rows. The live Finance import accepts an original CSV and saves it
through `statementImport`.

The official SDK test in `api/test/mcp-finance-cash-successor-db.test.ts` covers
the shared signed route, both group decisions, historical replay, grant
withdrawal and typed recovery of the matched bank line.
