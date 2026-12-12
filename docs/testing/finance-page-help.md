# Finance page help

Every live Finance address (`/finance` and `/finance/live/*`) has written Help
in the page's Help rail. The page assistant reads the same words through the
read-only `finance_page_help` function. The demo screens under
`/finance/:screen` are separate fixtures and keep their own text.

The words live in `admin/src/facades/finance-help/` and the `financeHelp`
namespace in all seven interface languages. A control is named by the control's
own translation key, so Help quotes what the screen shows. Employee receipts and
payslips, payroll runs, staff records, time, imports and month end use the same
translated instructions as their screens. Opening a specific record selects its
guide without sending the record or its identifier to the page assistant.

## What the assistant may read

Live Finance pages stay private to the page assistant. It receives the
generic title `Finance`, the Finance navigation, a marker owned by Help and the
result of `finance_page_help`. That result is built from translations and a page
kind. It holds no record id, name, amount, query value or file. The function
takes no argument for the page on screen, or one page kind from its list.

The page assistant can explain where to find a record and which controls to use.
Its page guide contains no balances or record details and performs no writes.
**Add receipt** defaults to **Skip suggestion**. Choosing **Suggest category**
requests a suggestion after the receipt is saved. A person can also request one
from the saved receipt. If the model cannot read the image, use **Choose a
category** and **Save category**. Both paths require a person to confirm the
category before it can be applied to an expense.

In the signed Nessie pilot, a repeated read of the same written guide or an
invalid completion can end with an extract labelled **Finance Help**. The
extract uses the observed guide for the page and includes any different guide
the assistant just read for the same question. This text does
not enter the model conversation or enable any Finance action.

## Automated checks

```sh
pnpm --filter @nessie/admin test:finance-page-help
pnpm --filter @nessie/site-agent-browser test
```

