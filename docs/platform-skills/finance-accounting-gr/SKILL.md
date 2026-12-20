---
name: finance-accounting-gr
description: Prepare the Greek monthly accountant handoff from the applicable books, VAT return period, myDATA records and e-invoicing evidence. Includes employment and payroll guidance for Greece.
---

# Greece · monthly accountant handoff

Record the entity’s AFM (tax ID), business start date, establishments, accounting system, VAT status, period election and the last accepted VAT return. Prepare the following schedules for the accountant. The internal pack is separate from AADE myDATA transmissions, invoice issuance and the official VAT return.

| Working paper | When to include | Fields and evidence |
| --- | --- | --- |
| Monthly books | Every pack | Month, document ID, source date, counterparty, transaction currency, EUR and FX basis. Tie bank, cash and outstanding invoices to statements and originals. |
| Income/expense book | Single-entry accounting | Income category, purchases, expenses, taxes and dates from the book. Reconcile each category to supporting documents. |
| Journal, ledgers and trial balance | Double-entry accounting | Posting date, account, debit, credit, opening and closing balance. Reconcile to the source journal, including adjustments and fixed assets where relevant. |
| VAT bridge | VAT registrant in normal scheme | Invoice series/number, supply date, taxable base, VAT category/rate, output and deductible input tax, exemption or reverse-charge basis. Compare to Form 050 by statutory period, including nil balances. |
| Electronic books reconciliation | Documents within myDATA scope | Issuer/recipient AFM, type, series, number, classification, net/VAT, transmission channel, original MARK (registration identifier) and any linked credit or cancellation MARK. Match AADE status to the source invoice and explain missing or rejected records. |
| Cross-border or dispatch evidence | Relevant goods movements, EU acquisitions or supplies | Destination, partner VAT ID, type/value, transport document and any applicable digital movement reference. Reconcile F4/F5 recapitulative tables where required, normally due on the 26th of the following month. |

Under Greek Accounting Standards (Law 4308/2014), keep retrievable records for at least five years from the end of the period and longer when another law requires it. Preserve readable originals, adjustment history and source links. [AADE books and retention](https://www.aade.gr/en/services-information/useful-guides/commencement-business-activity/keeping-accounting-books) · [AADE accounting documents](https://www.aade.gr/en/services-information/useful-guides/commencement-business-activity/accounting-documents)

Normal VAT returns are due the last working day of the month after the tax period. Double-entry businesses generally file monthly. Under VAT Code 5144/2024 and decision A.1049/2025, covered single-entry businesses starting on or after 1 April 2025 file monthly. Those starting between 1 January 2024 and 31 March 2025 moved to monthly from 1 July 2025. Check eligibility and the actual election to return to quarterly after 24 months, or to opt into monthly filing for an older business. Never infer the period solely from book type. Compare prefilled myDATA values with the ledger. For differences affecting a filed period, preserve its receipt, identify the invoice correction and show the accountant the required VAT delta for an amending return. [Official decision](https://aade.gr/sites/default/files/2025-04/a1049_2025fek.pdf) · [AADE VAT/VIES returns](https://www.aade.gr/en/vat-vies-returns)

For in-scope e-invoicing obtain the 2023 income-tax return’s gross revenue, transaction type, issuance channel and commencement declaration. The cohort above EUR 1 million began on 2 March 2026 and the remaining cohort on 2 November 2026. Check the declaration conditions before relying on the second cohort’s transition through 31 January 2027. Where a receipt, commencement date or classification is missing, name the source needed, responsible person and next deadline. [AADE e-invoicing and goods movement FAQ](https://www.aade.gr/en/mandatory-electronic-invoicing-digital-goods-movement-documents-frequently-asked-questions-answers) · [AADE myDATA cancellation identifiers](https://aade.gr/sites/default/files/2024-10/ENG_myDATA%20API%20Documentation%20v1.0.9_official_erp.pdf)

## Exported working papers

The package includes `gr-mydata-invoice-reconciliation.json` and `gr-mydata-credit-links.csv`. Use the issued invoice and credit rows to match documents by issuer, number, date and amount. Obtain the actual MARK, classification, cancellation and provider response from AADE or the issuer.

Authority guidance reviewed 7 December 2026. Recheck the rules for the period being prepared.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)

