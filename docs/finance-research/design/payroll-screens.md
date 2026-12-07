# Payroll screens

Sixteen screens, drawn from [the model](payroll-model-and-access.md). Each is built from the
shared parts: `ScreenHeader` (Back, mark, title, actions and nothing else), status pill, one
line of description and the tab strip below the header rule, `DataTable` with a chevron for
rows that open a page, `PaginationFooter` in `PageFooter`, `Section` for titled groups,
`SetupDoorway` and `SetupStep` for setup, `StepStrip` and `StepHeading` for flows, the shared
Notice for news, and the help rail. Every payroll page root carries `data-nessie-private`.

Sample names and amounts are fictional. Evidence level C throughout; country examples D.

## Status words, used the same everywhere

| Thing | Words | Explained in the help rail as |
| --- | --- | --- |
| Pay run | Draft · Waiting for approval · Approved · Finished · Corrected · Reversed | Draft: still being put together. Waiting for approval: sent, cannot be changed unless taken back. Approved: amounts agreed, not yet issued. Finished: payslips issued, locked. Corrected: a later correction changes it. Reversed: a correction cancelled it in full |
| A person in a run | Ready · Needs details · Entered by hand · Left out | Needs details: something the country needs is missing. Entered by hand: amounts typed or read from a file, not worked out |
| A person on payroll | Starts {date} · Active · Leaving {date} · Left · Needs details | — |
| Hours for a period | Not entered · Entered · Confirmed · Locked | Locked: the pay run using them was sent for approval |
| Payment | To pay · Marked paid {date} · Nothing to pay · To take back · Marked taken back {date} | Nessie does not send money. Somebody pays from the bank and marks it here |
| Country | Amounts from your payroll provider · Worked out by Nessie · Not available yet | The three levels |

A status is always a word with a mark, never colour alone.

## 1. Payroll

`/finance/live/payroll`. The job: see the run that needs me and start the next one.

- **Header**: Finance mark, "Payroll", actions **Start a pay run** (primary).
- **Below the rule**: tab strip **Pay runs · Needs attention** (`tab`). The second tab shows a
  count only when it has news.
- **Pay runs**: one card for the run in progress, because it must read as one object: "March
  2027 · Northwind s.r.o. · Waiting for approval · pay day 10 April" and its one next action
  ("Open"). Under it the table of earlier runs: Pay period, Employer, People, Status, Pay day.
  No amounts in this list (it is the screen most likely to be open in a shared office).
- **Needs attention**: rows that each name a problem and open the place to fix it: "3 people
  need tax details for April", "Rules for Poland changed on 1 July; 2 finished runs are
  affected", "March bank file was downloaded but not marked paid", "We could not confirm that
  the April import was saved".
- **First time, no employer**: `SetupDoorway` in place of the list. "Payroll keeps who you pay,
  what changes each month and every payslip. Start by adding the business that pays people."
  Button: **Set up in Admin › Finance settings**. Guide link.
