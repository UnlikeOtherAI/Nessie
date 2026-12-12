# Team payroll records

Payroll staff use Finance › Payroll to keep pay numbers, dated pay terms and pay runs. Choose the employer when adding a person, importing a staff list or starting a run. A pay number identifies an employment within that employer. Employers in the same team can use the same pay number. A person can have an employment record without a Nessie account. When staff link a UOA subject, the server checks the active roster for that exact team. Payroll keeps the subject reference. UOA remains responsible for identity, sign-in and membership.

## Access

The staff API uses the Finance pilot and current human membership checks. The policy writer grants each operation in the selected team. Platform status, organisation roles and cash permissions alone grant no access to pay. People and run permissions are independent.

| Operation | Required payroll grants |
| --- | --- |
| Read employment records and pay terms | People view |
| Add a person or dated terms | People view and people create or edit, respectively |
| Read a finished run or its payslips | Run view |
| Read drafts | Run view and one of run create, edit or approve |
| Start a run or correction | Run view and create |
| Review affected runs from a contract | People view and run view |
| Prepare a correction from a contract | People view, run view and run create |
| Enter or calculate figures | People view, run view and run edit |
| Approve the current version | Run view and approve, by a person who did not prepare it |
| Finish an approved run | Run view and edit |
| Download a staff payslip | Run view and export |
| Record or undo a finished run’s external payment batch | Run view and edit, with unrestricted department access |

An approver limited to departments sees the entries in those departments and a count of other entries. Each department signs the current version independently. An unrestricted approver signs for people without a department. A change to run amounts creates a new version and requires fresh signatures. Individual policy grants cannot lift a person’s existing department limit. Assigning the full Payroll manager role also permits the manager’s preparation work, including staff imports and edits. The approval itself remains limited to the selected departments. A separately assigned Accountant role can read finished runs outside those departments. An unfinished run remains scoped unless the person has the full manager role.

The staff route sends a linked employee to the separately authenticated self-service flow for their own payslip. The self-service storage projection requires the confirmed UOA subject and selected organisation and team from its caller. It filters every query by those three values and only returns finished runs. Paired credentials and agents cannot use the staff reader or writer.

## Commands and amounts

The shared wire contract is `@nessie/schemas/finance-payroll-records`. The access endpoint reports scope, read permissions and allowed commands. The home endpoint returns only the lists the caller can read. Period details include a version for editing and a current approval decision. The server checks permissions and version again on each command.

Start a pay run suggests the next weekly or calendar-month period for the employer. Its effective pay schedule supplies the regular pay date and moves the suggested bank transfer when a weekend rule applies. Staff can change the proposed dates and check public holidays. The run pins the approval setting, variance threshold and regular-item list in force on its payment date. In manual entry, choosing a regular item fills its label and kind and leaves its amount for the preparer.

**What changed** compares a person's pay received with their entry in the previous finished ordinary run for the same employer and currency. It shows the old amount, current amount and exact difference if the percentage change exceeds the threshold or a pay item appears or disappears. For a department-limited approver, both entries must belong to a department they can review. **Totals** groups the visible entries by the department on the pinned contract, including people with no department.

A write sends a UUID retry key. The receipt, preparer's identifier, command and effect commit together under the team payroll lock and Finance policy fences. A retry with the same actor, key and intent returns the first result. A different command or actor with that key conflicts. Competing edits against one version can advance it only once.

An ordinary draft expects employees of its employer whose effective term at period end uses the run currency except those already issued pay in a finished ordinary run for the same dates and currency. The People tab flags pay entered in other overlapping runs. A preparer enters pay or chooses **Leave out of this run**, records **Not owed pay for this period** or **Will be paid later**, and adds a note. Leaving someone out removes their entered draft amounts after confirmation. Recorded time must be resolved first. **Put back in this run** restores the person without recreating amounts. History records the decision, contract and version. Edits to participation and relevant contract terms advance the draft version, invalidate earlier signatures and count as preparation. A department can sign once its own outstanding count reaches zero. A correction adjusts previously issued payslips.

After a run finishes, **Will be paid later** stays under Needs attention until a follow-up for the same employer, currency and work dates finishes with the person’s pay or a reviewed decision that existing payslips cover it in full. Open their row and choose **Start a pay run for this period**. The work dates and employer are fixed. Staff confirm the actual payday and any UK tax date. If a follow-up run is already open, the row opens it. A run can finish with every person explicitly left out. No payslip is issued for them.

A finished deferral reserves that worker’s dates against new overlapping ordinary entries. Other workers can receive pay in those runs. If an overlapping run already has an entry, staff can finish it or remove draft amounts. In the exact-period follow-up, open the worker and review the issued overlapping payslips and their issued corrections. **Enter remaining pay** records only the balance with a source reference. **Confirm payslips cover all pay** requires a note and issues no additional payslip. Each decision records the original deferral and the reviewed payslip IDs. Approval rechecks the evidence. An ordinary exclusion without that evidence leaves the original deferral open.

