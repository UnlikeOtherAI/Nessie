# Payroll model and access

This is the contract the screens in [payroll screens](payroll-screens.md) are drawn from. It
uses the payroll service's own terms (pay number, effective-dated terms, period, entry, run
version, correction by signed delta, payslip) and gives each the word a person sees.

Evidence: structure is design judgement (C). Every country statement is level D, taken from the
service team's list of facts to accommodate or from model knowledge, and is an example of the
*shape* of input the screens must carry, never a rule to implement from this page.

## Words

| Service term | On screen | Meaning for a person |
| --- | --- | --- |
| Employer | Employer | The legal business that pays people in one country. A team can have several |
| Worker | Person on payroll | Somebody an employer pays. May or may not have a Nessie sign-in |
| Pay number | Pay number | The number payroll and the payslip use for this person at this employer |
| Legal name | Name on payslips | The name payroll prints. Typed for payroll; never read from a profile and never written to one |
| Terms (effective-dated) | Pay and contract | Country, currency, how often they are paid, base pay, from a date |
| Country facts | Tax and insurance details | What the country needs to work out pay: a tax code, an exemption, a pension rate |
| Starting figures | Earlier this year | Totals from before Nessie or from another employer that the country's sums need |
| Period | Pay period | The dates the pay is for, and the pay day |
| Entry | Line | One amount for one person in one period: earned, deducted, or paid by the employer |
| Source reference | Where this came from | Entered by a person, read from a file, worked out by rules, or a correction of another line |
| Run | Pay run | Everybody's lines for one employer and one pay period |
| Run version | Version | A run as it stood when sent for approval; every later change makes a new one |
| Approve / finalise | Approve / Finish | Approve: the amounts are agreed. Finish: payslips are issued and the run is locked |
| Correction (signed delta) | Correction | A new run that adds or takes away amounts from a finished one |
| Payslip | Payslip | What one person was paid for one period and why |
| Fact set | Country rules | The published, dated set of rates and rules Nessie may calculate with |
| Department | Department | Payroll's own grouping for cost and approval. Not an organisation chart |

Words to keep off the screen: delta, jurisdiction, fact set, entry, finalise, ruleset,
effective-dated, gross-to-net, employee ID, UUIDs. Say: correction, country, country rules,
line, finish, "from 1 March", "from pay before deductions to pay received".

## Records and what owns them

```
Team (the data boundary)
 └─ Employer            legal name, country, registrations, pay days        [payroll's own]
     ├─ Department       name, cost code                                    [payroll's own]
     ├─ Person on payroll   pay number, legal name, tax identifiers,
     │    │                 bank details, optional UOA subject reference    [payroll's own]
     │    ├─ Pay and contract (dated)   country, currency, frequency, base pay,
     │    │                             hours, contract type, department, start, end
     │    ├─ Tax and insurance details (dated, per country)
     │    ├─ Earlier this year          opening totals with their source
     │    ├─ Regular items (dated)      allowances, deductions, benefits
     │    └─ Time and absences          hours, leave, sickness, per period
     └─ Pay run (per pay period)
          ├─ Version 1..n     lines per person: earned / deducted / employer, with source
          ├─ Approvals        who, when, which version, which departments
          ├─ Payslips         one per person per finished version
          ├─ Payment list     who is owed what; marked paid by a person
          └─ Corrections      later runs that point back at this one
Country rules (shared, read-only)   country, version, in force from, what it covers
```

Rules that follow from the platform:

- **The team is the boundary.** A run, a person on payroll and a payslip belong to one team and
  are invisible to every other, to organisation owners and admins as well.
- **UOA owns identity.** A person on payroll is linked to a team member by UOA subject only.
  The name on payslips, tax identifiers, home address and bank details are payroll evidence,
  entered for payroll, and are never used to fill or override a profile. Payroll stores no
  email, avatar or display name.
- **One name in payroll.** Lists, runs, payslips and downloads show the name on payslips and
  the pay number ("Jana Nováková · 014") for everybody, signed in or not, so the screen and
  the payslip agree. The linked team member's name is read live from UOA and appears in one
  place: the "Nessie sign-in" row of the person's page.
- **The link decides who reads the payslips.** A member is linked when the person is added or
  later, changed or removed by a payroll manager with a reason, and one member links to at
  most one person per employer. A payslip records its recipient when it is issued. Both that recipient and the current
  sign-in must match before an employee can open it. Removing the link revokes access.
  Each link, change and removal is in the person's History.
- **The employer is not the team and not the organisation.** It is commercial configuration,
  like the invoice issuer. Where an issuer already exists for the same legal business the
  employer form offers "Use the details from invoicing", which copies nothing but points at
  the same record once that record is shared (a refactor to plan, not a second copy).
