# Finance interface review and payroll design

Reviewed source: `dd0a023ed6044bcf41b0e38104948841d81eb9c7` (`main`, 7 December 2026), on dictator.
Scope: every existing Finance interface in `admin/`, plus the full design of the employment,
salary and wages interfaces. No runtime code changed.

## Table of Contents

1. [Existing Finance review](existing-finance-review.md): entry points, gates, live versus
   demo, the per-surface inventory and 24 prioritised findings with file and line.
2. [Finance structure, receipts and month end](finance-structure-receipts-month-end.md): the
   redesigned menu and home, scan and submit a receipt, and the monthly accountant handoff.
3. [Payroll model and access](payroll-model-and-access.md): vocabulary, records, the three
   country support levels, versioned rules, who sees what, routes and the agent boundary.
4. [Payroll screens](payroll-screens.md): every screen and state for people, employment, pay,
   time, pay runs, payslips, corrections, settings and My pay, at 1280 and 390 px.
5. [Payroll journeys and acceptance](payroll-journeys-and-acceptance.md): acceptance journeys,
   failure recovery, accessibility checks, the fixture plan, build order and copy.

## Verdict

- **Live Finance is a working bookkeeping tool that only platform super users can open.** Every
  other team member is shown Finance in the main menu and lands on one sentence and a demo link
  (finding F01). That is the largest defect: a doorway everybody has to a room nobody may enter.
- **The live screens are correct but arranged by data, not by job.** Fourteen flat menu rows,
  view switches hidden inside a Filters popover, editors that replace the page without an
  address, and three places that show a raw record ID.
- **Scanning a receipt is a file field and seven typed fields, capped at 5 MiB.** There is no
  camera step, no reading of the document into the form, no way for an ordinary employee to
  submit one, and no review queue.
- **The monthly accountant handoff exists but is the last block of a reports page**, under the
  label "Freeze export", with no check of what is still unfinished and no originals bundle.
- **Payroll does not exist anywhere**: no model, route, screen or policy resource. The earlier
  Finance plan lists it as a non-goal. This design is new work, not a correction.

## Evidence levels

Each claim in these documents carries one of four levels. Nothing here is level D presented as
anything else.

| Level | Meaning | Where it applies |
| --- | --- | --- |
| A | Read in source at the revision above; file and line cited | Gates, routes, menus, components, copy, limits |
| B | Read in repository documents that describe behaviour I did not execute | Demo inventory counts, API authority, test coverage |
| C | Design judgement against the UI design skill, navigation rulebook and Rule zero | Structure, wording, layout recommendations |
| D | Model knowledge of payroll practice in the EU and UK, not checked against official sources | Every country-specific payroll statement |

## What was not done

- **No screen was rendered.** Findings come from source, not from a browser. A finding that
  depends on rendered geometry (overflow, target size, contrast) is marked "needs rendering".
  The reproduction steps are written so the implementer can run them.
- **No production or signed-in session was used**, so nothing here verifies deployed behaviour.
- **No payroll law was verified.** The design treats every country rule as data that a named
  person admits with a source, and ships with no country at the "calculated" level.
- **The 547-screen demo was not re-audited screen by screen.** Its own registers do that
  ([coverage](../../plans/2026-11-04-finance/coverage.md),
  [retirement checklist](../../testing/finance-catalogue-retirement.md)). This review maps the
  demo's twenty groups to live surfaces and records what is still demo-only.
- **No naive-user review of pictures**, because there are no pictures yet. The UI skill requires
  it before delivery; it belongs to the implementation tranche that draws the fixture.

## Decisions taken here

These were open and are now decided, each with the default a person would want. Change any of
them in review; none blocks building the others.

| # | Question | Decision |
| --- | --- | --- |
| D1 | Is payroll a new section or part of Finance? | Part of Finance, as a "People and pay" group. One section, one menu, one settings home. |
| D2 | Does Nessie calculate tax and social contributions? | Not at first. Each country has a support level; the default is **Recorded**: Nessie prepares the inputs, the accountant or payroll provider returns the results, Nessie stores and pays from them. **Calculated** is admitted per country and version, never assumed. |
| D3 | Can somebody be on payroll without a Nessie sign-in? | Yes. A worker record is payroll's own. When the worker is also a team member it is linked by UOA subject and shows their live name; payroll never copies a UOA profile. |
| D4 | Who sees salaries? | Nobody by default, including organisation owners and Finance users. Pay is a separate grant. A worker always sees their own. |
| D5 | Is there a manager view of a team's pay? | Not by reporting line: UOA holds none and Nessie must not store one. Approval is by named role, which can be limited to payroll's own departments; a department approver sees only that department's people and amounts. |
| D6 | How is a finished pay run corrected? | Never edited. A correction is a new linked run that reverses or adjusts, and it can itself be reversed. The original payslip stays readable and is marked superseded. |
| D7 | Does Nessie move money? | No. It produces a payment file and records that a person says it was paid. `payment_execute` stays unsupported, as in the capability standard. |
| D8 | Where do employees submit receipts? | Finance › My pay and expenses, open to every team member, separate from the bookkeeper's Receipts list. |
| D9 | Where does the month end live? | One page, Finance › Month end, that owns the checklist and both handoffs (books and payroll). Reports keeps the reports. |
| D10 | Which languages do payslips use? | The worker's chosen document language where Nessie has it, with statutory labels in the employer country's language. Screens stay in the seven UI languages. |

## Gaps the next person must close

1. Country rules for payroll: sources, versions and the named admitter (level D today).
2. Whether UOA can supply an employer country and legal-entity list, or whether payroll's
   employer record stays wholly product-owned (this design assumes product-owned, like the
   invoice issuer).
3. Retention and erasure periods for payroll records per country. The design shows where the
   period appears and refuses to invent one.
4. The rollout decision for Finance itself. The design assumes the pilot gate is replaced by
   grants; until then every new screen keeps the existing gate.
5. Rendered evidence for every finding marked "needs rendering".

## How to verify this review

Run the admin with `pnpm dev`, sign in as a team member who is not a platform super user and
open `/finance`; then sign in as a super user and walk the journeys in
[the review](existing-finance-review.md#acceptance-journeys-for-the-existing-screens). The
existing headless journeys are `test:e2e:finance-bank`, `test:e2e:finance-drafts`,
`test:e2e:finance-payables`, `test:e2e:finance-journey` and the `finance-native-*` family in
`admin/package.json`. None of them covers a non-pilot member, a phone camera, or month end.
