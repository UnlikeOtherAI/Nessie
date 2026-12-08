# Payroll journeys and acceptance

What "done" means for the screens in [payroll screens](payroll-screens.md): the journeys a real
person must be able to finish, what each failure looks like, what the screens need from the
service, the fixture that proves them, and the order to build in.

Evidence level C. Country details in the journeys are examples at level D.

## Acceptance journeys

Every journey runs headless at 1280 and 390 px. "Never" is a negative assertion and is checked
as carefully as the positive result. People: Petra (payroll manager), Tomáš (approver), Jana
and Marek (on payroll), Olga (organisation owner with no payroll role), Ivan (accountant).

| # | Journey | Steps | Passes when | Never |
| --- | --- | --- | --- | --- |
| A01 | First pay run with an outside provider | Petra: Payroll › Set up in Admin › Finance settings; add employer Northwind s.r.o. (Czechia, Recorded); add three people, one without a sign-in; Start a pay run; Download details for provider; Bring in amounts from a spreadsheet; Send for approval. Tomáš approves. Petra: Finish and issue payslips; Mark as paid | Three payslips exist, each line names the file and row it came from, the run is Finished, the payment list is marked paid with a date | A figure Nessie worked out; a zero where the file had no value |
| A02 | A missing detail in a calculated country | Employer in a country at Calculated. Marek joined without a tax code. Petra starts the run | Marek's row reads Needs details and lists the fields by name; Send for approval is refused with "1 person needs details"; entering the detail, or Enter amounts by hand, clears it | Tax worked out from a default; Marek silently left out |
| A03 | Forty people's details from a spreadsheet | People › Import; paste 40 rows; correct two column guesses; three rows need a look (unknown pay number, a percentage of 250, a repeated person); fix two in the preview, skip one; Import; then Undo this import | 39 people updated with the file as the source of each value; undo restores every value and lists the import as undone | A person matched by name alone; partial import without saying which rows |
| A04 | A raise from a date | Jana's page › Change pay or contract › Something changes from a date › pay 4 200 from 1 April | Contract shows the change; the April draft uses it; March's payslip is unchanged | Any change to a finished run |
| A05 | A detail that was wrong since January | Marek's page › Fix a mistake › pension participation; "used in 3 finished runs" › Prepare corrections | Three draft corrections titled "Correction to January/February/March"; after approval each original payslip reads Corrected and links to its correction | The January figures rewritten in place |
| A06 | Undo a correction | Open the finished February correction › Undo this correction; approve | A second correction reverses the first; February's payslip history lists both | The first correction deleted |
| A07 | Department approval | Tomáš approves Studio only. He opens the April run | He sees 5 Studio people and "9 other people in this run are approved by others"; the pill reads "1 of 3 departments approved"; Finish is unavailable until all three approve | Another department's name list or any of its amounts, including through the address of one of its people |
| A08 | Four eyes | Petra prepares the run and opens it again | Approve is absent for Petra with "You prepared this run, so somebody else must approve it." and the way to choose an approver. With the setting switched off, also after the run was started, she may approve and History records that the rule was off | The preparer approving while the rule is on |
| A09 | A person reads their payslip | Jana gets an alert "Your payslip for April is ready", opens it on her phone | Confirm it is you, then the payslip with Pay received first; Download gives a PDF with the same figures | An amount in the alert, push or email; Marek's payslip opening for Jana (the page says it does not exist) |
| A10 | A new bank account | Jana: My pay › My details › Tell payroll something changed › Bank account. Petra accepts with "from 1 May" | Jana sees Waiting for payroll, then Accepted; April pays to the old account, May to the new; Petra pressing Show is in Jana's History | The account number shown in full without Show; the change applied without Petra |
| A11 | Wages by the hour | Marek enters hours on his phone for three days and presses Confirm my hours; Petra brings in the rest from a file; sends the run | Time shows Confirmed, then Locked · used by April; a later change is refused with the way to correct | Hours edited after the run was sent |
| A12 | New country rules | A rules version for the employer's country starts 1 July with one new person-level field | Needs attention lists it a month ahead; people show Needs details for that field only; the July draft offers "Recalculate with the rules of 1 July" and shows the difference first | A finished June run changing; the new rules applied to a draft without the difference being shown |
| A13 | The whole run was for the wrong period | Finished run › Reverse this run; approve the reversal | Every line has its negative; payslips read Reversed and stay readable | The run or its payslips disappearing |
| A14 | Two employers, two currencies | A UK employer paid weekly in GBP and a Czech one monthly in CZK | Runs list by employer; Totals never add the currencies; each payslip carries its own employer and level | A combined total |
| A15 | Leaving and returning | Record that Jana leaves on 14 April; add her again in September | April pays to the 14th; September offers her old pay number as "used before by Jana" and lets Petra keep it or take a new one | The number given to somebody else |
| A16 | Access withdrawn mid-task | Tomáš has the run open; his role is removed; he presses Approve | "You can no longer approve this. Roles are set in Admin › Finance settings › Access."; the run is unchanged | An approval recorded |
| A17 | Team switch and sign-out | A payslip is open; the person switches team, or signs out on a shared computer | The payslip is gone before anything else is drawn; Back does not bring it back; the next person must confirm identity | A cached amount on screen |
| A18 | A lost answer on Finish | The connection drops as Petra presses Finish | "We could not confirm this was finished. Check"; Check shows Finished once | Two sets of payslips |
| A19 | The accountant | Ivan has Accountant (read only) and no bookkeeping role | He opens finished runs and downloads each run's file; History lists the download | Drafts; any edit control; a pay figure in Month end's package |
| A24 | First payroll operator | The selected team has one active administrator, with or without other members | The administrator selects their own payroll duties in Access and saves. To prepare and approve alone, they also turn off independent approval before creating the run | Salary access through ordinary team administration alone |
| A25 | Somebody is left out | Petra leaves Marek out of April as "Will be paid later", finishes April, then starts a run for the same period with him alone | April reads "13 people · 1 left out"; Marek has no April payslip until the second run finishes; Needs attention lists him until then | Approval blocked by the people already paid in April; Marek silently missing |
| A26 | A sign-in linked later | Marek, added without a sign-in, joins the team; Petra links him | He confirms his identity and reads slips issued to him. Removing his link closes his access. A replacement can read only slips issued to that replacement | A payslip visible to both members; a name or amount in any notice |
| A27 | Paid outside Nessie | Petra pays April from the bank and marks 13 of 14 people paid, then the last one a day later | Rows read Marked paid with their dates; the status line goes from "13 of 14 paid" to "Paid"; undo keeps both records | Any wording that Nessie sent money; an amount typed by hand |
| A20 | An owner without the role | Olga opens Payroll, a run's address and Month end | Payroll and the run say which role is needed; Month end's pack says "Not included: payroll" | Any pay figure, by any route |
| A21 | A program prepares | A paired program proposes the column matching for the provider's file | A proposal panel on the run; Petra accepts; the program's reply names the page | The program reading an amount or a person's details |
| A22 | Keyboard and screen reader | A01 with no pointer and a screen reader | Every step reachable and named; step changes and results announced; focus returns after each flow | A control reachable only by pointer |
| A23 | Long words, zoom, small screen | A01 and A09 in German at 390 px and at 200% zoom | No horizontal scroll, no clipped label, buttons reachable | — |