- **A department is payroll's grouping** for cost codes and approval. It must not be reused as
  a reporting line, a permission group elsewhere, or a mirror of UOA teams. If UOA later
  supplies departments, bind to them by reference and migrate.
- **Nothing finished is edited.** Terms, details, runs and payslips are appended to. The screen
  always offers the two honest verbs: "It changed from a date" and "Fix a mistake".

## Three levels of country support

The registry of country rules starts empty, as the invoice issuer's did. Each country an
employer pays in is at exactly one level, shown on the employer, on every run and on every
payslip.

| Level | Badge | What Nessie does | What the person does |
| --- | --- | --- | --- |
| **Recorded** (default, every country) | "Amounts from your payroll provider" | Keeps people, terms, time and changes; prepares the monthly pack for the provider or accountant; stores the amounts that come back; makes payslips available; builds the payment list | Sends the pack; brings the results in by file or by typing; approves |
| **Calculated** (per country and version, only when admitted) | "Worked out by Nessie · rules of 1 Jan 2027" | All of the above, and works out deductions and employer amounts from a verified fact set | Keeps the tax and insurance details complete; reviews; approves |
| **Not available** | "Payroll is not available for this country yet" | Keeps the person and their contract only | Runs payroll elsewhere |

Consequences the screens must show:

- A run for a Calculated country still lists **every line's source**. A line the rules produced
  names the rules version; a line a person overrode says who and why.
- **A missing detail never becomes zero.** If a person lacks a detail the rules need, that
  person is "Needs details" in the run; nothing is calculated for them and the run cannot be
  sent for approval until the detail is entered or their amounts are typed in from the provider
  ("Enter amounts by hand for this period").
- **External values are first-class.** Any run, at either level, can take amounts from a file
  or by hand. Those lines carry the file's name and row as their source.
- **A rules version is pinned to the run version.** Reopening a run does not silently move it
  to newer rules; the page offers "Recalculate with the rules of {date}" and shows the
  difference before anything is saved.
- When rules for a period arrive late or change after a run is finished, Nessie lists the
  affected finished runs under Month end › Needs attention and proposes corrections. It never
  recalculates a finished run in place.

## Tax and insurance details: one form, any country

Country inputs are data, not code. Each admitted country version publishes a list of fields;
the same form component draws all of them, so a new country needs no new screen.

