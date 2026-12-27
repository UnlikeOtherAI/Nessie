# Finance in the mobile apps

Use a work team with test payroll and receipts. Do not send real expenses or
capture real pay, email codes or tax data in a screenshot.

## Compact phone controls

- On the Finance overview, check the business name, country and currency before opening Business entities.
  Switch business. Reopen the section to reach invoice settings and business management.
- Search the cash book, bills, schedules, bank reconciliation and ledger history. Return from a record.
  Check the applied values with Filters closed. Clearing a search keeps the business. For receipts, clear
  the automatic Awaiting entry filter and verify that recorded receipts appear too.
- On invoices, drafts, preparations and settlements, check the chosen client with Filters closed.
  Open Filters to change client or page size. A missing or inaccessible client must still be reported.
- On Compliance, verify that overdue and upcoming counts remain visible with the calendar closed.
  Pick a business and year in Filters · Calendar. Switch to exports and filter by country.
- On People on payroll, search by pay number, close the search and reopen it to clear it.
  Open More page actions to add or import a person. Check the list with read-only payroll access too.

## Entry and access

Run the [PostgreSQL Finance journey](finance-postgres-journey.md) on a
dedicated loopback database. The fixture creates two sample accounts with
current test terms records. Keep the same ports and run
`node --import tsx admin/e2e/finance-journey/native-handoff.mjs`.
Headless Chromium opens the hosted menu and stands in for each installed
shell. The signed-in operator and employee visit every advertised Finance
section between them. The test checks the route delivered to each shell,
including tab changes, and rotates a large iPhone back to portrait on
the employer settings page.
To save the hosted phone screenshots outside the checkout, set
`FINANCE_LIST_SHOTS_DIR` to a temporary directory.

For the installed app, start the fixture server with `ADMIN_NATIVE_FIXTURE=1` and
sign in ([Journeys on the installed app](../../mobile/test/tablet-native/README.md)).
Open Finance from Admin. With the sample
terms open, check three switches. Accept must remain disabled. Check the fourth
and submit the sample form. Open Categories and tags from Bank connections,
then go back to Admin. The `finance` record at `/__tablet-state` should report
zero premature requests and at least one read each for banks and labels.
Restart the server between devices to reset the test account. The local fixture
has no real accounts and cannot connect a provider.

- Open Finance from the tab bar and from Clients on a fixed-tab shell. On iPad
  check the menu column and the detail stack. Back should restore the prior
  address and filters. Turn a large iPhone sideways on an open invoice. Its
  full-width detail must stay in the stack without a Clients column. On a
  narrow Android tablet, check the Finance menu remains reachable when the
  column collapses. Check deep links with the app both running and closed.
- Check an older shell with no `nativeFinance`, a shell supporting a subset and
  a current one. Unsupported paths and queries keep their hosted presenter.
  Exercise malformed record IDs, duplicate parameters and an explicit web route.
- Check a family team, a missing Finance entitlement, revoked access, and an
  organisation admin who switches between two work teams. No previous page,
  draft or file selection should follow the switch.
- With terms outstanding, scroll through all clauses, check each acknowledgement
  and accept. Try declining, retrying after failure and changing the terms
  version mid-read. Background the app and return. Pause the network during a
  renewal and confirm the old page disappears within 30 seconds of its read.

## Client records and invoice drafts

- Use a client with a hidden phone number, two businesses with the same
  name and a client whose ID contains a slash. Search both record types,
  page forward and back, clear the filter and follow an exact record into
  Clients. Change the CRM binding between pages and try an old link.
- Check the draft list with create, edit and revoke granted separately.
  Choose a client and check a second business entity with no drafts.
  An incomplete client filter must never turn into the team list.
- Start an invoice from the overview. Check the issuer’s defaults and select
  a client. Try both an existing and a new record. Explicitly copy a name
  and contact field. Changing a party must remove values from the old party.
  Verify the other party and the service address are unaffected.