## Failure and recovery

| What goes wrong | The person reads | What is kept | How they go on |
| --- | --- | --- | --- |
| Payroll cannot be read | "Payroll could not be read. Nothing was changed." | — | Try again |
| A save's answer is lost | "We could not confirm this was saved. Check before trying again." | The typed values | Check; never a blind retry |
| Somebody else changed the record | "Somebody changed this while you were editing. Your typing is kept." | The typed values | Show their version; apply mine on top |
| The file cannot be read | "We could not read this file. Save it as CSV or Excel and try again." | Nothing imported | Choose again |
| The file's total does not match | Both totals and the difference | Nothing imported | Fix the file or the matching |
| Some rows are wrong | The rows, each with its reason | Good rows stay ticked | Fix in place, match by hand, or skip |
| The same file again | "Already brought in on 28 April." | — | Open that import |
| A detail is missing | "To work out {name}'s pay we need: …" | The rest of the run | Enter the details; Enter amounts by hand |
| The country has no rules for this period | "There are no rules for {country} from {date} yet." | The draft | Enter amounts from the provider; wait |
| The run changed after it was sent | "Changed since this version" on the rows | The sent version | Take back to change |
| The role was removed | Which role is needed and where roles are set | Typing, on screen only | Ask; Back |
| Identity not confirmed | "We could not confirm it is you. Your payslips stay closed." | — | Try again |
| The bank file cannot be made for this bank | "A bank file is not available for this bank. Download the list instead." | The payment list | Download the spreadsheet |
| A request to payroll is declined | The reason Petra typed | The request, in the person's list | Send a new one |

Rules: a failure names what was and was not changed; nothing is retried without the person;
a refused or uncertain step never deletes the draft behind it; a count that could not be read
is never shown as zero.

## What the screens need from the service

