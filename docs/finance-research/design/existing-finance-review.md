# Existing Finance review

Source revision `dd0a023ed6`. Evidence levels (A source, B repository documents, C design
judgement) are defined in [the overview](overview.md#evidence-levels). Nothing was rendered;
"needs rendering" marks what a browser must confirm.

## How a person gets in

| Entry point | Lands on | Who sees it | Evidence |
| --- | --- | --- | --- |
| Main menu › Finance (desktop rail, browser bar, phone tab or More) | `/finance` | Every member of a work team | A: `admin/src/navigation/nav-items.tsx:159`, `admin/src/providers/useSectionFeatures.ts:53` |
| Phone, Finance tab | The Finance menu as a root list, then `/finance/live` | Same | A: `admin/src/navigation/finance-surfaces.ts:4` (`contextualList`), `admin/src/layouts/admin-shell/PhoneContextualRoot.tsx:8` |
| Installed phone apps with fixed tabs | Finance row inside the Clients menu | Same | A: `admin/src/layouts/admin-shell/CommsSidebarNav.tsx:189`; B: [finance mock](../../testing/finance-mock.md) |
| Clients › a business or person › Finance | The client's Finance context inside the Clients page | Pilot only; others are sent back to the record with a notice | A: `admin/src/components/features/finance/live/useClientFinanceSection.ts:12` |
| Admin › Finance | `/admin/finance` (settings) | Platform super users | A: `admin/src/layouts/admin-shell/admin-nav-items.tsx:147` |
| Finance home › More Finance › Finance settings | `/admin/finance` | Pilot | A: `admin/src/components/features/finance/native-summary/FinanceNativeHome.tsx:53` |
| A proposal card or link with `?proposal=` | The owning record page | Pilot with the grant | A: `admin/src/components/features/finance/cash/CashReceiptDetail.tsx:50` |
| A paired program (Nessie MCP, Finance section) | Answers with the page where the person acts | Person's `finance_read` / `finance_write` | B: [native access](../../testing/finance-native-access.md) |
| Sidebar › View Finance demo, home › Demo with example records | `/finance/overview` (fictional) | Every member | A: `admin/src/layouts/admin-shell/FinanceSidebarContent.tsx:51`, `FinanceNativeHome.tsx:56` |
| Old addresses | `/finance/live/issuer`, `/finance/live/cash/preferences`, `/finance/live/general-ledger/accounts/new` redirect to settings tabs | Pilot | A: `admin/src/pages/FinancePage.tsx:37` |

## The gates, in the order they apply

| Gate | Rule | Evidence |
| --- | --- | --- |
| Section | Finance is listed for every work-team member. No entitlement is read | A: `useSectionFeatures.ts:53` |
| Page admission (browser) | Selected team and `user.superAdmin === true` | A: `admin/src/providers/useFinancePageAdmission.ts:12` |
| Authority (server) | The original human's selected-team membership, then the platform pilot | A: `api/src/services/finance-authority.ts:50`; B: [finance authority](../../testing/finance-authority.md) |
| Operation | A policy grant per resource and action: `finance_cash` (view, create, edit, link, revoke), `finance_draft`, `finance_issuer`, `finance_invoice`, `finance_credit`, `finance_settlement`, `finance_forecast`, `finance_books`, `finance_cash_recovery`. No action implies another | A: `admin/src/facades/policy/form.ts:6`, `packages/schemas/src/finance-cash.ts:30`; B: [capabilities](../../standards/finance-capabilities.md#native-operation-admission) |
| What the page offers | The read returns `write` and `reconcile` (cash), `admittedActions` (invoices, credits, settlements), `actions.create` (drafts), `canWrite` and `canClose` (ledger); buttons are filtered by them | A: `packages/schemas/src/finance-cash.ts:195`, `FinanceNativeRoute.tsx:52`, `GeneralLedgerWorkspace.tsx:255` |
| Where grants are edited | Super users › Access rules, as raw resource and action names | A: `admin-nav-items.tsx:341`, `admin/src/router.tsx:487` |
| Agents | Structured Finance reads are refused before work; the page assistant works the page's own controls and cannot read private regions | B: [capabilities](../../standards/finance-capabilities.md#source-disclosure-handoff); A: `data-nessie-private` on every workspace root |

Organisation owners and admins have no shortcut through any of these. That is deliberate and
documented; the defect is that nothing on screen says so (F01, F02).

## Live and demo

- **Live** is `/finance`, `/finance/live` and everything under `/finance/live/`. It reads the
  selected team's records through the API (A: `FinancePage.tsx:86`).
- **Demo** is every other `/finance/:screen` address. It renders 547 authored screens over
  browser-only fictional records and makes no backend request (B: finance mock). A plain bar
  above it reads "Demo with example records" with a button back (A: `FinancePage.tsx:90`).
- The two have different menus. Live draws up to fourteen rows from grants
  (`FinanceSidebarContent.tsx:31`); demo draws the nine authored destinations
  (`admin/src/components/features/finance/finance-menu.ts:18`). Entering the demo replaces the
  menu a person was using (F14).
- Live failure never falls back to demo values. Each read shows loading, denied, unavailable or
  empty in its own words (A: `CashWorkspace.tsx:136`, `FinanceNativeRoute.tsx:75`).

## Inventory: designed versus implemented

The demo's twenty groups are the designed inventory. "Live" means the component exists and is
routed at this revision (A). It does not mean the journey was exercised here.

| # | Designed (demo group) | Live surface | State | What is still only designed |
| --- | --- | --- | --- | --- |
| 01 | Home and access | `/finance`, Clients › Finance | Partial | A restricted-access explanation, first-time setup, a team-level "who can use Finance" |
| 02 | Receipt review | `/finance/live/cash/receipts/:id` | Partial | Source beside fields; "Needs review" and "Ready" as states; a review queue |
| 03 | Receipt currency and lines | Receipt › Line items | Live | Receipt in a currency other than its account's |
| 04 | Duplicates and conflicts | Upload refusal with "Open kept receipt"; revision conflict notice | Partial | Compare two receipts, keep both, decision history |
| 05 | Intake and upload | Receipts › Add receipt (one file) | Partial | Several files, team inbox address, mail rules, camera |
| 06 | Scan recovery | Category suggestion reports an unreadable file | Demo only | Processing and Failed states, retry, manual entry after failure |
| 07 | Source evidence | Receipt › Original file (viewer and download) | Live | — |
| 08 | Accounts | `/finance/live/cash/accounts` | Live | Child accounts |
| 09 | Transaction editors | Record transaction, Record transfer, Reverse | Live | Balance adjustment as its own action |
| 10 | Lists and calendar | Transactions with search, dates, category, tag | Partial | Calendar, multi-select, batch category change |
| 11 | Statement import | Bank reconciliation › Import statement | Live | — |
| 12 | Reconciliation | Unmatched, matched, statements; match, combine, close, reopen | Live | — |
| 13 | Invoice creation | `/finance/live/drafts` | Live | Starting from Invoices (F05) |
| 14 | Invoice design | Admin › Finance › Issuer and numbering | Partial | Layout and branding |
| 15 | Issue and delivery | Prepared documents, delivery | Live | — |
| 16 | Payments, credits, refunds | Recorded receipts and refunds; Credit notes | Live | — |
| 17 | Suppliers | Suppliers › supplier › bills | Partial | One list of everything owed (F10) |
| 18 | Schedules and templates | Scheduled entries, Transaction templates | Live | — |
| 19 | Reports and preferences | Reports (cash, accounting statements), accountant export; settings tabs | Live | A month-end page (F08) |
| 20 | Agents and scenarios | Proposal panels on the owning pages | Live | — |
| — | Employment, salary, wages | Nothing | Absent | Everything; a declared non-goal of the 2026-11-04 plan (`docs/plans/2026-11-04-finance/README.md:64`) |

Also live with no demo counterpart: General ledger (chart, journals, source review, period
close), Clients context, Look up a Finance operation.

## Findings

Priority: **P0** a person is stopped or misled about access or money; **P1** a core job is hard
to find or finish; **P2** friction or inconsistency; **P3** tidy-up. Each has a reproduction a
person can follow and the smallest fix. The designs are in
[structure, receipts and month end](finance-structure-receipts-month-end.md).

### P0

**F01. Everybody is shown Finance; almost nobody may use it.** (A)
`useSectionFeatures.ts:53` lists Finance for every member, `useFinancePageAdmission.ts:12`
admits only platform super users, and `FinanceNativeHome.tsx:39` then prints "Finance records
are not available with your current access." above a single row, "Demo with example records".
Reproduce: sign in as an ordinary member, press Finance. Expected by Rule zero: a doorway that
leads somewhere, or no doorway. Fix: the home shows what Finance is, who in this team can give
access, and the member's own area (My pay and expenses); the row is hidden only when the person
has none of those.

**F02. Nobody on the team can find out who grants Finance access, and a team admin cannot grant
it.** (A) Denials are sentences with no next step: "You do not have access to this cash book."
(`cash.denied`), "Your team access rule does not allow this action." (`ledger.errors.denied`).
The grants are edited under Super users › Access rules (`admin-nav-items.tsx:341`) against names
such as `finance_cash` and `link` (`facades/policy/form.ts:19`). Reproduce: as a team admin
with the pilot flag but no `finance_cash` grant, open Finance › Accounts. Fix: Finance settings
gains an Access tab with named roles that write the same grants through the one grant writer;
every denial names that page.

**F03. A phone photo of a receipt is often refused, and the form asks for everything the picture
already says.** (A) The limit is 5 MiB (`packages/schemas/src/finance-cash-receipts.ts:13`),
the field is a plain file input with no camera hint (`cash/CashForm.tsx:138`), and description,
date, currency and amount are required before the file is saved
(`facades/finance-cash/form.ts:22`, `:107`). The team's model already reads the file for a
category and compares its amount and date with what was typed (`receiptCategory.amountDiffers`),
so the reading exists and is used only to contradict the person afterwards. Reproduce: on a
phone, Receipts › Add receipt, choose a 7 MB camera photo. Fix: capture first, read into the
form, let the person correct; raise or downscale to fit the limit.

**F04. An employee cannot hand in a receipt.** (A) Adding one needs the cash `create` grant
(`CashWorkspace.tsx:68`) behind the pilot gate. There is no submit-for-review path and no place
that shows a person their own submitted receipts. Fix: My pay and expenses › Receipts, open to
every member, feeding a bookkeeper's review queue.

**F05. Invoices has no way to start an invoice.** (A) The list's only header action is
"Prepared documents" at low priority (`native-documents/FinanceNativeDocumentInventory.tsx:68`);
the home header has no action at all (`FinanceNativeHome.tsx:31`). A person must know to open
Invoice drafts, create a draft, then follow the issue doorway. Reproduce: Finance › Invoices on
an empty team; there is nothing to press. Fix: "New invoice" as the primary action on Invoices
and on the home; drafts and prepared documents become filters of the one Invoices list.

### P1

**F06. The main view switch on two pages is inside the Filters popover.** (A) Bank
reconciliation's Unmatched lines / Matched lines / Statements strip
(`bank/BankWorkspace.tsx:65`) and Reports' Cash reports / Accounting statements strip
(`cash/CashReportsWorkspace.tsx:198`) are passed as `filters` to `FinanceFilterHeader`, which
draws them only after the funnel icon is pressed (`FinanceFilterHeader.tsx:37`). The badge then
counts the chosen view as an active filter (`BankWorkspace.tsx:61`,
`CashReportsWorkspace.tsx:190`). Reproduce: open Reports and look for the balance sheet. Fix:
the strip goes at the top of the page body, in the address through `useTabParam`, as the UI
skill requires; Filters holds only filters.

**F07. The menu is fourteen flat rows named after record types, and two destinations are missing
from it.** (A) `FinanceSidebarContent.tsx:31` lists Finance, Accounts, Transactions, Receipts,
Suppliers, Bank reconciliation, Scheduled entries, Transaction templates, Reports, Choose a real
client, Invoice drafts, Invoices, Credit notes, Recorded receipts and refunds, View Finance
demo. General ledger and Finance settings appear only under "More Finance" on the home
(`FinanceNativeHome.tsx:41`), which on a wide screen sits beside the same menu and repeats most
of it in a different order. Fix: four named groups, one order, every destination in the menu.

**F08. The accountant handoff is the last block of Reports and does not check that the month is
ready.** (A) "Accountant export" follows three tables (`CashReportsWorkspace.tsx:121`); its
button says "Freeze export"; the period defaults to the current month to date
(`CashReportsWorkspace.tsx:173`), so last month needs both dates typed. Nothing there tells the
person about receipts still awaiting entry, unmatched bank lines or unposted source records;
that last count exists only on General ledger › Period close (`ledger.closeCoverage`,
`GeneralLedgerWorkspace.tsx:273`). The file holds links to originals, not the originals. Fix: a
Month end page that owns the checklist, the close and the handoff.

**F09. Typed work is lost on Back or reload in the list editors.** (A) `CashWorkspace.tsx:53`,
`cash/CashSchedules.tsx:36` and `cash/CashTemplates.tsx:31` keep the open form in component
state. The receipt page registers a local Back for its editor (`CashReceiptDetail.tsx:59`); the
list editors do not, so Back on a phone leaves the list with the form still half filled, and a
reload returns the bare list. Reproduce: Transactions › Record transaction, type an amount,
press the phone's Back. Fix: each editor is a Flow with its own address and the shared
leave-with-changes question.

**F10. There is no list of what the team owes.** (A) Supplier bills exist only under one
supplier (`CashWorkspace.tsx:167` opens `PayableWorkspace` by supplier id) and no bills route is
declared (`admin/src/router.tsx:284`). "What must I pay this week?" needs every supplier opened
in turn. Fix: Suppliers gains a Bills tab listing unpaid bills by due date, the same component
filtered.

**F11. Receipts cannot be listed by state.** (A) The receipts list filters by search text only
(`CashWorkspace.tsx:110`); status is a column, not a filter. The bookkeeper's daily question,
"which receipts still need recording?", has no answer above the first page. Fix: a status strip
(Awaiting entry, Recorded, Voided) in the address, with Awaiting entry first when any exist.

**F12. Any mistyped or retired Finance address reads as a broken client link.** (A) An unknown
path under `/finance/live/` matches the catch-all (`finance-surfaces.ts:59`) and falls through
`FinancePage.tsx:66` to a page titled "Client Finance", with Back to the client picker and
"This client link is invalid or belongs to another selected team." Reproduce: open
`/finance/live/payroll`. Fix: a Finance not-found state with Back to Finance.

**F13. Two different things in one menu are called receipts.** (A) "Receipts" is expense
documents (`menu.receipts`); "Recorded receipts and refunds" is money received from customers
(`financeNativeSummary.settlements`). Fix: call the second "Payments received" everywhere,
including the invoice page that links to it.

### P2

**F14. The demo is a permanent menu destination and swaps the menu when entered.** (A)
`FinanceSidebarContent.tsx:51`, `FinanceNativeHome.tsx:56`, `FinancePage.tsx:90`. A member who
is refused live Finance is offered only the demo, with fictional balances one press away. Fix:
the demo leaves the menu; it opens from the first-time explanation as "See an example", keeps
the live menu dimmed, and its bar uses the shared Notice.

**F15. The home has no first-time state.** (A) With no cash grant the top list is empty and the
page starts with "Set up the issuer and numbering to issue this team's first invoice."
(`state.noLedger`) beside a cash overview with nothing in it (`FinanceNativeHome.tsx:35`).
Nothing says what to do first. Fix: three numbered `SetupStep`s for a team that has recorded
nothing; the returning home answers "what needs me today".

**F16. Raw identifiers reach the screen in three places.** (A) The schedule filter prints
"Scheduled entries: " and a UUID (`CashWorkspace.tsx:120`); the bank filter prints the account
UUID until the read returns (`BankWorkspace.tsx:71`); classification history labels the editor
"User ID" and prints the id (`facades/finance-cash/classification-model.ts:69`). Fix: the
schedule's and account's names; the person's name through the shared identity reader, as
receipt history already does (`facades/finance-cash/receipts.ts:136`).

**F17. The settings page is titled Finance.** (A) `FinanceSettingsPage.tsx:52` uses the section
title with a cog; it has no Back, lives in Admin, and is reached from a row labelled "Finance
settings". A person who follows that row changes section without being told. Fix: title
"Finance settings", doorways worded "Set up in Admin › Finance settings" per setup flows, and
Back to where they came from.

**F18. One idea has three status words and none is explained on the page.** (A) A receipt is
"Awaiting entry" then "Recorded" (`cash.unposted`, `cash.posted`); a ledger source is "Ready
for review" then "Posted" (`ledger.unposted`, `ledger.posted`); a bank line is "Unmatched" then
"Matched". Fix: one glossary in the help rail of each list, and "Recorded" for the cash book,
"In the books" for the ledger.

**F19. Results are announced where they cannot be seen.** (A) "Saved to the team cash book." is
a paragraph after the table (`CashWorkspace.tsx:153`); errors and loading are bare paragraphs
(`CashWorkspace.tsx:136`). On a full page of rows the confirmation is below the fold. Fix: the
shared Notice at the top of the body, or a move to the saved record, which the receipt,
account, transaction and supplier paths already do (`CashWorkspace.tsx:75`).

**F20. Paging is done three ways.** (A) `PaginationFooter` in the page footer on lists;
`PageFooter` inside a body section on Reports (`CashReportsWorkspace.tsx:116`); two plain
buttons, "First page" and "Next page", on the ledger (`GeneralLedgerWorkspace.tsx:151`). Fix:
the one footer at the visible bottom.

**F21. A client's Finance section repeats the client's contact details.** (A)
`live/ClientFinanceContext.tsx:73` prints the contact fields whether or not it is drawn inside
the client's own page, where they are already on screen. Fix: omit them when `inClients`.

**F22. Content-swapping strips are announced as radio groups.** (A) `BankWorkspace.tsx:65`,
`CashReportsWorkspace.tsx:198` and `GeneralLedgerWorkspace.tsx:267` pass `role="radiogroup"`
to strips that replace the page content, while settings uses `tablist` with a labelled panel
(`FinanceSettingsPage.tsx:54`). A screen-reader user is told to choose an option, not that the
content below changed. Fix: `tablist` and a panel for every view strip. Needs rendering to
confirm focus order.

**F23. Date filters re-read the list on every keystroke.** (A) `CashWorkspace.tsx:111` writes
each change to the address at once. Typing a year by keyboard fires a read per digit and can
show an error for a half-typed date. Fix: apply on blur or with the period form Reports uses.

**F24. Finance guidance is filed under Clients.** Integration review corrected the original
finding: `web/src/i18n/locales/en-gb/docsClients.json` already documents live Finance, and
`/docs/clients` serves the Finance sections. Preserve the existing anchors and translations.
Give Finance its own documentation doorway backed by those sections, and update the affected
workflows where they are documented.

### P3

**F25. A support tool sits in the everyday header.** (A) "Look up a Finance operation" asks for
an "Operation key" from the Transactions header (`CashWorkspace.tsx:94`). It is correctly gated
by `finance_cash_recovery`. Move it to Month end › Needs attention, where an uncertain
operation is listed with its key already filled.

**F26. Unreachable branch.** (A) `CashWorkspace.tsx:147` draws schedule actions under the table,
but schedules are routed to `CashSchedules` (`FinancePage.tsx:47`). Delete the branch with the
next edit of that file.

## What works and should be kept

- Every workspace is keyed on the viewer, session and team, so a team switch or sign-out
  retires what was on screen (`FinancePage.tsx:42`, `:51`).
- Every action re-checks `canUse()` at the press, and stale editors are refused with a way back
  (`CashReceiptDetail.tsx:66`, `:108`).
- Corrections never erase: reverse a transaction, void a receipt, credit an invoice, reopen a
  statement. Payroll follows the same rule.
- A duplicate receipt is refused with a link to the one kept (`CashForm.tsx:159`).
- Missing data is never shown as zero ("No partial total is shown", "Missing evidence is not
  treated as zero").
- Private regions are marked `data-nessie-private`, which keeps amounts out of the page
  assistant's view.
- Settings tabs, the receipt history pager and the document lists keep their state in the
  address.

## Acceptance journeys for the existing screens

Each journey is written as a first-time person would do it. "Today" is the result the source
predicts; run it to confirm. All of them run at 1280 and 390 px, by keyboard alone, and in one
non-English language with long words (German).

| # | Person and task | Steps | Passes when | Today |
| --- | --- | --- | --- | --- |
| J01 | A new member wonders what Finance is | Press Finance | The page says what Finance does, who to ask for access, and shows My pay and expenses | Fails (F01) |
| J02 | A team admin gives a bookkeeper access | Finance › denied page › the link it names; choose the person; choose Bookkeeper; Save | The bookkeeper opens Accounts without a super user being involved | Fails (F02) |
| J03 | A bookkeeper records a taxi receipt from a phone | Finance › Receipts › Add receipt › take a photo; confirm the amount read; Save | One step with the camera, at most two corrected fields, receipt listed as Awaiting entry | Fails for a photo over 5 MiB; seven typed fields (F03) |
| J04 | An employee hands in the same receipt | Finance › My pay and expenses › Add receipt; photo; Send | The employee sees "Sent to bookkeeping"; the bookkeeper sees it in the review queue | No path (F04) |
| J05 | The bookkeeper clears the queue | Receipts › Awaiting entry; open the first; Record expense; next | Each receipt takes one page; the list shrinks; Back returns to the same filter | Filter missing (F11) |
| J06 | The owner sends a first invoice | Finance › Invoices › New invoice; choose a client; one line; Issue; Send | Reaches a numbered invoice in one continuous flow; refuses with a named setup doorway if the issuer is not set up | No start on Invoices (F05) |
| J07 | The bookkeeper reconciles October | Bank reconciliation › Statements › Import; match the lines; close | The view strip is visible without opening Filters; the statement closes when balances agree | Strip hidden (F06) |
| J08 | The bookkeeper hands October to the accountant on 3 November | Finance › Month end; October is offered; resolve the two open items; Close; Download for accountant | One page; the pack contains the data file and the originals; a second download gives the same bytes | Scattered over three pages; no originals (F08) |
| J09 | Somebody follows an old bookmark | Open `/finance/live/unknown` | "This Finance page does not exist" with Back to Finance | Reads as a client error (F12) |
| J10 | Access is withdrawn while a form is open | Start Record transaction; an admin removes the grant; press Save | The save is refused in words that name who to ask; the typed values stay on screen | Refused; no next step (F02) |
| J11 | Somebody switches team with a receipt open | Open a receipt; switch team in the shell | The receipt disappears before anything of the other team is read; no old label remains | Expected to pass (keyed on identity) |
| J12 | The owner asks what is due this week | Finance › Suppliers › Bills | Unpaid bills by due date, with a total per currency | No list (F10) |
| J13 | A keyboard and screen-reader user matches a bank line | Tab to the strip, choose Unmatched lines, open a line, choose a match, confirm | Every control is reachable and named; the change of view is announced; focus returns to the list | Needs rendering (F22) |
| J14 | The connection drops during Add receipt | Submit with the network off, then on | One receipt, not two; the form says whether it was saved | Expected to pass (duplicate refusal); confirm |
