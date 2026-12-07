# Finance structure, receipts and month end

The design that answers the findings in [the review](existing-finance-review.md). It changes how
the existing screens are arranged and named, adds two jobs that have no screen today (hand in a
receipt, close a month) and makes room for [payroll](payroll-screens.md). It adds no new data
model for the books: every list and action below is an existing reader or command, or is marked
**new**.

Evidence level C unless a file is cited.

## The menu

One menu, the same on the rail and on the phone's Finance root, in four groups. A group or row
is absent when the person may open nothing in it; an empty group never shows its heading.

| Group | Row | Address | Shown to | Replaces |
| --- | --- | --- | --- | --- |
| — | Finance | `/finance` | Every member | Finance |
| — | My pay and expenses | `/finance/live/me` | Every member | **new** |
| Money in and out | Receipts | `/finance/live/cash/receipts` | Cash view | Receipts |
| | Transactions | `/finance/live/cash/transactions` | Cash view | Transactions; Transaction templates and Scheduled entries become header actions and tabs here |
| | Accounts | `/finance/live/cash/accounts` | Cash view | Accounts |
| | Suppliers and bills | `/finance/live/cash/suppliers` | Cash view | Suppliers, plus a Bills tab (F10) |
| | Bank reconciliation | `/finance/live/cash/reconciliation` | Cash view | Bank reconciliation |
| Sales | Invoices | `/finance/live/invoices` | Invoice view | Invoices, Invoice drafts and Prepared documents as one list with a status strip (F05) |
| | Credit notes | `/finance/live/credits` | Credit view | Credit notes |
| | Payments received | `/finance/live/settlements` | Settlement view | "Recorded receipts and refunds" (F13) |
| | Clients | `/finance/live/clients` | Pilot or its successor | "Choose a real client" |
| People and pay | Payroll | `/finance/live/payroll` | Payroll run view | **new** |
| | People on payroll | `/finance/live/payroll/people` | Payroll people view | **new** |
| | Time and absences | `/finance/live/payroll/time` | Payroll people view | **new** |
| Books | Month end | `/finance/live/month-end` | Cash view or ledger view | **new** (F08) |
| | Reports | `/finance/live/cash/reports` | Cash view | Reports |
| | General ledger | `/finance/live/general-ledger` | Ledger view | Missing from the menu today (F07) |
| — | Finance settings | `/admin/finance` | Whoever may change a setting | Missing from the menu today; opens Admin and says so |

Rules:

- The demo is not a menu row (F14). It opens from the first-time home as **See an example**,
  and its bar is the shared Notice: "These are example records. Nothing here is yours." with
  **Back to your Finance**. While it is open the live menu stays and is dimmed.
- Existing addresses keep working. `/finance/live/drafts` and
  `/finance/live/invoices/preparations` stay as routes and are also reachable as the Drafts and
  Ready to issue values of the Invoices status strip.
- The home no longer repeats the menu as rows (F07). On a phone the menu is the root, as now.
- An unknown address under `/finance/live/` shows "This Finance page does not exist." with Back
  to Finance (F12).

## The home

`/finance`. Three states, never mixed.

**No access to the books.** For a member with none of the Finance grants. Not a refusal; an
explanation with what they can do:

> **Finance**
> The team's receipts, invoices, bank accounts and pay are kept here. You can hand in receipts
> and see your own pay. The rest is open to the people your team has chosen.
> [My pay and expenses]
> Who to ask: *Petra Králová, Tomáš Marek* (the people who can give Finance roles)

The names are the people who may edit Finance settings › Access in this team, read through the
existing people reader. If the viewer is one of them, the last line is instead **Choose who
can use Finance**.

**First time.** For somebody with access in a team that has recorded nothing. Three
`SetupStep`s where the lists would be, each ending in its own button:

1. Add the account you pay from. **Add an account**
2. Record your first receipt or bring in a bank statement. **Add a receipt** · **Import a
   statement**