- Set a zero quantity, an excessive discount and a second inclusive rate.
  Confirm no partial line is submitted. Fix each error and compare the
  accepted calculation with the saved revision. Review an attachment from a
  ticket, revoke access before linking it and check the server refuses it.
- Drop a save response after the server commits. Check the receipt before
  retrying and verify only one revision was created. Edit elsewhere and
  confirm the mobile copy never replaces the newer version. Continue from
  the saved revision, check earlier local edits, then test delete and cancel.

## Payments received, credits and allocations

- Start from Finance and from a client. Confirm that filtering uses the
  original debtor even when another client paid or the reviewed association
  changed. Page through payments, refresh a pinned page and clear the filter.
- Record a payment with and without a linked payer. Close the form, return
  to the same ledger and check that the entries survive. Change a party
  after review and check that confirmation requires a new review.
- Use a payment and an issued credit for different parts of an invoice.
  Check that a different debtor, issuer or currency prevents selection.
  Leave the disputed amount blank, then try an explicit zero. Reject amounts
  above either available balance and a disputed part above the allocation.
- Reverse an allocation in full. Keep the original visible and prevent a
  second reversal. Enter the refund reference, amount and date in different
  orders. Check each value survives edits to the other fields. Go back from
  review to edit, then cancel. Record a refund and verify that it changes
  available money without reducing the invoice balance. Compare earlier
  effective and known times in UTC. An incomplete read must show an error.
- Interrupt each confirmation. Try another action on the same ledger.
  Check the saved outcome before proceeding. Require a matching operation,
  command and result ID. A missing receipt only enables an explicit retry.
- Check receipt and application proposals for the named approver. Compare
  amounts and destinations, then approve or decline. Try expired, stale
  and wrong-team links and remove recording permission during review.

## Page help

- Use Help in the navigation bar on a list, a record, a form and a settings
  tab. Check the terms against the controls in each language. Close Help
  and confirm that unsaved input is unchanged. The guide link must contain
  only the public documentation address, without team or record data.

## Finance home

- On a phone, open Finance from Clients or its tab and select Overview.
  Return to the menu and open My pay and expenses. Deny cash, payroll
  and sales separately. Verify the matching groups disappear while the
  remaining links work. With only draft access, Invoices should open drafts.
  A payroll exporter without cash access should still see Month end.
  On a tablet, keep the
  section menu beside the overview. Switch between two entities and check
  the issuer and compliance links. An archived or missing entity in a link
  must never open another entity's balances.
- Try a new team, a team with only employee access and one with separate
  cash and invoicing rights. Check the setup actions, the link to My pay and
  expenses, unposted receipts, unmatched bank lines and each currency balance.
  Compare the invoice totals and due dates with the web view. Deny one source
  and verify that the other sources remain available.

## Reports

- Open a cash report, filter the source entries by flow and source currency,
  and check the original balances against the converted totals. Open a
  source entry and go back. Verify missing rates and amounts outside the
  conversion range are identified separately.
- Freeze the period with a source filter active. Only the dates and optional
  reporting currency belong in the command. Download both CSV and JSON.
  Check that a reader without export rights sees neither action.
- In reporting preferences, preview a known pair and a date without a rate.
  Correct a saved rate and verify that both revisions remain visible. A stale
  revision must never update the newer value. Check that February 29 cannot
  be selected as the annual start and that read-only access hides save actions.
- Run a trial balance, profit and loss, balance sheet and prior earnings.
  Open a posting from each and check its account, mode and book sequence.
  Change dates and check the old sequence and account are cleared. Verify
  missing books, mismatched team responses and empty accounts separately.

## Business settings

- Open `/employers`. Check that Maple uses day 28 until the future version
  takes effect. Change to weekly and check that day 8 cannot be saved.
  Create an employer. Add a department and remove Design. Both people must
  move to a different department. In `/preferences`, toggle the second
  approval, add a deduction, edit its effective date, and check that saving
  a difference above 100% is blocked. Check both tabs with read-only access.
