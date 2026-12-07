# Team payroll records

Payroll staff use Finance › Payroll to keep pay numbers, dated pay terms and pay runs. A pay number identifies an employment record in the selected team. A person can have an employment record without a Nessie account. When staff link a UOA subject, the server checks the active roster for that exact team. Payroll keeps the subject reference. UOA remains responsible for identity, sign-in and membership.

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

The staff route sends a linked employee to the separately authenticated self-service flow for their own payslip. The self-service storage projection requires the confirmed UOA subject and selected organisation and team from its caller. It filters every query by those three values and only returns finished runs. Paired credentials and agents cannot use the staff reader or writer.

## Commands and amounts

The shared wire contract is `@nessie/schemas/finance-payroll-records`. The access endpoint reports scope, read permissions and allowed commands. The home endpoint returns only the lists the caller can read. Period details include a version for editing and a current approval decision. The server checks permissions and version again on each command.

A write sends a UUID retry key. The receipt, preparer's identifier, command and effect commit together under the team payroll lock and Finance policy fences. A retry with the same actor, key and intent returns the first result. A different command or actor with that key conflicts. Competing edits against one version can advance it only once.

Staff-entered lines require a source reference. Only the trusted calculation service can write a calculated entry and pin its rules version and evidence digest. Amounts are decimal strings in one currency for the whole run. Gross pay is the sum of earnings, net pay subtracts deductions, and employer liabilities are summed separately. A withholding refund has a negative deduction. The record service supplies no statutory rates, files no returns and initiates no payment.

Entry creation selects the contract in effect throughout the period. A change during a pay period requires staff to review the dates. Approval checks the terms again. Overlapping ordinary periods cannot contain the same employee. Approval freezes all amounts, and finishing seals each payslip with its own SHA-256 digest. Read and download verify that digest and the totals. Staff downloads record the actor, payslip and version. Corrections create a linked run of signed changes. The first payslip remains readable as issued.

## Focused check

Run `pnpm exec turbo run test:finance-payroll-records --filter=@nessie/api` with `DATABASE_URL` set to a migrated, isolated PostgreSQL database. The check exercises the HTTP commands, selected-team and cross-organisation isolation, competing writes, independent approvals, readable payslip downloads, immutable originals, calculated-source admission and exact amounts.

## Payroll role assignment

Admin › Finance › Access uses the platform policy administrator gate and the selected team's live membership. The role assignment and its approval departments commit together through the payroll book lock. Each update carries the previous assignment. Changing a person's role preserves separately authored policy rules. The team roster comes from UOA on bound teams. The roles response contains member references, display names and department choices only.

The database regression in `api/test/finance-payroll-roles.test.ts` checks team boundaries, stale assignments, department limits, role removal and loss of administrator authority.
