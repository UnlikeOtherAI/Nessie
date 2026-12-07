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
| Enter or calculate figures | People view, run view and run edit |
| Approve the current version | Run view and approve, by a person who did not prepare it |
| Finish an approved run | Run view and edit |
| Download a staff payslip | Run view and export |
| Record or undo a finished run’s external payment batch | Run view and edit, with unrestricted department access |

An approver limited to departments sees the entries in those departments and a count of other entries. Each department signs the current version independently. An unrestricted approver signs for people without a department. A change to run amounts creates a new version and requires fresh signatures. A person with an approval limit cannot use staff imports, edit people or runs, or read tax details even if they hold an overlapping payroll role.

The staff route sends a linked employee to the separately authenticated self-service flow for their own payslip. The self-service storage projection requires the confirmed UOA subject and selected organisation and team from its caller. It filters every query by those three values and only returns finished runs. Paired credentials and agents cannot use the staff reader or writer.

## Commands and amounts

The shared wire contract is `@nessie/schemas/finance-payroll-records`. The access endpoint reports scope, read permissions and allowed commands. The home endpoint returns only the lists the caller can read. Period details include a version for editing and a current approval decision. The server checks permissions and version again on each command.

Start a pay run suggests the next weekly or calendar-month period for the employer. Its effective pay schedule supplies the regular pay date and moves the suggested bank transfer when a weekend rule applies. Staff can change the proposed dates and check public holidays. The run pins the approval setting, variance threshold and regular-item list in force on its payment date. In manual entry, choosing a regular item fills its label and kind and leaves its amount for the preparer.

**What changed** compares a person's pay received with their entry in the previous finished ordinary run for the same employer and currency. It shows the old amount, current amount and exact difference if the percentage change exceeds the threshold or a pay item appears or disappears. For a department-limited approver, both entries must belong to a department they can review. **Totals** groups the visible entries by the department on the pinned contract, including people with no department.

A write sends a UUID retry key. The receipt, preparer's identifier, command and effect commit together under the team payroll lock and Finance policy fences. A retry with the same actor, key and intent returns the first result. A different command or actor with that key conflicts. Competing edits against one version can advance it only once.

Staff-entered lines require a source reference. Only the trusted calculation service can write a calculated entry and pin its rules version and evidence digest. Amounts are decimal strings in one currency for the whole run. Gross pay is the sum of earnings, net pay subtracts deductions, and employer liabilities are summed separately. A withholding refund has a negative deduction. The record service supplies no statutory rates, files no returns and initiates no payment.

Employment records and runs created before employer setup keep their original scope. Staff can complete an existing run or correct one that was finished. New runs and new people require an employer. Sealed legacy payslips keep their original content and digest.

Entry creation selects the contract in effect throughout the period. A change during a pay period requires staff to review the dates. Approval checks the terms again. Overlapping ordinary periods cannot contain the same employee. Approval freezes all amounts, and finishing seals each payslip with its own SHA-256 digest. Read and download verify that digest and the totals. Staff downloads record the actor, payslip and version. Corrections create a linked run of signed changes. The first payslip remains readable as issued.

## External payment record

Open a finished run and select **Payments**. After settling employee pay outside Nessie, choose **Mark as paid**. Untick anyone whose transfer failed, then confirm the date, the source account label and an optional reference. A run with negative corrections can also record money taken back. Zero amounts require no action. The submitted amount for each selected person is their complete net amount from the sealed payslip.

The immutable payroll audit log records each batch and undo reason under the payroll lock. Its recording and undo events carry actor references, timestamps, the sealed run version and a separate payment revision. A retry for the same actor, key and intent returns the first result. Different actions against the same payment revision conflict. Undo reopens just the entries in the selected batch, and leaves the original payment record in History. Recorded dates do not change the approved figures or rewrite the payslips.

An unrestricted manager may record or undo payment. Other readers see only their permitted pay rows. A department-limited reader sees settlement dates for their visible rows. Account labels, references, recording actors and batch history are restricted to readers who can see the whole run. The feature records external settlement of employee pay without adding a cash-book entry.

## Focused check

Run `pnpm exec turbo run test:finance-payroll-records --filter=@nessie/api` with `DATABASE_URL` set to a migrated, isolated PostgreSQL database. The check exercises the HTTP commands, selected-team and cross-organisation isolation, competing writes, independent approvals, readable payslip downloads, immutable originals, calculated-source admission, exact amounts and external payment recording.

## Payroll role assignment

Admin › Finance › Access uses the platform policy administrator gate and the selected team's live membership. The role assignment and its approval departments commit together through the payroll book lock. Each update carries the previous assignment. Changing a person's role preserves separately authored policy rules. The team roster comes from UOA on bound teams. The roles response contains member references, display names and department choices only.

The database regression in `api/test/finance-payroll-roles.test.ts` checks team boundaries, stale assignments, department limits, role removal and loss of administrator authority.