- In the offline `/access` probe, change Robin from cash book reader to
  bookkeeper, then clear the role. In payroll, keep manager and add approver.
  Select Operations and save. Check that only Operations is selected after
  reloading. Select all departments and verify the distinction from an empty
  selection. For Yourself, only setup should be editable. On both platforms
  check the help text with payroll access denied and retry a stale change.
- Open `/businesses` or Manage entities from Finance. Check all active
  businesses and the default badge. Open invoice settings and the
  compliance calendar from a non-default business and check its ID.
- Add a business. Switch country between GB and CZ. Check the currency
  follows the country until edited. Enter a VAT number and check the
  registered switch. Check a blank name, invalid currency and duplicate
  name keep the form available. Check selecting a new default, then
  archive only a disposable sample and verify it leaves the list.

## Compliance and registers

- Open `/compliance` on the Android probe. With all businesses visible,
  calendar generation is disabled. Select Maple Studio or open `/calendar`
  and generate 2026 twice. There should be a single annual report.
- Add a custom deadline. Try 366 reminder days and more than 12 entries.
  Save 30, 7, 0, 7 and check the three unique values. Adjust the date,
  check the statutory date and reason stay visible and mark it submitted.
- In an intercepted session, return 502 from deadline creation and 409
  from a date adjustment. The form keeps the entered values and shows a
  request to check the list or a duplicate warning respectively. Cancel
  and reopen. Neither the new form nor the page should have an error.
- On `/registers`, run the sample automatic check twice. Check the
  changed and unchanged results. Enter a manual observation, compare
  the previous and new values, then acknowledge the change. Switch
  businesses and check the filtered counts. All checks are offline.
- On `/catalogue` expand the sample country and inspect the filing
  format, cadence and register signals. In a test team check all 28
  jurisdictions, the official portal link and a manual-only register.
  Verify denied writes and unavailable adapters leave the form intact.

## General ledger

- Open the chart of accounts and the Ledger setup tab in Finance settings.
  Check book setup, adding an account and following an account to its activity.
  Filter dates, page through activity and follow a reversal in both directions.
- Post a balanced journal in the fixture. Change one credit by a penny and
  verify posting is disabled. Check a receipt from a closed period, the need
  for an adjustment reason, foreign currency conversion, a matched payment
  and the separate payment option.
- Review a proposal as its approver. Verify the account, currency, source,
  posted amounts and any close coverage. Decline one proposal, approve another
  and check its saved record under the returned journal sequence. Simulate
  a lost response and confirm the app re-reads the original decision.
- Check a pinned report against a newer journal and verify that a pinned
  journal cannot be reversed. With close permission, check the pending count
  before acknowledging it. Change the coverage or journal sequence in another
  session and verify that the earlier acknowledgement cannot close the period.

## Bank statements and connections

- Open reconciliation from a cash account. Check that the account stays
  selected across all three tabs and the import form. Import a UTF-8 CSV
  by file and by paste. Review an invalid header, a duplicate, a header
  with no lines and a file larger than 512 KB before saving a valid file.
- Match a £23.40 withdrawal with a £20 ticket and £3.40 seat. Remove the
  seat and check that the match is disabled. Save the pair and inspect
  the before and after entries in history. Remove the match and check
  that both cash entries are still present.
- Close a balanced statement. Verify the locked line, then reopen with
  a reason, correct the balance and compare the original CSV with history.
  Check that a stale proposal cannot change a newer match or statement.
- In bank settings, check a pending connection owned by someone else.
  Only the owner can continue the consent flow. Return to your own pending
  connection, check the refreshed balances and cancel a disconnect.
  Use the provider sandbox for the external consent round trip.

## Suppliers and unpaid bills

- Open an unpaid bill from the supplier list, from a cash entry and from
  the source receipt. Check the issue and due dates, balance by currency
  and activity. Filter by due date and verify paging after a payment.
- Record a supplier credit and reverse it with a reason. Try a payment dated
  before the bill and one a penny above the balance. Neither can be saved.