Not an API design; a list so nothing on a screen has to be guessed in the browser.

| Screen need | The read or command must supply |
| --- | --- |
| Run header and actions | Status, version number, country level, rules version, head count, pay day, and what **this viewer** may do now: send, take back, approve (and for which departments), finish, correct, reverse |
| People tab | Per person: the three amounts or "unknown" (distinct from zero), state, and for Needs details the **keys of the missing fields** |
| Department privacy | For a limited approver: only their people, plus counts for the rest; a person outside scope answers as not found |
| Lines | Kind (earned, deducted, employer), label, amount, last period's amount, and a typed source: person and time, file and row, rules version and rule, or the line corrected |
| What changed | Starters, leavers, changed terms, one-off items, absences, and lines over the threshold, computed by the service against the previous finished run |
| Country form | Field definitions per country and rules version: key, labels and help in every UI language, control kind, person or employer level, needed for calculation, dated, pattern or choices |
| Import | A staged preview: columns found with guesses, rows with a state and a reason key, total check, a token that Import commits exactly once, and undo |
| Corrections | A preview of was, should be and difference per line before anything is created; the list of finished runs a fixed mistake touches |
| Payslip | The lines, year so far, level, issued time, and corrected-by or reversed-by links |
| Needs attention | A list of typed items with the place that fixes each |
| My pay | The caller's own payslips, details (masked) and requests only, behind confirmed identity |
| Every command | A retry key and an outcome lookup for the "could not confirm" state; the roles and four-eyes rule applied at the command, not only on the screen |
| History | Who did what and when, including reveals of masked fields and downloads |

## The fixture and how to prove it

- Fixture folder `admin/e2e/finance-payroll/`, flag `NESSIE_FINANCE_PAYROLL_E2E_FIXTURE`,
  script `test:e2e:finance-payroll`, local and headless only, never in CI.
- Query switches, one per state, so each can be screenshotted alone: `viewer` (manager,
  approver, dept-approver, setup, accountant, worker, member, owner-no-role), `level`
  (recorded, calculated, unavailable), `run` (none, draft, needs-details, waiting, approved,
  finished, corrected, reversed), `people` (none, some, needs-details), `fault` (unread,
  unsure, changed, denied, total-mismatch).
- Fictional employer, people and amounts only; nothing private in a picture.
- Each state at 1280 and 390 px. For the PR, the most significant changes only, at most 20
  images, Before and After side by side; a new screen says "no earlier equivalent" in Before.
- Every screenshot goes to an Opus reviewer briefed as a first-time payroll manager and, for
  My pay, as an employee who has never opened Finance. Adopt wording and flow fixes; list what
  was not adopted and why.
- Add the gate to [focused gates](../../testing/focused-gates.md) when the first tranche lands.
- Before calling a tranche done, a person does its journeys through the real page against the
  real service, not the fixture, and the PR says which environment and revision.

## Build order

Each tranche is useful alone, ships its nessie.works/docs section and all seven languages, and
keeps the existing Finance gate until the rollout decision changes it.

| # | Tranche | A person can then | Depends on |
| --- | --- | --- | --- |
| 1 | Access tab and roles | Give Finance and payroll roles without a super user | The grant writer; three new policy resources |
| 2 | Employers, departments, people, the country form, import | Keep everybody's pay details and send the monthly details to the provider | 1; field definitions (may start as the common fields only) |
| 3 | Pay run at the Recorded level | Bring the provider's figures in, review, approve, finish, issue payslips, mark paid | 2; the payroll service's run, approval and payslip commands |
| 4 | My pay | Read their own payslips; tell payroll something changed | 3; step-up verification for this action |
| 5 | Corrections and reversals | Correct a finished run and undo a correction | 3 |
| 6 | Time and absences | Record hours and absences; let people enter their own | 2 |
| 7 | Month end | Close the month and prepare both packs on one page | The receipts and export work; 3 for the payroll rows |
| 8 | Calculated, first country | Let Nessie work the amounts out | A verified fact set with a named admitter; 2–5 |

Tranches 1 and 2 need no payroll calculation and no payslip; they can start now.

## Rule zero, checked