The admin suite covers every Finance route in `router.tsx` and its tab
variants, all seven languages for all pages, the control names of common tasks,
the function's schema, size and refusals, and the private observation roots. The
SDK suite covers the reference rules in
[Site agent capabilities](site-agent-capabilities.md#functions-that-read-nothing-from-the-page).

## Pages

Each page's Help has its own title, summary and controls, plus a shared note on
access and on the assistant. Finance home also lists where each common task
starts. An address that matches no page says so.

| Page | Address under `/finance` | Help covers |
| --- | --- | --- |
| Finance home | `` and `/live` | Balances, record lists, task list |
| Accounts | `/live/cash/accounts` | Add account, account rows |
| Account ledger | `/live/cash/accounts/:id` | Record transaction, period |
| Transactions | `/live/cash/transactions` | Record, transfer, filters |
| Transaction | `/live/cash/transactions/:id` | Categories, links, corrections |
| Receipts | `/live/cash/receipts` | Save the original, optionally request a category suggestion |
| Expense receipt | `/live/cash/receipts/:id` | Request a suggestion, choose and confirm a category, enter prices with or without VAT, record the expense |
| Suppliers | `/live/cash/suppliers` | Add supplier |
| Supplier | `/live/cash/suppliers/:id` | Bills, balances |
| Supplier bill | `/live/cash/suppliers/:id?bill=` | Record a new payment, link or detach an existing debit, apply a credit |
| Bank reconciliation | `/live/cash/reconciliation` | Single and grouped matches, undo, close |
| Import statement | `/live/cash/reconciliation/import` | Review and import a CSV, including a header-only period at the previous closing or first opening balance |
| Statement line | `/live/cash/reconciliation/:id` | Match, remove a match, review the before and after of a requested group |
| Bank statement | the same with `?tab=statements` | Close, reopen, download |
| Scheduled entries | `/live/cash/schedules` | New schedule |
| Schedule | `/live/cash/schedules/:id` | Due items, changes |
| Templates | `/live/cash/templates` | New template |
| Template | `/live/cash/templates/:id` | Use and change |
| Cash reports | `/live/cash/reports` | Period, cash reports, frozen accountant export |
| Accounting statements | `/live/cash/reports?view=accounting` | Period, trial balance, profit and loss, balance sheet, prior earnings, pinned links and downloads |
| Statement account activity | Accounting statements with `account` and an activity `mode` | Open a pinned journal, return to the statement, retry account activity |
| General ledger | `/live/general-ledger` and `/accounts` | Set up books, chart of accounts, where to find source review and period close |
| Ledger approval | `/live/general-ledger?proposal=:id` | Review the saved dates, amounts and close coverage, then approve or decline |
| Add ledger account | `/live/general-ledger/accounts/new` | Account code, name and type |
| Journals and activity | `/live/general-ledger/history` | Account history, paging, new journals |
| Source review | `/live/general-ledger/sources` | Posting status, dated source review, exact rates, matching records and adjustments in open periods |
| Period close | `/live/general-ledger/close` | Review all source types for the selected dates and journal position, acknowledge unposted records, enter the inclusive date and reason |
| New journal | `/live/general-ledger/journals/new` | Type, accounting date, balanced lines, recovery from a closed date |
| Posted journal | `/live/general-ledger/journals/:id` | Original and reversal, open-period date and reason |
| Preferences | `/live/cash/preferences` | Currency, rates, categories |
| Choose client | `/live/clients` | Search and open |
| Client Finance | `/live/clients/...` | Client details and records |
| Invoice drafts | `/live/drafts` | New draft, resume |
| Invoice draft | `/live/drafts/:id` and its tabs | Editing and review |
| Issuer and numbering | `/live/issuer` | Details and number series |
| Invoices | `/live/invoices` | Open an invoice |
| Invoice | `/live/invoices/:id` | Amount due, PDF, payment |
| Prepared invoices | `/live/invoices/preparations` | Issue state |
| Invoice preparation | `/live/invoices/preparations/:id` | PDF, issue, email |
| Credit notes | `/live/credits` | Open a credit note |
| Credit note | `/live/credits/:id` | Apply credit to an invoice or record an observed refund with evidence. Dated snapshots show the saved activity. |
| Prepared credit notes | `/live/credits/preparations` | Issue state |
| Credit preparation | `/live/credits/preparations/:id` | PDF, issue |
| Recorded receipts | `/live/settlements` | Record received money |
| Receipt and allocations | `/live/settlements/:id` | Allocate, reverse, refund |

## Manual checks

All checks used the [PostgreSQL journey](finance-postgres-journey.md) on Maxis
with synthetic data and the local model `inkling-2-mini-sq-10`. Sign-in, team
admission and Ledger billing were stand-ins. Production UOA, Ledger billing and
the production model were not exercised.

These were run on 27 November 2026 from `298ee350ec` plus the working changes
for this Help. Wording changed during the run, as noted.

### Help

Kelpie (WebKit) on dictator, 789 × 460, drawer layout, British English:

- Finance home, Accounts and Transactions: opened the Help and read it.
- 38 live addresses visited in turn: each mounted the Help for its page. The
  text was read from the page without opening the drawer each time. This ran
  before the last changes to the undo, payment and older-closure steps. Missing
  records and supplier bills used a placeholder id. Credit notes showed the
  previous page's Help on the first read and its own on a second.
- Bank reconciliation, after a dropped assistant answer: the Help tab showed the
  page's current Help and stayed readable after the fixture servers stopped.
- **Hide help**, clicked by script while the Mac's screen was locked: the rail
  saved itself as closed and the drawer stopped taking input. Nobody saw the
  exit animation or where focus went. `?assistant=help` stayed in the address.

Not run in a browser: the other six languages, and the docked desktop rail in
Kelpie.

### Assistant

| Question | Browser | Result |
| --- | --- | --- |
| Upload a bank statement | Kelpie | Short answer: **Bank reconciliation**, then **Import statement**. Left out the file and **Review import**. |
| Undo a wrong match | Chromium, 390 and 1280 px | First answer left out **Statements**, the reason and the confirmation. After the wording change the repeat was complete. |
| Upload a receipt and categorise it | Chromium, 390 px | Named the right controls. |
| Invoice PDF and apply part of a payment | Chromium, 1280 px | Right pages and buttons. Left out choosing the invoice, **Amount**, **Review record** and **Confirm record**. Help now names them; not asked again. |
| Reconcile a line and close the statement | Kelpie | No answer in two tries: another tab hid the page, then the shared model queued a turn for about ten minutes and the browser dropped it. Both turns asked for written Help first. |
| Reports and export | Chromium | No answer within 180 seconds. Not verified. |

A native WebMCP call to `finance_page_help` on Reports returned the written
guide with no record fields. Before the function kept its reference through
page redraws, turns were refused as `stale_capability` and the invoice question
got no controls.

### Signed integrated journey

The integrated Help was checked on Maxis at 1280 and 390 pixels in Chromium
with `inkling-2-mini-sq-10` through the signed Finance journey page and its
protected Assistant frame. Dictator was locked. The journey uses synthetic
records and stands in for UOA admission and Ledger billing. It blocks Finance
writes during this check.

- **Model reply, Reports.** The signed frame read the Reports guide and
  rendered a reply naming **From**, **Through**, **Reporting currency** and
  **Apply period**, then **Accountant export** → **Freeze export** → **CSV**.
  It also named **Recent frozen exports for this period**.
- **Written extract, Reports.** On a separate attempt the provider encoded
  its completion as plain text instead of a function call. The frame
  displayed the written steps under **Finance Help**.
- **Repeated guide request, Reports.** The provider requested the same guide
  twice and received the result of the first read. The frame displayed an
  attributed **Finance Help** extract after the second request and restored
  the Send control.
- **Model reply, Bank reconciliation.** The signed frame read the import guide
  and rendered the CSV review, save and recovery steps. It named
  **Eligible transactions**, a same-account match with the same signed amount,
  and **Match transaction**. It told the person to open **Statements**, bring
  **Difference** to zero, check the date against the last closed statement and
  confirm **Close statement**.
- **Keyboard and click checks.** Enter on **Apply period** kept a single
  period form and kept focus on the button. The new period appeared in the
  address and **Freeze export** became reachable. On the phone layout,
  opening **Import statement** showed **Review import**.

In a later signed run, the Assistant explained the receipt upload default
**Skip**, when an optional suggestion runs, and who confirms the category.
For a quiet bank period it gave the four CSV headers, the date and opening
balance checks, and the two import controls. For a transfer and fee it
explained how to select entries from the same account and currency whose
signed amounts add up to the bank line.

On a saved supplier bill, a repeated guide read displayed the attributed
**Finance Help** extract. It named **Link a recorded debit** and explained
how detaching restores the bill balance and keeps the original cash entry.
The signed bill form offered both payment sources and opened the debit
picker. The Assistant made no Finance writes during these checks.

## Known gaps

- A private Finance read that takes longer than its 30 second lease never
  renders, and a hidden tab retires reads.
- Finance navigation is redrawn on each 25 second read cycle. An assistant
  click that overlaps it can still be refused as `stale_page` or
  `stale_capability`.