Staff-entered lines require a source reference. Only the trusted calculation service can write a calculated entry and pin its rules version and evidence digest. Amounts are decimal strings in one currency for the whole run. Gross pay is the sum of earnings, net pay subtracts deductions, and employer liabilities are summed separately. A withholding refund has a negative deduction. The record service supplies no statutory rates, files no returns and initiates no payment.

Employment records and runs created before employer setup keep their original scope. Staff can complete an existing run or correct one that was finished. New runs and new people require an employer. Sealed legacy payslips keep their original content and digest.

Entry creation selects the contract in effect throughout the period. A change during a pay period requires staff to review the dates. Approval checks the terms again. Overlapping ordinary entries for one employee require the reviewed deferred-pay balance described above. Approval freezes all amounts, and finishing seals each payslip with its own SHA-256 digest. Read and download verify that digest and the totals. Staff downloads record the actor, payslip and version. Corrections create a linked run of signed changes. The first payslip remains readable as issued.

## External payment record

Open a finished run and select **Payments**. After settling employee pay outside Nessie, choose **Mark as paid**. The payment date defaults to today in the selected team’s Finance reporting time zone (UTC until configured). The server uses the same calendar to reject future dates. Untick anyone whose transfer failed, then confirm the date, the source account label and an optional reference. A run with negative corrections can also record money taken back. Zero amounts require no action. The submitted amount for each selected person is their complete net amount from the sealed payslip.

The immutable payroll audit log records each batch and undo reason under the payroll lock. Its recording and undo events carry actor references, timestamps, the sealed run version and a separate payment revision. A retry for the same actor, key and intent returns the first result. Different actions against the same payment revision conflict. Undo reopens just the entries in the selected batch, and leaves the original payment record in History. Recorded dates do not change the approved figures or rewrite the payslips.

An unrestricted manager may record or undo payment. Other readers see only their permitted pay rows. A department-limited reader sees settlement dates for their visible rows. Account labels, references, recording actors and batch history are restricted to readers who can see the whole run. The feature records external settlement of employee pay without adding a cash-book entry.

## Focused check

Run `pnpm exec turbo run test:finance-payroll-records --filter=@nessie/api` with `DATABASE_URL` set to a migrated, isolated PostgreSQL database. The check exercises the HTTP commands, selected-team and cross-organisation isolation, competing writes, independent approvals, readable payslip downloads, immutable originals, calculated-source admission, exact amounts and external payment recording.

## Payroll role assignment

In **Admin › Finance › Access**, the sole active team administrator can choose **Yourself**, tick **Payroll manager**, **Payroll approver** and **Payroll setup** as needed, then select **Save role**. The same form removes those roles. Other team members do not affect eligibility unless they are also an owner or administrator. In a one-person team, open **Finance settings › Payroll › Approval** and turn off **A second person must approve** before creating a run you will approve yourself. A run already created under independent approval still needs another approver.

The Access client requests the self row with the `X-Nessie-Payroll-Self-Assignment: 1` header on GET. Earlier clients keep their existing roster of other team members. Every PUT independently checks the target and current authority.

The signed HTTP regression in `api/test/finance-payroll-self-access.test.ts` covers role selection, restrictions, revocation and a one-person run through preparation, approval and finishing.

Admin › Finance › Access uses the selected team’s live membership and either platform policy administration or explicit payroll delegation. The role assignment and its approval departments commit together through the payroll book lock. Each update carries the previous assignment. Changing a person's role preserves separately authored policy rules. The team roster comes from UOA on bound teams. The roles response contains delegatable roles, member references, display names, assigned roles and department choices.

The database regression in `api/test/finance-payroll-roles.test.ts` checks team boundaries, stale assignments, department limits, recovery of earlier single-role assignments, current UOA team authority, HTTP reads and writes, role removal and loss of administrator authority.

People on payroll → Import → Past imports lists the selected team’s payroll imports, newest first. Opening one shows the original source and row count. Undo checks the receipt under the payroll book lock. A pay run, time record, or later payroll detail that depends on an imported row blocks its removal. Undone imports retain their source and status. Department-limited approvers cannot read this history.


### Payroll people and team member access

In Finance → Payroll → People, open a pay number and use **Change team member**
on the Contract tab. Select an active member of the selected team, or unlink
the current member, then save. Staff with People edit permission can update
records created manually or by import. Staff can search by the declared payslip name or pay number. The member chooser
shows current UOA names. A new hire requires a separate **Name on payslips**
entered by payroll staff. Existing records can continue without a declared
name. The editor requires a reason to correct a name, remove a binding or
replace a linked member. The audit records the expected and new values and
the reason. Future payslips capture the declared name at finalization,
including for an unlinked employee.