| Check | Payroll's answer |
| --- | --- |
| A home and a doorway for each capability | The table in [routes, homes and doorways](payroll-model-and-access.md#routes-homes-and-doorways); none is reachable only by address |
| Scope by entitlement in the selected team | Team first, then role, then department; never by project, channel or reporting line |
| Every element names its decision | Lists carry no amounts they are not there to check; counts appear only as news; the run page's tabs are the four questions an approver asks |
| Reuse, never fork | One importer (people, details, provider figures, hours), one country form (person and employer), one run page (ordinary runs and corrections), one receipt flow (employee and bookkeeper), one Access list for all of Finance |

## Words

| Say | Not |
| --- | --- |
| Pay before deductions | Gross |
| Pay received | Net |
| Paid by the employer | Employer contributions, super-gross |
| Tax and insurance details | Statutory parameters, facts |
| Earlier this year | Opening balances, YTD brought forward |
| Finish and issue payslips | Finalise, post, commit |
| Correction | Delta, adjustment run, retro |
| Country rules of 1 Jan 2027 | Fact set v12, ruleset |
| Amounts from your payroll provider | External values, imported |
| Needs details | Incomplete, invalid |
| Person on payroll | Employee record, worker entity |
| Confirm it is you | Step-up, re-authenticate |

"Gross" and "net" appear once each in the help rail, as the words an accountant may use for
"pay before deductions" and "pay received".

## Smaller decisions

| Question | Decision |
| --- | --- |
| Threshold for "different from last time" | 10% of pay received, or any new or missing line; set in settings |
| Are payslips emailed? | No. A notice with a link; the payslip opens only after confirming identity |
| Payslips for somebody without a sign-in | The payroll manager downloads and hands it over; the download is in that person's History |
| Does a payslip show what the employer pays? | Yes, in its own section, unless the employer switches it off |
| Pay numbers | Suggested as the next free number per employer; editable; never reused for another person |
| Who can see a draft run | Payroll manager and, once sent, the named approvers; the accountant only when finished |
| Deleting a person on payroll | Only while "Not finished". Afterwards they are recorded as left and kept |
| Which name payroll shows | The name on payslips with the pay number, for everybody. The live profile name appears only beside "Nessie sign-in" on the person's page |
| Who gives payroll roles | A platform administrator, or a selected-team administrator with payroll delegation. They grant permitted roles to other current team members. The sole team administrator may explicitly assign manager, approver and setup to themselves |
| When the second-approval rule is read | When the run starts. The stored rule applies throughout that run |
| Somebody left out of a run | No payslip and nothing carried forward. "Will be paid later" stays under Needs attention until a run for those dates includes them |
| What marking paid records | The date, where it was paid from in words, an optional reference, and each ticked person's pay received in full |
| Pay in Month end's package | None. The accountant downloads each finished run from Payroll with the payroll role |
| Mixed-currency teams | Totals per currency everywhere; no conversion on payroll screens |

## What the first version leaves out

Decided on 7 December 2026 so that nothing is built ahead of its need. Each stays in the
design above as the later step.

| Left out | Until |
| --- | --- |
| Send for approval, naming an approver, Take back to change, approval alerts | Runs need more than Draft, Approved and Finished |
| A bank file, a payment list, "Record in the cash book", amounts owed to authorities | Payroll stores bank details and filing is supported |
| Bank account, address and personal identifier on a person, and requests to change them | Payroll stores them, masked |
| A picture of the proof on a request; an alert when payroll answers | Requests carry files |
| Correction amounts worked out from a fixed mistake | A country is at the Calculated level for corrections |
| A month-wide payroll pack and payslip bundles | Month end shows payroll rows |

## Country shapes the design leaves room for (level D)

None of these is verified. They are listed so a reviewer can check that each has somewhere to
live on screen; the rule itself arrives with a verified rules version.

| Shape | Where it lives |
| --- | --- |
| A tax year that does not start in January; cumulative or non-cumulative working | Earlier this year; a choice field in Tax and insurance details |
| Weekly, fortnightly, four-weekly or monthly pay | The employer's pay days; the period stepper |
| Extra salary payments in the year or a holiday allowance | Regular items with a month; a line kind |
| Personal allowances, dependants, tax books or cards handed to one employer | Yes-or-no and number fields, dated, with "where to find it" |
| Optional pension schemes with a chosen rate | A choice or percentage field, dated |
| Employer rates that depend on the business (accident insurance group or rate) | Employer-level fields in the same form |
| Totals from earlier in the year or from a previous employer that cap or band later sums | Earlier this year, each with its source |
| Reporting to the tax office on or before pay day | A row on Payments ("to report by {date}") at the Calculated level; otherwise the provider's job, and the page says so |
| Details that are sensitive beyond pay (health, religion-linked tax, union dues) | Visible to Payroll manager only; never in lists, exports for approvers, or notifications |
| Records of working time | Time and absences, with who entered and confirmed |
| Pay bands and pay-gap reporting | Not designed here; a later Reports view for Payroll setup, kept out of person pages |