- Link the existing Trading debit for £23.40 to Rail 204 for £25.00. The
  outstanding amount becomes £1.60. Detach it, then check the full £25.00 is
  due and that Trading still contains exactly one debit.
- Review a proposal with read access, with write access and after another
  operator has changed the bill. Check the before and after balances, cash
  effect, source documents, approver and revision before approving.
- Create a bill with an optional receipt. Verify that voiding requires a
  reason and is only available while the server permits it.

## Transaction templates and scheduled entries

- Save an expense template, open it and change the amount on a single
  transaction. Reopen the template to confirm the defaults did not change.
  Archive it and check that the transaction is still available.
- Schedule a monthly transfer on the 31st. Compare both short-month rules
  and verify that changing the end date or count truncates the preview.
  Check the received currency, fees and time zone.
- Open a due occurrence, change its description and post once. Check the
  journal of occurrences, skip a date and pause. Resume with and without
  skipping earlier dates. Reopen an old proposal after a revision change.
  Terminal schedules must expose no changes.

## Cash book receipts

- On web, iOS and Android, enter a standard VAT line priced at £10.05
  including 20% VAT. Reopen it. The printed price must still be £10.05
  and the VAT must be £1.68. Changing the treatment to exempt removes
  the price choice and the rate.

- Open a saved receipt and its original, edit the supplier and number, and
  check the previous facts in history. Try a duplicate upload and open the
  existing receipt only if it belongs to the same team.
- Add a line with inclusive VAT, correct it and remove it. Check that a
  difference from the original amount blocks posting and matching. Check
  the history after linking and unlinking an existing expense with a reason.
- With a sample image, request a category suggestion, compare any differences
  in date or amount and choose a category. Verify there is no automatic model
  request without consent. Test XML, missing categories and read-only access.
- Verify the separate posting and voiding permissions, stale approvals and
  the correction date on posted receipts. Reconciled entries and supplier
  bills must keep their restrictions.

## Month end

- Check the previous month using the team's business date, including a January
  rollover. Try a leap February and a month outside the national model year.
  A missing or denied ledger must never display zero pending entries.
- Compare the three counts and follow the links. Check the accounting package
  and separate payroll archive with cash-only and payroll-only access. Confirm
  that payroll is excluded by default and that identity checks precede saving.
- Search for an archived ticket. Pick a stored attachment, link it to the
  selected month and check the filename. Removed and pending files must stay
  out of the picker. Change teams during search and after opening the picker.

## Cash book

- Open accounts, transactions, suppliers and receipts. Search for a name with
  a space and an ampersand. Page through results, try date ranges, categories,
  tags, receipt states and a scheduled entry filter. Clear each filter.
- Open one account. Verify its opening and closing balances, then rename,
  archive and restore it. Try a stale rename, a read-only account and a new
  account with a signed opening balance. Check which actions are available.
- Open a transaction from the list. Check transfer legs, fees, linked records,
  the reversal reason and matching an unposted receipt to an existing expense.
  Compare a pending account or transfer approval with the saved effect.
- Create, rename, archive and restore categories and tags. Split a negative
  amount between two categories. Check a wrong total and the wrong sign.
  Assign a tag, save, edit again and check earlier names in the history.
- Enter an expense with a supplier and receipt. Start a transfer to another
  currency. The same account cannot be both ends of a transfer. A second
  currency requires a received amount in that currency. Check precision,
  negative amounts and the optional fee.
- Disconnect after a write. Use the operation key to check the recorded
  result without sending the command again. Switch teams before a response
  and check that no previous team's record, amount or operation key appears.

## My pay and expenses

- From `/finance/live/me`, add a receipt using the camera and repeat with
  a file. Cancel the picker, deny camera access and test a file over 10 MiB.
  In the hosted phone view, test both the cash book and employee form.
  Return a photo while access is being checked and again just after it
  finishes. Check that the preview appears once on the same draft. If access
  is refused, the photo must never appear on the next receipt.
  Check a saved draft after a restart. Explicitly opt in to reading the receipt,
  correct the result, pick who paid and submit. Drop the response and check
  the outcome without sending the same receipt twice.