3. Set up invoicing when you are ready to bill a client. **Set up in Admin › Finance settings**

A fourth line, quieter: **See an example** (the demo).

**Returning.** The page answers "what needs me?" and nothing else. Header actions: **Add a
receipt** (primary) and **New invoice**. Body:

- **To do**: rows that exist only when they carry news, each opening the filtered list:
  "6 receipts awaiting entry", "2 receipts handed in by the team", "14 bank lines not
  matched", "3 invoices overdue", "April pay run is waiting for your approval", "October is
  not closed". No row means the heading is absent, and one line says "Nothing is waiting."
- **Cash**: the existing balances by account and currency (`CashOverview`).
- **Owed to you**: the existing invoice balance summary (`FinanceNativeSummary`), with its
  coverage sentence kept.

Nothing else. Counts appear only inside To do. No charts until a decision needs one.

## Access without a super user

Finance settings › Access (drawn in [payroll screens §16](payroll-screens.md#16-settings--access))
lists roles in words and writes the existing grants through the one grant writer:

| Role | Grants it writes |
| --- | --- |
| Read only | `view` on cash, drafts, invoices, credits, settlements |
| Bookkeeper | cash view, create, edit, link, revoke; ledger write where a ledger exists |
| Invoicing | drafts view, create, edit; invoices view, create; credits view, create; settlements view, create, link |
| Finance setup | issuer admin; settings; who can use Finance |
| Payroll roles | as in [the payroll model](payroll-model-and-access.md#who-sees-and-does-what) |

Whether the platform pilot gate stays in front of these is a rollout decision outside this
design. If it stays, the no-access home says "Finance is being tried out with a few teams and
is not open for yours yet." and shows only My pay and expenses when that is open.

Every denied sentence in Finance ends with the same doorway: "Roles are set in Admin › Finance
settings › Access." It is a link for somebody who may open that page and plain text otherwise.

## Receipts: scan, hand in, check, record

Two people, one flow component, two doors.

| | Employee | Bookkeeper |
| --- | --- | --- |
| Door | Finance › My pay and expenses › Receipts › **Add a receipt** | Finance › Receipts › **Add a receipt**; the home's primary action |
| Ends with | **Send to bookkeeping** | **Save** (and may go straight on to Record expense) |
| Sees afterwards | Only their own receipts | Every receipt |
| Needs | Team membership | The cash create grant |

### The flow

A Flow with its own address (`…/receipts/new`, step in the address), so Back steps back and a
reload keeps the picture and typing.

1. **The receipt.** On a phone the camera opens first (`capture` on the input), with **Choose
   a file instead** under it. On a computer: a drop area and **Choose a file**. After the
   first picture: **Add another page** and **That is all**. PDF, JPEG and PNG, as now. A photo
   larger than the service allows is made smaller in the browser before it is sent; the person
   is told only if that fails ("This picture is too large to send. Take it again a little
   further away.").
2. **Reading it.** "Reading your receipt…" with a spinner. The person may press **Fill it in
   myself** at once; the reading then only checks what they type.
3. **Check what we read.** The picture beside the fields on a wide screen, above them on a
   phone, zoomable. Fields: Shop or supplier, Date, Amount, Currency, What it was for. Each
   value that was read carries the mark "read from the picture" until the person changes it.
   A value that could not be read is empty and says "We could not read this." Nothing read is
   saved until the person presses the button.
4. **Who paid?** "The company (card or account)" or "I paid myself". The second adds the
   receipt to what the team owes that person.
5. **Sent.** Employee: "Sent to bookkeeping. You will see here when it is accepted." with
   **Add another**. Bookkeeper: the receipt's page.

What a person does not have to do: type a description before choosing the file, choose whether
they want a category suggested (it is suggested on the receipt's page and can be ignored), or
know a size limit.

### States, in each person's words

| Service state | Employee sees | Bookkeeper sees | Next |
| --- | --- | --- | --- |
| Uploaded, reading | Reading… | Reading… | Leave and come back |
| Read, not confirmed by anyone | — | To check | Open, correct, accept |
| Handed in by an employee | Sent | To check · from Jana N. | Accept or Return with a reason |
| Returned | Returned to you: "The date is missing" | Returned | Employee corrects and sends again |
| Accepted, no cash entry (`unposted`) | Accepted | Awaiting entry | Record expense or Find an existing expense |
| Recorded (`posted`) | Accepted | Recorded | — |
| Owed to the employee, repaid | Paid back on 10 May | Repaid | — |
| Could not be read | We could not read this. Fill it in or take it again | Could not be read | Fill in by hand; Replace the picture |
| Same file as another | You already sent this on 3 May. **Open it** | Duplicate of … **Open the one kept** | — |
| Voided | Withdrawn | Voided | — |

"To check", "Returned" and "Repaid" are **new** service states. Until they exist the
bookkeeper's door works with today's two (`unposted`, `posted`) and the employee's door stays
closed; the flow is the same component either way.

### The bookkeeper's list and page

- The list gains a status strip in the address: **To check · Awaiting entry · Recorded ·
  All**, opening on the first that has rows (F11). Columns as now, plus "From" when a receipt
  was handed in.
- The receipt's page shows the picture beside the facts on a wide screen instead of a file
  button, keeps Line items, Expense category and History, and has one primary action for its
  state: Accept, Record expense, or none.
- Several files at once: each becomes its own receipt in Reading; the list shows them arrive.
- Paying an employee back: on an accepted "I paid myself" receipt, **Pay back** offers "With
  the next pay run" (adds a one-off line to that person in the next draft run, labelled
  Expenses repaid) or "Separately" (records a payment in the cash book). Whether repaid
  expenses are taxed is a country matter; at the Recorded level the provider decides and the
  line is only a label (level D).

### The employee's list

My pay and expenses › Receipts: their receipts, newest first: What, Amount, Date, State. A
Returned row is first and carries the reason. Total "Owed to you" per currency above the list
only when it is not zero.

### Phone and failure

- The capture step is the whole screen; the shutter and **Use this picture** are 44 px or
  more and sit at the bottom.
- A picture taken with no signal waits on the phone as "Waiting to send" and is sent when the
  connection returns. This is a device-side draft only; it is not a record until the service
  has it, and the screen says so.
- If the reading service is unavailable, step 2 is skipped with one line: "We could not read
  it this time. Fill it in below."
- If the team's storage is full, the existing message stays, with the Finance settings doorway
  for whoever may raise the limit.
- A lost answer on Send shows "We could not confirm this was sent. **Check**". Check looks for
  the receipt and never sends the file again; the existing same-file refusal is the backstop
  against a second copy.

## Month end

`/finance/live/month-end`, period in the address (`?period=2026-11`). One page for the job
"finish the month and give it to the accountant". It opens on the latest month that has no
pack, which on 3 December is November.

- **Header**: "Month end", a month stepper as the first thing in the body, no other actions.
- **Below the rule**: a pill, **Open · Ready to close · Closed · Handed over**, and one line:
  "November 2026 · books in GBP".

### 1. Before you close

A list of checks. Each is a sentence with either a tick or a count and **Open**, and opens the
existing list already filtered to the month. A check is absent when the team does not use that
part of Finance.

| Check | Opens | Reader |
| --- | --- | --- |
| Receipts handed in and not checked | Receipts › To check | **new** state |
| Receipts awaiting entry | Receipts › Awaiting entry | Existing receipts page, status |
| Bank lines not matched | Bank reconciliation › Unmatched lines | Existing |
| Statements not closed | Bank reconciliation › Statements | Existing |
| Entries with no exchange rate | Reports, filtered | Existing (`excludedMissingRate`) |
| Records not yet in the books | General ledger › Source review | Existing (`closeCoverage`) |
| Invoices still in draft, dated in the month | Invoices › Drafts | Existing |
| Bills not recorded as paid or unpaid | Suppliers and bills › Bills | Existing payables |
| Pay run not finished | Payroll | **new** |
| Things we could not confirm were saved | Each opens its record | Existing operation lookup, with the key filled in (F25) |

### 2. Close the month

One button, **Close November**, for somebody with the ledger close grant; it runs the existing
period close. If checks remain it lists them and asks for each to be ticked: "Close with 2
receipts still awaiting entry". The ledger has no period reopen at this revision (bank
statements do), so the confirmation says so: "A closed month is not reopened. Later corrections
are made with a reversing journal dated after the close." A **Reopen** action is **new** work
and should exist before this page ships, so that a close made by mistake can be undone; the
close and any reopen are listed in the history at the bottom of the page. A team with no ledger
sees no close step and goes straight to the pack.

### 3. For your accountant

- **Prepare the pack** (today's "Freeze export") saves the month as it stands. A pack lists
  what is in it and what is not, in sentences: "Cash entries, balances, rates, bank statement
  details, receipts with their pictures, invoices and credit notes, supplier bills. Not
  included: payroll."
- Each pack is a row: "Prepared 3 December by Petra K." with **Download data** (CSV, JSON, as
  now), **Download receipts and documents** (one archive of the originals; **new**) and
  **Send to accountant** (**new**: opens the ordinary email composer addressed to the
  accountant saved in settings, with the files attached; the person presses Send).
- If anything in the month changes after a pack, the row says "2 entries changed since this
  pack" and **Prepare again** makes a new one. Old packs stay and give the same bytes.
- An accountant who has a sign-in and the Accountant role opens this page read only and
  downloads for themselves.

### 4. For your payroll provider

Shown when an employer is at the Recorded level.

- **Details for {provider}**: one file for the pay period: who started and left, pay and
  contract changes, hours and absences, one-off items, and anybody whose tax or insurance
  details changed. **Download** or **Send** as above.
- **Bring their figures back** opens the pay run's import.
- A finished pay run adds its own row to the accountant's pack: totals by kind, the payment
  list and, for somebody with the payroll export grant only, the payslips.

Pay is in the accountant's pack only when the person preparing it has the payroll export
grant; otherwise the pack says "Not included: payroll (prepared separately by a payroll
manager)". A bookkeeper without that grant never sees a pay figure through Month end.

### States and phone

- First time: "Nothing to close yet. Month end will list what to finish once you have
  recorded something."
- A month before the books opened: "The books start on 1 March 2026."
- Read failures per check: that check says "Could not be counted. **Try again**"; the others
  stay. A failed count is never shown as zero or a tick.
- On a phone the checks are a list of rows with the count at the end; the pack buttons stack;
  the stepper stays at the top.

## Smaller changes, by finding

| Finding | Change |
| --- | --- |
| F06, F22 | View strips move to the top of the page body as tabs with panels; Filters holds only filters and its badge counts only filters |
| F09 | Record transaction, Record transfer, Add account, Add supplier, New schedule, New template and Add receipt become Flows with addresses and the shared leave question |
| F13 | "Recorded receipts and refunds" → "Payments received" in the menu, on the invoice page and in help |
| F16 | Schedule and account names instead of ids; the person's name in classification history |
| F17 | Settings titled "Finance settings", with Back to where the person came from |
| F18 | "Recorded" for the cash book and "In the books" for the ledger; each list's help rail has "What the words mean" |
| F19 | The shared Notice at the top of the body for saved, failed and loading-failed |
| F20 | The one pagination footer on Reports and the ledger |
| F21 | A client's Finance section omits contact details inside the client's own page |
| F23 | Date filters apply when the field loses focus |
| F24 | A Finance guide on nessie.works/docs, written with the first tranche that changes a screen |
| F26 | Remove the unreachable schedules branch |
