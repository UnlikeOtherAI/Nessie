---
name: finance-month-end
description: Prepare an accountant's monthly working papers for an EU or UK business in Nessie Finance. Use for a month-end handoff, missing evidence or a request covering several VAT registrations.
---

# Prepare a monthly accountant handoff

Establish which business entity, set of books and month the accountant needs. A team can operate multiple independent business or personal entities (`Finance Settings → Business entities` at `/admin/finance?section=entities`) and trade in several tax territories. Use the entity's actual registrations, the transaction type and the period to select country guidance. Language, display currency and the accountant's address cannot establish registration. For each applicable registration, open `finance-accounting-{cc}` (which includes monthly accounting, `employment.md`, `commercial-tax.md` and `personal-tax.md`). For CFO setup and `finance.md` rules, read `cfo-onboarding`; for corporate/VAT or personal/payroll workflows across EU27 + UK, read `finance-commercial-tax` or `finance-personal-tax`.

## Establish the period

Record the requested month, the books' functional currency, the basis for inclusion and the period the accountant will file. An invoice date, tax point, bank value date and journal date can fall in different months. Retain those dates separately. If a purchase or sale belongs to more than one register, retain its source identifier in each so the accountant can reconcile the entries without doubling turnover.

Check territorial exceptions before grouping transactions. For example, the Canary Islands and Åland fall outside the EU VAT area. Northern Ireland's special EU VAT treatment applies to goods. Determine whether a mixed invoice needs separate lines. [European Commission territorial scope](https://taxation-customs.ec.europa.eu/taxation/vat/vat-directive/how-does-vat-work/territorial-scope_en)

## Assemble working papers

- In **Finance → General ledger**, use the journals and statements for the period. Keep the ledger sequence and accounting cutoff with the export. In **Source review**, identify pending postings and adjustments. A request for an export does not require closing the books.
- Tie opening balances, movements and closing balances by account and currency. Trace material differences to postings, reversals, bank reconciliation items or missing sources. For foreign currency, retain the original amount and currency alongside any booked conversion and its rate date.
- Collect sales and purchase records, linked credit or debit notes and the permitted source files. Retain structured originals where available. A receipt linked to a payment provides different evidence from a supplier invoice. Record which document is missing and which item needs it. In Nessie, **Finance → Receipts** opens the saved receipt and its original.
- For VAT, distinguish zero-rated, exempt, outside-scope and unknown treatment. Only include a deduction as established when the applicable rules and evidence support it. Where multiple systems feed UK VAT records, retain the digital transfer and its identifiers. HMRC lists CSV and XML imports and exports as possible digital links. [HMRC VAT record keeping](https://www.gov.uk/charge-reclaim-record-vat/keeping-vat-records)
- For payroll questions, open the employment and payroll reference in the country skill for the worker’s employment jurisdiction. For payroll reconciliation, use authorised period totals for wages, employer costs, withholdings, liabilities and settlement. Individual payslips, tax identifiers and bank instructions need a separate authorised purpose and recipient.

## Deliver and reconcile

Tell the accountant the entity, registrations, period, accounting basis, currencies, included records, outstanding differences and any unavailable material. Keep inaccessible data out of the package and of its description. Report an incomplete source as a coverage gap. Report zero activity only when the relevant source was read for the whole period.

Confirm the receiving system and its required format when the accountant asks for an import. Keep the package version with the working papers. For a corrected handoff, identify the superseded package, the changed records and the reason. Preserve earlier evidence and any separate filing acknowledgement.

An accountant's monthly collection and a tax return have different calendars. Before calling a return ready, check the current authority schema, registration, filing period and submission requirements in the applicable country guide. EU VAT rules cover keeping accounts and invoice copies and leave invoice retention periods to member states. Apply the national rule for the record and period before making a retention decision. [VAT Directive, Articles 242, 244 and 247](https://eur-lex.europa.eu/eli/dir/2006/112/oj/eng)