A field definition carries: a key, the label in each UI language, one sentence of help that
says **where a person finds the value** ("On the P45 from their last job, or the letter from
HMRC"), the kind of control, whether it belongs to the person or the employer, whether it is
needed before pay can be calculated, and whether it is dated.

| Control kind | Used for | Example fields (level D, from the service team's list) |
| --- | --- | --- |
| Code with a pattern | Short official codes | GB: HMRC tax code; GB: National Insurance category letter |
| One of several | A fixed choice | GB: cumulative or "week 1 / month 1" basis; LT: contract type; LT: accident group; EE: funded pension rate |
| Yes or no | An election | EE: apply the basic exemption here; LV: tax book handed to this employer; PL: PIT-2 reduction applies; PL: in the PPK scheme; LT: NPD applied; LT: takes part in the pension scheme |
| Whole number | Counts | LV: dependants |
| Percentage | Rates set for this employer or person | PL: employer accident insurance rate; PL: PPK contribution rates |
| Money | Amounts | EE: exemption amount to apply; PL: deduction allowance |
| Money, as a starting figure | Totals from earlier in the year | LV: social insurance base so far this year; LT: gross pay so far this year; PL: pension base and tax base so far this year |
| Date | When an election started | Any of the above that is dated |

Every field also has, without a country asking for it:

- **From** (the date it applies from), because almost all of these change.
- **Where this came from**: typed, read from a named file, carried from last year, or reported
  by the person on My pay. A file or picture can be attached as proof.
- **"I don't know yet"**, which records that somebody looked and leaves the field missing, so
  the run page can say who to ask.

Employer-level fields (an accident rate, an accident group where it is the employer's) sit on
the employer's page under the same form and the same rules.

**A future country** arrives as a new rules version with its own field list. People already on
payroll in that country then show "Needs details" for exactly the new fields, with one page
that walks through them person by person, or one import.

## Getting details in without typing each one

Three ways, all ending in the same review step, and none of them asks for a file format a
person has to learn.

1. **One person at a time**: the form above, inside Add a person or on their page.
2. **Many people from a spreadsheet**: People › Import. Choose a file (CSV or Excel) or paste
   cells. Nessie shows the columns it found and its guess for each ("Tax code → HMRC tax
   code"); the person corrects the guesses with a dropdown per column. A preview lists every
   row as Ready, Needs a look (with the reason in words) or Will be skipped. Nothing is saved
   until Import is pressed; rows that need a look can be fixed in the preview. The mapping is
   remembered for the next import from the same source.
3. **From the payroll provider's monthly file**: the same importer on a pay run, mapping
   columns to lines (pay before deductions, tax, employee insurance, employer insurance, pay
   received). A total row is checked against the sum of the lines and a mismatch stops the
   import with both numbers shown.

Rules for all imports: the file is kept as evidence and listed on the run or person; a row
never matches a person by name alone (pay number, then the country's personal identifier,
then an explicit choice); importing the same file twice is recognised and refused with a link
to the first import; an import can be undone as a whole until a run that used it is approved.

## Changing and correcting

| The person says | Screen offers | What is stored | Effect on finished runs |
| --- | --- | --- | --- |
| "Their pay goes up from 1 March" | It changed from a date | New dated terms from 1 March | None; later runs use it |
| "The tax code was wrong since January" | Fix a mistake | A corrected value from the original date; the wrong one kept as history | Lists the finished runs it touches and offers a correction for each |
| "We overpaid a bonus in April" | Correct this run | A correction run: lines of −amount pointing at the April lines | April stays as issued; a new payslip shows the correction |
| "That correction was itself wrong" | Undo this correction | A second correction reversing the first, linked to it | Both stay in the history |
| "The whole run was a mistake" | Reverse this run | A correction with the negative of every line | Payslips marked reversed, still readable |

A correction is always dated when it is made and names the period it corrects. Whether it is
paid with the next ordinary run or as its own payment is a choice on the correction, with the
country's support level deciding whether Nessie works out the tax effect (Calculated) or asks
for the provider's figures (Recorded).

## Who sees and does what

Pay is not part of the existing Finance grants. Nobody receives any of the rows below by being
an organisation owner, an admin, a Finance user or a platform super user.

New policy resources, using existing actions (`view`, `create`, `edit`, `approve`, `export`,
`admin`), granted through the one grant writer and shown in Finance settings › Access as roles:

| Role (on screen) | Grants | Can | Cannot |
| --- | --- | --- | --- |
| **Payroll manager** | `finance_payroll_people` view, create, edit; `finance_payroll_run` view, create, edit, export; `finance_payroll_setup` view | Prepare and finish runs | Approve through the manager role alone; see other teams |
| **Payroll approver** | `finance_payroll_run` view, approve; optionally limited to departments | See and approve the runs, or the departments, they are named for | Edit lines; see people outside their departments |
| **Payroll setup** (held alone or added to any role above or below) | `finance_payroll_setup` view, admin | Employers, departments, pay days, regular items, approval rule, country level | See anybody's pay through this grant |
| **Accountant (read only)** | `finance_payroll_run` view, export; `finance_payroll_people` view | Read finished runs and download packs | Change anything; see drafts unless shared |
| **Person on payroll** | none needed; it is their own record | Their own payslips, details and requests under My pay | Anybody else's |

Select one or more roles per person in Finance settings › Access. A team owner or administrator with explicit Payroll setup Bind can assign roles covered by their own unconditional permissions. Platform administrators can also staff the team. Department selections apply to the approver role. A payroll manager can prepare a run and another approver can approve it under the run’s independent-approval rule.

The sole active team administrator can select **Yourself**, choose Payroll manager, Payroll approver and Payroll setup as needed, and save. This works when the team also has ordinary members. The audit records each change. Pay runs keep the approval rule in force for their pay day at creation.

Privacy rules the screens enforce and the service must mirror:

- **Department scope.** An approver limited to departments sees only those people and their
  lines, the department's totals, and a count (not the amounts) for the rest of the run. The
  run finishes only when every department with people in it has an approval. A person with no
  department is approved by an unrestricted approver.
- **Own payslip is separately authorised.** Opening any payslip or the tax and insurance
  details of oneself asks for a fresh confirmation of identity once per session, on every
  device, in addition to being signed in. Use the platform's
  [step-up verification](../../step-up-verification-spec.md); if that is not built for this
  action when payroll ships, own payslips stay closed rather than open without it.
- **Independent approval.** The run keeps the approval rule in force when it starts. With
  independent approval enabled, another person with the approver grant must approve it.
  Changes in Payroll setup apply to future runs.
- **Sensitive fields are masked until asked for.** Bank account, personal identifier and home
  address show their last characters; "Show" reveals one field and writes who looked to the
  record's history. Sickness and other absence reasons are visible to Payroll manager only.
- **No amount leaves by notification.** Alerts and emails say "Your payslip for March is
  ready" and never an amount, a name of another person or a file.
- **Search, recent items and the page assistant never see pay.** Payroll pages are marked
  private in full; the shell search does not index them.
- **Exports are grants and are logged.** Every pack and payslip download records who, when and
  which version.
- **Pay leaves through Payroll only.** The accountant's payroll role is separate from every
  bookkeeping role. Month end's package embeds no pay figure; it says "Not included: payroll"
  and, for somebody who may read finished runs, links to Payroll.

Denied states name the role and the home: "Only a payroll manager can open this. Roles are set
in Admin › Finance settings › Access." Never a bare "not available".

## Agents and paired programs

- A paired program or agent may **prepare**: draft a run's inputs, match an import's columns,
  propose a correction. A person **sends for approval, approves, finishes and marks paid**.
  This is the existing Finance rule ("a program prepares, the person posts").
- Structured agent reads of pay stay unavailable. The disclosure sink cannot express "these
  people only", and an empty basis means unrestricted, so the read refuses before any amount
  enters context. The one representable case, a person's own payslip read as that person, is a
  later, separate admission.
- Proposals appear as the existing proposal panel at the top of the owning page (run, person),
  with Approve and Decline, exactly as on cash and invoices.

## Routes, homes and doorways

All under the one navigation registry (`admin/src/navigation/finance-surfaces.ts`), section
`finance`, root `/finance`. Tabs use `useTabParam`; nothing below puts a name or amount in an
address.

| Address | Page type | Screen | Back |
| --- | --- | --- | --- |
| `/finance/live/payroll` | Detail (tab host: `tab` = runs, attention) | Payroll | Finance |
| `/finance/live/payroll/runs/new` | Flow | Start a pay run | Payroll |
| `/finance/live/payroll/runs/:runId` | Detail (tab host: people, changes, totals, payments, history) | Pay run | Payroll |
| `/finance/live/payroll/runs/:runId/people/:workerId` | Nested detail | One person's pay in this run | The run |
| `/finance/live/payroll/runs/:runId/import` | Flow | Bring in amounts | The run |
| `/finance/live/payroll/runs/:runId/correct` | Flow | Correct this run | The run |
| `/finance/live/payroll/people` | Detail (filters in the address) | People on payroll | Finance |
| `/finance/live/payroll/people/new` | Flow | Add a person | People |
| `/finance/live/payroll/people/import` | Flow | Import people or details | People |
| `/finance/live/payroll/people/:workerId` | Detail (tab host: contract, tax, items, time, payslips, history) | A person on payroll | People |
| `/finance/live/payroll/time` | Detail (period and department in the address) | Time and absences | Finance |
| `/finance/live/payroll/payslips/:payslipId` | Nested detail | Payslip | Where it was opened from |
| `/finance/live/me` | Detail (tab host: payslips, receipts, details, time) | My pay and expenses | Finance |
| `/finance/live/month-end` | Detail (period in the address) | Month end | Finance |
| `/admin/finance?section=employers` | Settings tab | Employers and departments | — |
| `/admin/finance?section=payroll` | Settings tab | Pay days, regular items, approval, country rules | — |
| `/admin/finance?section=access` | Settings tab | Who can use Finance | — |

Homes and doorways (Rule zero, check 1):

| Capability | Home | In-context doorways |
| --- | --- | --- |
| Run payroll | Finance › Payroll | Finance home "This month" row; Month end › Payroll step; alert "March pay run is waiting for your approval" |
| Keep people's pay details | Finance › People on payroll | A run's "Needs details" row; Admin › People › a member's page shows "On payroll at {employer}" to payroll roles only, linking here |
| Hours and absences | Finance › Time and absences | A run's People tab for hourly people; My pay › Time for the person |
| A person's own pay | Finance › My pay and expenses | The payslip alert; the Personal Assistant's card |
| Employers, rules, roles | Admin › Finance settings | A `SetupDoorway` on Payroll when no employer exists; every denied state |
| Month end | Finance › Month end | Finance home; Reports header action; the ledger's Period close tab |

## States every payroll screen has

| State | What the person reads | What they can press |
| --- | --- | --- |
| First time (no employer) | What payroll does here, in three numbered steps | Set up in Admin › Finance settings |
| First time (employer, nobody on payroll) | "Add the first person" with the two ways in | Add a person, Import |
| Returning | Their list or run | The one primary action |
| Needs details | Who lacks what, in words | Enter the details; Enter amounts by hand |
| Denied | Which role is needed and where roles are set | Go to that page (if they may); Back |
| Country not available | Which country, and that the contract is still kept | Back |
| Loading | A list skeleton, never a zero | — |
| Could not be read | "Payroll could not be read. Nothing was changed." | Try again |
| Changed elsewhere | "Somebody changed this while you were editing. Your typing is kept." | Show their version; keep mine and review |
| Not sure it was saved | "We could not confirm this was saved. Check before trying again." | Check |
| Finished and locked | Finished on {date} by {person} | Correct this run |