- In Receipts → Receipts to check, open the same submission. Return it with
  a reason, correct and resend as the employee. Check previous submissions
  and the original file from both accounts. Accept it once, then open the
  resulting cash book receipt. Try reviewing a stale revision.
- Open Payslips from the employee page and from an issued payslip link.
  Check the email challenge, resend, second factor when required and an
  incorrect code. Compare period, employer, job, earnings, deductions,
  liabilities and net pay with the web document. Save a copy. Leave the view
  open until verification expires and check that confirmation replaces it.
- Under My details, check each employment and its tax and insurance facts.
  Send a change with an effective date. Its category should be unavailable
  for a second request until the first is withdrawn or reviewed. Check a
  declined request and its reason.

## Time and absences

- Open Time and absences from My pay and expenses. Select an open period,
  change a day's normal and extra hours and confirm the period. Check the
  24-hour limit across all hour types and a date outside the current terms.
- From Finance → Time and absences, select a department and a pay number.
  Compare totals with that person's days. As a manager, set missing rates,
  record paid and unpaid leave, approve hours and check the import link.
  Open the same period as a read-only viewer, then as a manager after locking
  the period. Both should have no edit or approve controls.
- Change the pay period elsewhere and submit the old version. Refresh before
  making any more edits. Disconnect after sending an edit and check the
  resulting day before retrying.

## Focused checks

Run the screen-bar tests, the mobile shell tests and the Admin native route
tests. Run `node interface/finance-strings.mjs --check` for all seven app
locales. On macOS, `node mobile/test/finance-native/run.mjs` exercises the Swift
route parser and type-checks the Finance views and NessieUI against the simulator
SDK with a small host stub. Also build the real apps before release.

For an offline iPhone or iPad walkthrough, run that Swift check with
`--simulator` on an Apple silicon Mac. Install the app inside the resulting
`FinancePreview.zip` on an available simulator. Launch
`works.nessie.financepreview` with `-previewPath /finance` for the menu on a
phone or the overview on a tablet. Also check `/finance/live`,
`/finance/live/me`, `/finance/live/me?tab=payslips` and
`/finance/live/payroll`. Set `-previewMode` to `books`, `employee`, `payroll`,
`terms` or `denied`. The preview uses the app’s screens and simulated reads.
It refuses unlisted requests and all writes.

The Android pages test application includes offline data at
`nessie-pages-probe://finance` and `nessie-pages-probe://finance/review`.
Use `/menu` for native navigation. Check `/menu-employee`, `/menu-payroll`,
`/menu-drafts` and `/menu-denied` for the corresponding access levels.
With `/menu-missing` check that selecting Overview never falls back to another
business. Use `/home` for a bookkeeper with two entities and `/missing` for a
removed entity.
The same scheme accepts `/payslips`, `/details`, `/hours` (employee) and
`/time` (staff) under the Finance host. For the cash book use `/accounts`,
`/movements`, `/entry`, `/book`, `/upload`, `/labels`, `/suppliers`, `/lookup` and `/month`. Use `/reports` and
`/statements` for the same November activity and `/rates` for exchange rates.
Use `/bank`, `/line`, `/statement` and `/csv` for bank reconciliation. The
sample CSV response recognises the four-column header and returns the
fixture line. Use `/banks` and `/return` for offline connection states.
Open `/drafts`, `/invoice-drafts`, `/draft` and `/draft-lines` to review a
draft and its saved calculation. Change the terms in `/draft-recovery`
to lose the first save response, or `/draft-conflict` to simulate an edit
from another device. Use a fresh probe session for each scenario.
In a fresh `/draft` review, select INV-, complete the supply, tax and
retention questions and check the saved revision, parties and amounts.
Prepare the document. The probe commits once and drops the reply. Check
the outcome and verify the reserved number can be opened without a
second preparation. A preparation is separate from issuance and delivery.
Open `/preparations` and choose INV-1042, or open `/prepared`. Check
the date, status and fixed PDF. Issuance should be unavailable. Review
a sample message from the studio mailbox. After the fake mail server
accepts it, record transmission. Review the resulting observation,
go back once, then confirm issuance. The fixture rejects an early
issuance, duplicate send or a different PDF. It has no network access.
Use `/issued` and `/invoice` to open INV-1042. The stored customer is Cedar & Co.
Check £23.40 gross, £10 paid, £4 credit and £9.40 outstanding, then check
the original receipt. Open `/credit-history` to see £2 remaining from a
£6 credit and follow the original invoice link. The balance and receipt
requests must retain all three cutoffs. Use `/credits` for the live list.

