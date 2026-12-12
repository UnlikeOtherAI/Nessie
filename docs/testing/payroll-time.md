# Payroll time and absences

Open **Finance → Payroll → Time and absences**, choose a pay period and open a pay number. On the first hourly day, enter the agreed hourly rates for the person's dated pay terms. Give each extra rate a name. A new set of terms can have different rates. The person's ordinary base pay never supplies a default hourly rate.

Save each day. For paid leave, enter the amount supplied by the payroll provider, its reference and the fraction of a day. An externally determined entitlement can be recorded in days. Only a payroll manager sees the optional private reason. The provider reference accompanies the pay line and should identify the pay evidence.

An hourly employee with a linked UOA subject can enter and confirm hours in **My pay and expenses → Time and absences**. Confirmation records the actor and date. **Approve hours for pay** writes the dated lines into the draft run. Each line records its time revision, terms, unit and quantity. Hourly amounts multiply decimal hours by the dated rate and round once per line to the currency precision. The leave line uses the supplied amount.

Each period shows people employed by its employer. A department-limited approver can review time for the departments on their grant during the dates covered by the pay terms. Only unrestricted managers can edit time or prepare it for pay. When a transfer changes department during the period, check the transfer date and record the hours in separate pay periods so each department approves its own earnings.

Editing an approved day creates a new revision. Approve the hours again before sending the run. Once locked, open the run to review it and correct a finished run there. In an open period, **Bring in hours** accepts a file or pasted cells through the payroll importer. Match pay number, work date (YYYY-MM-DD) and normal hours. Match each extra-hours column by its agreed rate name. Check the rows and submit the import. The pay-run history retains the original source and row references. Existing time days cannot be overwritten; review them in Time and absences. File imports use the same open-period and dated-rate checks. Undo appends a void revision and refuses a date edited since the import.

The payroll records gate includes a PostgreSQL journey for daily input, conflicting changes, reapproval, exact gross pay, private leave reasons and locked periods. Run it with a disposable migrated database as described in [payroll records](finance-payroll-records.md).