Link changes compare the subject last shown to the editor under the payroll
book lock. Finalization captures the linked recipient separately from the
immutable payslip. Employee reads require both that recipient and the current
binding. An unlinked slip stays private to payroll staff. A correction cannot
send an original recipient's history to a replacement. Existing sealed slips
inherit the binding that was immutable before this migration. Deploy the
recipient-aware employee readers before accepting changes to existing links.

### Run guidance and Needs attention

On **Finance → Payroll → Needs attention**, a run opens from its pay period. A person who can approve sees **Waiting for your approval** for the departments they can still approve. An unrestricted finisher sees **Approved, ready to finish**. The list contains the period and next action without pay amounts or individual pay entries.

Opening a run explains who prepares, approves or finishes it. Someone who prepared a run requiring independent approval must ask a colleague with payroll approval access to review it. A team administrator can invite a colleague and assign approval access. A person who can administer payroll settings can change the second-approver requirement for future runs under **Finance settings → Payroll**. Each existing run keeps the rule recorded when it was created.

In People on payroll → Import, review an unmatched row and choose Create this pay number to optionally select an active team member. Changing the row to Skip or an existing employee clears that choice. For each new person, map the Name on payslips column or enter that name during review. It comes from the payroll source or the operator and is independent of the selected team member. The checked import binds the selected subject when it creates the payroll person. Rechecking and applying both consult the active UOA team roster. No profile fields are copied into payroll. Review flags a member already linked under this employer and flags both rows if the same member is chosen twice. A later change to the member link or payslip name also blocks undo of the original person import.

Finalized run and monthly ZIP downloads share the scoped [accountant working papers](finance-accountant-package.md#finalized-payroll) export.

### Personal payroll details and change requests

Open **My pay and expenses → My details** as a linked employee. The tab is available before the first payslip. Confirm identity and check the active payroll terms for each linked employment, including the payslip name when payroll has set one, the effective date and pay frequency, and recorded person-level choices or confirmations about tax and insurance. The projection excludes future terms, identifiers, addresses, bank details and underlying tax evidence. The proof is shared with issued payslips and tied to the active session, UOA identity generation and selected team.

Choose **Tell payroll something changed** and select Name on payslips, Tax or insurance, or Something else. Enter what should change and optionally the date it should start. The request stays in the payroll desk, where the employee can withdraw it while pending. Attachments are not accepted. Check that the request appears as **Waiting for payroll**, and that two submissions for the same employment and category leave one pending request. Retry the same request key after losing the response.

With Payroll People view and edit grants, open **Payroll → People → Change requests**, then open the person's page. Use **Review contract** or **Review tax and insurance** to reach the payroll-owned record. After checking it and making the relevant correction, mark it done or decline it with a reason. Check the outcome and date in both histories. Making a decision changes the request only. The staff history records the resolver's stable reference. Repeat the same decision and verify that the recorded outcome and time are preserved.

Repeat with an unlinked subject, wrong team, removed team member, expired identity confirmation and department-limited approver. Only a valid own-employee proof reveals the private projection. Staff require live selected-team authorization and unrestricted Payroll People view and edit grants. Rebinding an employment to a different UOA subject does not show the prior subject's requests to the new subject.

The database regression in `api/test/finance-payroll-roles.test.ts` checks team boundaries, stale assignments, department limits, role removal and loss of administrator authority.

### Dated changes and historical term corrections

Open **Payroll → People**, choose the person, then open **Pay and contract**.
**Change pay or contract** adds a new version from a new effective date.
**Fix a mistake** replaces the selected version and requires a reason. You can
correct its date between the surrounding versions. A correction that affects an
approved run must wait until that run is finished. The contract history shows the replaced and corrected
versions. Read access to pay runs is required to see the affected runs.

A dated change that would affect an approved or finished run is refused. When
the terms change in an open draft, its version advances and its entries need
review before approval. Time evidence in that interval gets new draft revisions
for review. A currency or department transfer with recorded time must be resolved
before changing its terms.

Saving a corrected term preserves the locked terms, entries and payslip digests.
From the affected runs list, choose **Review run**, **Open correction** or
**Prepare correction**. Preparing opens or reuses a draft for that finished run.
When several runs need an adjustment, **Prepare all corrections** opens a draft for each.
Enter any signed payroll difference there and follow the existing approval path.
The prepared draft and its link remain available from the corrected contract.

The signed browser regression runs with `NESSIE_ADMIN_PORT=<fixture-port> node admin/e2e/finance-journey/payroll-roles.mjs` against the local Finance journey. It selects Yourself for the sole administrator’s payroll duties, then the synthetic employee for manager and setup. Each assignment is checked after reload and removed through the form.