On `/invoice`, record a dispute against part of the rail fare. Check that
an empty amount or more than £23.40 blocks submission. The first save
commits and drops its response. Retry without changing the fields, then
resolve the single dispute. The original reason and the resolution must
both remain visible and the disputed balance must return to zero.
Open `/payments` or `/payment` for Rail 551. Check £15 received, £10
allocated and £5 available. On `/credits` check £6 issued, £4 allocated
and £2 available. Choose 2 December 2026 at 18:00 UTC for both cutoffs
to see capacity before allocation. Use 4 December 2026 for new entries.
The fixture drops each successful write response. Check the original
outcome, verify one new entry and confirm the updated amounts.
Open `/issuer-first` for Cedar Studio without a ledger. Prefill its business
details, set an open VAT interval, save and recover the original outcome.
Check `/issuer` for Maple Studio and switch between the two businesses.
Use `/series` to try a zero first number and then create CR- starting at 1.
The fixture drops the response for both kinds of write. Check the original
outcome and look for a single entry in the recent requests list.
On `/appearance`, reject an invalid bank account, select a PNG logo and
open the sample. Change the template and invoice language. The offline
PDF prints those choices. Check the complete layout against the API.
On `/draft-review` change the rail fare quantity to 2. Wait for the saved
preview to show £46.80, then review the invoice and check the same total.
Use `/people` to search for Alex and open the November change request.
Review the tax record, change the National Insurance category, cite a
source and save. Check it persists before resolving the request. In
`/contract`, try to backdate a new salary to November 2026. The closed
period should block a new rate. Correct the original record instead,
check its effect on November, and keep the replaced record in history.
Check that changing a linked team member requires a reason.
Use `/runs` and `/run` to open the December draft. In `/worker` preview
the calculation and check £1,940 net, then apply it. Return to the run,
approve, finish, and open the payslip. In a fresh draft exclude the
worker with a note, restore them, and enter a pay item by hand.
For November use `/run-total`, `/staff-slip` and `/paid`. Check the
Operations totals, mark Alex paid, and undo that record with a reason.
For `/import-people`, `/import-pay` and `/import-hours` use a heading and
one data row. Paste two columns for people (number and name), three for
pay (number, gross, net) or hours (number, date, hours). Review a row,
change a cell and check that another preview is required. Import the
checked rows, open the receipt and undo the import. These fixtures test
the native controls with fixed mappings. Exercise parsing, permissions
and simultaneous edits against the authenticated API separately.
Use `/customers` for a business and a person. Search by name, check the empty
result and clear the filter. Open Cedar & Co and confirm the slash and plus
sign in its record ID survive. The email should be visible and the redacted
phone number absent. With `/old-source` check that the changed binding
offers a new selection and the old record’s Finance links remain scoped.
Use `/bills`, `/supplier` and `/bill` for supplier payments.
Use `/templates` and `/schedules` for the rail fare and travel pass. Open `/ledger`, `/history`,
`/sources` and `/close` for the general ledger. This checks Compose interaction
without production credentials. Check the host, authenticated API, system
camera and document providers separately.