- **First time, employer but nobody on payroll**: three `SetupStep`s: 1 Add the people you pay.
  2 Start the first pay run. 3 Send it to your payroll provider or let Nessie work it out
  (the sentence that applies to this employer's country level).
- **Denied**: "Only a payroll manager or approver can open Payroll. Roles are set in Admin ›
  Finance settings › Access." with My pay and expenses offered when the viewer is on payroll.

## 2. Start a pay run (flow)

`/finance/live/payroll/runs/new`. A dialog of steps a person would say out loud.

1. **Which pay period?** The next period not yet started is offered ("April 2027, pay day 10
   May"). Employer chooser only when there is more than one.
2. **Who is in it?** Everybody active in the period, pre-ticked, with the changes since last
   time listed first: "2 people start", "1 person leaves on 14 April", "Jana's pay changes
   from 1 April". Untick to leave somebody out; it asks the two things screen 4 asks.
3. **Where do the amounts come from?** One choice, worded for the employer's level:
   - Recorded: "I will send the details to our payroll provider and bring their figures back"
     (default) · "I already have their figures" · "I will type them in".
   - Calculated: "Nessie works them out with the rules of {date}" (default) · the three above.
4. **Created.** Opens the run.

Cancel at any step leaves nothing behind. A lost connection on step 4 shows "We could not
confirm the run was created. Check" and Check opens the run if it exists.

## 3. Pay run

`/finance/live/payroll/runs/:runId`. The job changes with the status; the page stays the same.

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ‹  ▣  April 2027                                [Bring in amounts] [Send for approval] ⋯ │
├──────────────────────────────────────────────────────────────────────────────────┤
│ ● Draft   Northwind s.r.o. · 14 people · pay day 10 May · Amounts from your payroll provider │
│ People   What changed   Totals   Payments   History                                │
│ ┌ 3 people need details before this run can be sent.              [Show them] ┐ │
│ Person            Dept      Before deductions  Deductions  Pay received  State     │
│ Jana Nováková 014  Studio        4 200.00 EUR     1 150.40    3 049.60    Ready    › │
│ Marek Bureš   022  Studio                  —            —           —    Needs details › │
│ …                                                                                  │
├──────────────────────────────────────────────────────────────────────────────────┤
│                                              1–14 of 14                  ‹  ›      │
└──────────────────────────────────────────────────────────────────────────────────┘
```

| Element | A person needs this here because… |
| --- | --- |
| Title: the pay period | it is how they name the run when they talk about it |
| Status pill and one line (employer, head count, pay day, country level) | these four facts decide what they may do next and how far to trust the numbers |
| Primary action that changes with status | there is exactly one next step, and it should not have to be found |
| Notice with a count and Show them | a run that cannot be sent must say why and take them to the people concerned |
| Columns | the three amounts are what gets checked against the provider's summary; State says who still needs work |
| A dash for missing amounts | a missing amount must not look like zero |
| Employer cost column, off by default at 390 px | the approver on a phone needs pay received first |

Header actions by status:

| Status | Primary | Others | In the ⋯ menu |
| --- | --- | --- | --- |
| Draft | Send for approval | Bring in amounts | Download details for provider · Add a one-off item for several people · Delete this draft |
| Waiting for approval (preparer) | — | Take back to change | Download details for provider |
| Waiting for approval (approver) | Approve | Ask for changes | — |
| Approved | Finish and issue payslips | Take back to change | — |
| Finished | — | Download for accountant | Correct this run · Reverse this run |
| Corrected / Reversed | — | Download for accountant | Open the correction |

Tabs (`tab`):

- **People**: the table above. Filters in the address: department, state. A row opens screen 4.
- **What changed**: the review aid. Sections, each only when it has rows: Starting, Leaving,
  Pay or hours changed, One-off items, Absences, and "Different from last time by more than
  {threshold}" with last period, this period and the difference. An approver who reads only
  this tab has seen everything that is not routine. The threshold is in settings.
- **Totals**: per currency, no mixing: Pay before deductions; Deductions by kind; Pay received;
  Paid by the employer by kind; Total cost. Then the same by department. At the Recorded level
  only the kinds the provider's file contained are shown, and a line says so.
- **Payments**: a record of money that was really paid, never an instruction to a bank. A
  sentence under the tab: "Nessie does not send money. Pay from your bank, then record it
  here." Before the run is finished the tab says only "Payments are recorded after the run is
  finished."
  - Table: Person, Pay received, State (To pay · Marked paid {date} · Nothing to pay; on a
    correction with a negative amount, To take back · Marked taken back {date}). Under it:
    "Tax and insurance owed to the authorities are not recorded here yet."
  - **Mark as paid** ticks every To pay row (untick a transfer that failed) and asks for Date
    paid (today by default, never in the future), Paid from (words, such as "Fio business
    account ending 4471", because a payroll manager may hold no cash book access) and an
    optional Reference. There is no amount field: each ticked person is recorded as paid their
    pay received in full, and a different amount is a correction.
  - The confirmation says "Record that 13 people were paid 39 644.80 EUR in total on 10 May
    2027 from {Paid from}? This does not move any money." Afterwards a row expands to Paid
    from, Reference, who recorded it and when, and the status line reads "Paid 10 May 2027" or
    "11 of 14 paid".
  - **Undo "marked paid"** on the recorded payment asks for a reason; the record and the undo
    both stay in History. A payroll manager records and undoes; approvers and accountants read.
  - Later, not in the first version: a bank file, a payment list, "Record in the cash book",
    and what is owed to each authority.
- **History**: versions with who sent, who approved (and for which departments), imports with
  their files, corrections that point here. Version 2 against version 1 opens a comparison of
  changed lines only.

Sending for approval asks one question when four-eyes is on: "Who should approve?" with the
people who may, chosen with the shared recipient control. Department approvers are filled in.

**Approver limited to a department** sees: their department's rows and totals; one line "9
other people in this run are approved by others"; Approve reads "Approve Studio (5 people)".
The pill for everybody reads "Waiting for approval · 1 of 3 departments approved".

**The preparer and the rule.** While a second person must approve, the person who prepared
the run reads "You prepared this run, so somebody else must approve it." with the buttons they
can use: "Choose an approver" (Access, for a team administrator) and "I run payroll alone"
(Settings › Payroll, for somebody who can change setup); with neither, "Ask a team
administrator." With the rule off, Approve asks "You prepared this run and are approving it
yourself. Second approval is off." and History keeps that sentence.

**Download for accountant** gives one spreadsheet file (CSV) for the run, one row per line:
employer, country, period, pay day, pay run or correction (with the period it corrects and
why), pay number, name on payslips, department, cost code, kind of line, label, amount,
currency, where it came from, and the day it was marked paid. Somebody left out is one row
that says so, with the note and no amount. It is offered to a payroll manager or accountant
who is not limited to departments, and each download is listed in History.

**Changed elsewhere**: if a detail or contract that this version used is changed after it was
sent, the affected rows show "Changed since this version" and Approve is replaced by "Take
back to change". Nothing is recalculated under an approver.

## 4. One person's pay in a run

`/finance/live/payroll/runs/:runId/people/:workerId`.

```
‹  (JN)  Jana Nováková · April 2027                         [Add a one-off item]  ⋯
───────────────────────────────────────────────────────────────────────────────
● Ready   Pay number 014 · Studio · Monthly salary
Earned                                   This period   Last period   Where this came from
  Salary                                    4 000.00      4 000.00   Contract from 1 Jan 2027
  Bonus                                       200.00          —      Typed by Petra K., 28 Apr
Deducted
  Income tax                                  612.00        580.00   Provider file "april.xlsx", row 7
  Social and health insurance                 538.40        512.00   Provider file "april.xlsx", row 7
Pay received                                3 049.60      2 908.00
Paid by the employer
  Social and health insurance               1 419.60      1 352.00   Provider file "april.xlsx", row 7
Details used   Tax and insurance details as of 30 April 2027                    [Open]
[See the payslip]
```

- Every line shows where it came from. A source that is a file opens the file at that row; a
  rules source opens "How this was worked out" with the rule's name, the inputs and the
  rules version, in words.
- ⋯ menu: **Enter amounts by hand for this period** (replaces calculated lines; asks for a
  reason; sets the state Entered by hand), **Leave out of this run**, **Open their page**.
- **Leave out of this run** (draft only) asks: Why? "Not owed pay for this period" or "Will be
  paid later", and a note. It removes any amounts entered for them, after saying so. The row
  stays on People as Left out, the status line reads "13 people · 1 left out", What changed
  lists it with the choice and note, and the person no longer holds up approval. **Put back in
  this run** undoes it while the run is a draft.
- What happens next: nothing is carried forward and no payslip is issued for that period.
  "Will be paid later" stays under Payroll › Needs attention until a finished run for those
  dates includes them; the row opens this page, whose one button is **Start a pay run for this
  period**. The run expects each person with applicable terms for that employer and
  currency. A finished ordinary run for the same work dates satisfies that requirement for the
  people it paid. When another ordinary run already contains amounts for overlapping dates,
  People opens that run for review. The preparer records a reason to leave the person out of
  this run, or resolves the other draft first. A correction cannot add somebody who was left out.
- **Needs details** state replaces the lines with a list: "To work out Marek's pay we need:
  HMRC tax code · National Insurance category" and two buttons: **Enter the details** (opens
  the form at those fields) and **Enter amounts by hand**.
- Locked statuses hide the editing actions and show "Finished on 10 May by Petra K."

## 5. Bring in amounts (flow)

`/finance/live/payroll/runs/:runId/import`. Steps: **Choose** (a file, or paste cells) →
**Match columns** → **Check** → **Done**.

- Match columns: one row per column found, with three sample values and a dropdown of what it
  is (Pay number, Personal identifier, Pay before deductions, Income tax, Employee insurance,
  Employer insurance, Pay received, Other earned line…, Other deducted line…, Ignore). Guesses
  are filled in and marked "our guess". Dropdowns, not drag and drop, so a keyboard does it.
- Check: a table of people with Ready, Needs a look ("No one has pay number 031", "Pay
  received does not equal earned minus deducted: 3 049.60 against 3 094.60") or Will be
  skipped. Rows that need a look can be fixed in place or matched to a person by hand. If the
  file has a total row it is compared with the sum, and a difference blocks Import with both
  figures shown.
- Done: "14 people's amounts were brought in from april.xlsx." The file is listed in History.
  **Undo this import** stays available until the version is approved.
- The same file again: "This file was already brought in on 28 April. Open that import."

## 6. Correct this run (flow)

`/finance/live/payroll/runs/:runId/correct`.

1. **What needs correcting?** One person's amounts · A detail that was wrong for several
   people · The whole run was a mistake (reverse it).
2. **What should it have been?** For one person: the lines with "Was", "Should be" and the
   difference filled in as they type; at the Calculated level, changing a detail fills "Should
   be" from the rules. At the Recorded level: "Type the corrected figures from your provider,
   or bring in their correction file."
3. **When is it paid or taken back?** With the next pay run (default) · As its own payment.
4. **Check.** "This will add a correction to April 2027 for 1 person: −200.00 EUR pay before
   deductions, −61.00 income tax… April's payslip stays as issued and will be marked
   Corrected." **Create the correction**.

The correction is a pay run of its own in Draft, titled "Correction to April 2027", and goes
through the same approval. Its ⋯ menu, once finished, has **Undo this correction**.

## 7. People on payroll

`/finance/live/payroll/people`.

- **Header**: "People on payroll", actions **Add a person** (primary), **Import**.
- **Table**: Person (the name on payslips, for everybody), Pay number, Employer (only with
  more than one), Department, How they are paid (Monthly salary / Hourly / Per piece), Nessie
  sign-in (Linked · None), State. **No amounts.** Filters in the address: employer,
  department, state; search by name or pay number. A record with no name yet is titled "Pay
  number 022" and needs details.
- A "Needs details" filter chip appears with its count when any exist.
- **First time**: two `SetupStep`s side by side in words, not cards in cards: "Add one person"
  and "Bring in everybody from a spreadsheet".

## 8. Add a person (flow)

`/finance/live/payroll/people/new`. Steps shown in a `StepStrip`:

1. **Who is it?** The name on payslips, as it appears on official documents, always typed and
   never filled in from a profile, with the sentence "Used on payslips and tax papers. It does
   not change their Nessie profile." Then "Does this person sign in to Nessie?" with the
   shared people chooser, which may be left empty.
2. **Their contract.** Employer, start date, kind of contract, department, pay number
   (suggested: the next free one, editable).
3. **Their pay.** "A salary" (amount per month or per year; hours per week) or "By the hour"
   (rate; usual hours) or "Per piece". Currency and pay day come from the employer and are
   shown, not asked.
4. **Tax and insurance details.** The country form. Every field may be left as "I don't know
   yet". A note above: "You can add these later. Until they are complete, {name}'s pay must be
   entered by hand." (Calculated) or "Your payroll provider may ask for these." (Recorded).
5. **Earlier this year.** Only when the start date is after the country's year start or the
   employer is new to Nessie: the starting figures, each with "from their last payslip" help.
6. **Where to pay them.** Bank details, or **Ask them to fill this in**, which sends a request
   to their My pay (only for a team member).
7. **Check and add.**

Leaving the flow with typing asks Save as draft · Discard · Keep editing. A draft person is
listed with the state "Not finished".

## 9. A person on payroll

`/finance/live/payroll/people/:workerId`.

- **Header**: Back, identity tile, name, actions **Change pay or contract** (primary); ⋯:
  Fix a mistake · Record that they are leaving · Ask them for details · Download their file ·
  Link a team member (or, when linked, Change the linked team member · Remove the link).
- **Nessie sign-in**: a row that reads the linked member's live name, or "None. Payroll hands
  payslips over." Linking asks for the member; changing or removing also asks for a reason.
  The confirmation states who gains and who loses the payslips ("Marek Bureš will no longer
  see these payslips. Jana Nováková will see all of them."), and the answer "{member} is
  already linked to pay number 014" refuses a second link at the same employer.
- **A request from the person** (see screen 13) shows as a panel above the tabs.
- **Below the rule**: state pill; "Monthly salary · Northwind s.r.o. · since 1 March 2025";
  tabs **Contract · Tax and insurance · Regular items · Time · Payslips · History** (`tab`).
- **Contract**: the terms in force as a list of facts (pay, hours, kind of contract,
  department, pay number, pay day). Under it "Changes" as rows, newest first: "From 1 April
  2027 · pay 4 000 → 4 200 per month · added by Petra K. on 12 March". Upcoming changes are
  marked "Not yet in force" and can be withdrawn.
- **Tax and insurance**: each field as label, value, "from {date}", and where it came from;
  missing ones first under "Still needed". **Edit** opens screen 10 at that field.
- **Regular items**: allowances, deductions and benefits with from and to dates.
- **Time**: for people paid by the hour; the last periods with their state.
- **Payslips**: Pay period, Pay received, State (Issued, Corrected, Reversed). Opens screen 12.
- **History**: every change with who and when, including each time somebody pressed Show on a
  masked field.
- Masked: bank account, personal identifier, home address. Each has **Show**, named for a
  screen reader as "Show bank account of Jana Nováková".

## 10. Change pay or contract, and Fix a mistake (flows)

The first question separates the two cases that effective dates confuse:

> **What happened?**
> ○ Something changes from a date (a raise, new hours, a new tax code)
> ○ Something was entered wrongly

- **Changes from a date**: What is changing? → the new value → From when? → "April's run is
  already a draft and will use this." or "March is finished and is not affected." → Save.
- **Entered wrongly**: pick the value → the right value and a reason → "This was used in 3
  finished pay runs: January, February, March 2027. Payslips already issued stay as they
  were." → **Prepare corrections for them** (one draft correction per run, its reason filled
  in; preselected when pay or how often it is paid changed) or **Only fix the record**
  (preselected for a job title or a department). At the Recorded level the drafts hold no
  amounts until somebody enters them.
- A date that reaches into an approved or finished run under "Changes from a date" is refused
  at the field: "March 2027 is already approved with the earlier terms. Choose a date after 31
  March 2027, or pick 'Something was entered wrongly'." A fix that touches a run which is
  approved and not finished is refused too: "Finish it, then fix this." A draft run takes the
  corrected terms and marks the person "Changed since these amounts were entered".
- The wrong contract row is kept. Changes carry a state, In force · Not yet in force ·
  Replaced, and a replaced row opens to who, when and why.

Both end on the person's page with a Notice that says what was saved and links to anything
created.

## 11. Time and absences

`/finance/live/payroll/time`. For wages: hours in, absences recorded, before the run starts.

- **Header**: "Time and absences", actions **Bring in hours** (same importer), period stepper
  in the body (`period`, `department` in the address).
- **Table**: Person, Normal hours, Extra hours (by the kinds the employer defined), Absence
  days by kind, State. A row opens that person's period: a list of days with hours and an
  absence chooser, saved per day.
- People paid by the hour who have a sign-in enter their own under My pay › Time; the state
  then reads "Confirmed" with the day they confirmed.
- Sending the pay run for approval locks the period ("Locked · used by April 2027"). A late
  change goes through Correct this run.
- Absence **reasons** (sickness and similar) are visible to Payroll manager only; approvers
  and accountants see days and kind of pay effect, not the reason.

## 12. Payslip

`/finance/live/payroll/payslips/:payslipId`. Readable on the page; the file is a convenience.

- **Header**: "Payslip · April 2027", action **Download** (PDF).
- **Body**, in this order: employer and person (legal names, pay number); pay period and pay
  day; Earned; Deducted; **Pay received** (the largest figure on the page); Paid by your
  employer; This year so far; one line "Amounts from your payroll provider" or "Worked out by
  Nessie with the rules of {date}".
- A corrected payslip keeps its figures and gains a Notice at the top: "Corrected on 2 June
  2027. See the correction." A reversed one says "Reversed".
- Language: the person's document language where one is set, statutory labels in the
  employer country's language.
- Opening one's own asks to confirm identity first, and again when the few minutes it lasts
  have passed; the payslip leaves the screen at that moment and returns after confirming.
  Opening somebody else's needs the payroll role and is written to that person's History. A
  payroll manager's own payslip is refused on this page with "This is your own payslip. Open
  it in My pay."

## 13. My pay and expenses

`/finance/live/me`, for every team member. Tabs **Payslips · Receipts · My details · Time**;
a tab is absent when it has nothing to do with this person (Time only for hourly pay;
Payslips and My details only for somebody on payroll).

- **Not on payroll**: the page opens on Receipts with one sentence: "Hand in receipts for
  things you paid for at work." (see [receipts](finance-structure-receipts-month-end.md)).
- **Payslips**: a "Confirm it is you" step, then the list, newest first: Pay period, Pay day,
  and "Correction" where it is one. No amounts in the list. A row opens the payslip on the
  page at `/finance/live/me/payslips/:payslipId`; Download is in its header.
- **My details**: what payroll holds about them, behind the same confirmation, read only:
  employer, pay number, name on payslips, job title, department, pay and how often, in force
  from, then their tax and insurance details. One action: **Tell payroll something changed** →
  What changed? (Name on payslips · Tax or insurance details · Something else) → What should
  it be? → From when? (optional) → Send. It arrives as a panel at the top of their page for
  the payroll manager, who opens the ordinary form to make the change and presses **Mark as
  done**, or **Decline** with a reason. A request changes nothing by itself. The person sees
  "Sent on 3 May · Waiting for payroll" with Withdraw, then "Done by payroll on 4 May" or the
  reason. Bank account and address join the list, with a picture of the proof, when payroll
  stores them.
- **Time**: this period's days; **Confirm my hours**.

## 14. Settings › Employers and departments

`/admin/finance?section=employers`.

- A list of employers: Legal name, Country, Country level (the badge), People. A row opens the
  employer: legal details, registrations and employer-level tax and insurance details (the
  same country form), pay days, bank file format, departments.
- **Add an employer** (flow): Which country? → the level is shown before anything is typed
  ("For Poland, Nessie keeps your payroll and takes the amounts from your payroll provider.")
  → legal details ("Use the details from invoicing" when an issuer exists) → pay day ("The
  10th of the following month"; what happens on a weekend) → Done.
- Departments: Name, Cost code, People, Approver. Removing one with people in it asks where
  they go.
- Changing an employer's country is refused in words: "An employer's country cannot change.
  Add another employer."

## 15. Settings › Payroll

`/admin/finance?section=payroll`. Vertical sections, each a `Section`:

- **Approval**: "A second person must approve" (on by default; a switch that saves when
  pressed), with "Switch this off only if one person runs payroll alone. Every pay run records
  whether it was on when it was approved."; the threshold for "Different from last time".
- **Regular items**: the list of allowance, deduction and benefit names the team uses, each
  marked Earned, Deducted or Paid by the employer.
- **Country rules** (read only): Country, Level, Rules in force from, Next rules from, Runs
  using them. A row opens what the version covers and what it does not, in sentences, and
  "What changed from the previous version". A coming version shows as "New rules from 1 July
  2027" on this list and as a row under Needs attention a month before.
- **Keeping records**: how long payslips and pay records are kept for each employer country,
  shown only when the platform has a verified period; otherwise "Not set. Ask your
  accountant." No period is invented.

## 16. Settings › Access

`/admin/finance?section=access`. One list for all of Finance.

- Rows are roles in words (Bookkeeper, Invoicing, Read only, Payroll manager, Payroll
  approver, Payroll setup, Accountant), each with what it allows in one sentence and the
  people who hold it, edited with the shared recipient control.
- For payroll a person holds one of Payroll manager, Payroll approver or Accountant, and
  "Can change payroll setup" is a separate tick that goes with any of them or with none.
- Payroll approver has "Limit to departments" under each person.
- A team administrator may give a payroll role to themselves. Their own row says "You are
  giving yourself access to what everybody is paid. This is recorded."
- Saving writes the same policy grants the access rules page shows; that page stays the
  advanced view for super users.
- A team admin may open this page. The pay roles carry a line: "Giving this role lets a person
  see what everybody is paid."

## Phones (390 px)

Designed for what a person does on a phone, not as a narrower desktop.

| Person | On a phone they | So the screen |
| --- | --- | --- |
| Approver | Come from an alert to approve | Opens the run on **What changed**; People rows stack as name, pay received, state; **Approve** and **Ask for changes** sit in a footer that stays reachable above the keyboard |
| Person on payroll | Read a payslip | Shows Pay received first and large, then the sections; Download is in the header |
| Hourly worker | Enter today's hours | Opens My pay › Time on today, with a number field and −/+ of 15 minutes, 44 px targets |
| Employee | Hand in a receipt | Opens the camera first (see receipts) |
| Payroll manager | Check a state, answer a request | Can do everything; import and correction flows scroll within the step with Next always visible |

Tables use the shared stacked layout below the small breakpoint; amounts stay right-aligned in
their stacked row. Tab strips become the shared dropdown when the labels do not fit. Dialogs
and flows keep their buttons in view.

## Accessibility

- Each table has a name ("People in April 2027") and column headers; amounts are in `bdi` with
  tabular figures; a missing amount is read as "not yet known", not "dash".
- View strips are tabs with labelled panels; filters are form controls with labels.
- Step flows announce "Step 2 of 4: Match columns". Errors are tied to their field and
  summarised at the top of the step; focus moves to the summary.
- After a flow closes, focus returns to the control that opened it; after a row is removed,
  to the next row.
- Nothing depends on hover: every source, masked value and explanation has a button.
- Status, difference and "our guess" marks are text plus a mark, never colour alone; contrast
  comes from tokens.
- Importing never needs drag and drop. Every action is reachable in the reading order.
- Time limits: none. An expired confirmation of identity asks again and returns to the same
  payslip.
- The payslip page is the accessible version; the PDF is tagged and carries the same reading
  order.
