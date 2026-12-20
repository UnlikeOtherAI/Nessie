---
name: finance-accounting-bg
description: Prepare a Bulgarian monthly accountant handoff across the lev-to-euro changeover, VAT journals, VIES and applicable SAF-T reporting. Includes employment and payroll guidance for Bulgaria.
---

# Bulgaria · monthly accountant handoff

Identify the legal entity, EIK/BULSTAT, VAT registration dates, reporting month, ledger currency and accounting system. Ask which NRA obligations apply and for the last accepted period. Deliver a dated working pack for the accountant. Filing and signing with the National Revenue Agency (NRA) are separate actions.

## Reconcile the month

| Working paper | When to include | Fields and evidence |
| --- | --- | --- |
| Monthly books | Every pack | Dated postings, document ID, account and movement, opening/closing balances, cash/bank totals and unreconciled differences. Preserve Bulgarian ledger descriptions. |
| VAT journals | Ordinary VAT registrant | Purchase/sales journal, document number and type, issue and tax-event dates, counterparty VAT ID, taxable base, rate, tax and credit claimed. Tie invoices, credit/debit notes, import declarations and reverse-charge protocols to each total. |
| VIES | Qualifying EU supplies or triangular transactions | Partner Member State and VAT ID, supply type and value, invoice and dispatch evidence. Reconcile to sales journal and separate late or corrected items. |
| Changeover bridge | Pre-2026 balances, comparatives or BGN evidence crossing the changeover | Original BGN, conversion rate, EUR amount and rounding difference by account or document. Match the last BGN closing and first EUR opening trial balances. |
| SAF-T | Entity belongs to the cohort applicable in the period | Reference year and qualifying size, NRA payments and revenue evidence, schema version, account/tax mappings and validation receipt. |

For the 1 January 2026 changeover use EUR 1 = BGN 1.95583. Pre-changeover tax periods ordinarily remain in BGN even when declared afterward. Determine the period of recognition separately for a late invoice. [National euro guidance](https://www.evroto.bg/en/euro/business/faq) · [NRA VAT declaration and journals](https://nra.bg/wps/wcm/connect/agency/site/uslugi/spravka.deklaraciq) · [NRA VIES](https://nra.bg/wps/portal/nra-en/taxes.en/vat.transactions.eu.en/vies.en)

## Deadlines and exceptions

Ordinary VAT registrants submit a calendar-month return with both journals by the 14th of the next month, including nil periods. Check special schemes, first or final partial months and VIES eligibility. Under VAT Act article 126, before the deadline prepare the corrected return and registers. Afterward distinguish an omitted document for the discovery period from an incorrectly entered one requiring written notification to the revenue authority. Record the original receipt, affected rows, period and accountant’s decision. [NRA VAT guidance and corrections](https://nra.bg/wps/portal/nra/taxes/dds-v-balgariya/dds-bulgaria)

Bulgaria began phasing in SAF-T on 1 January 2026. Establish the entity’s statutory cohort with its size, reference-year figures and tax or contribution history. For an in-scope entity, obtain the current NRA specification, account and tax-code mappings, master data, journals and prior validation receipts. Ordinary monthly SAF-T data is due by the end of the following month. Check the separate asset and inventory requirements and any applicable transition before assigning a deadline. An accountant’s spreadsheet has no NRA validation status. [NRA SAF-T specification and orders](https://nra.bg/wps/portal/nra/proekti/sistema-za-schetovodno-otchitane/sistema-za-schetovodno-otchitane)

Record the retention class. Accountancy Act article 12 sets 50 years for payroll sheets, ten for accounting registers, financial statements and listed control documents, and three for other accounting information, from 1 January of the following reporting period. Check the separate limitation-based period for tax-control evidence and open proceedings before disposal. [Accountancy Act](https://www.minfin.bg/upload/45220/ZAKON_za_scetovodstvoto.pdf) · [Tax and Social Insurance Procedure Code, art. 38](https://www.minfin.bg/upload/49018/Tax_and_Social_Insurance_Procedure_Code.pdf)

Close with totals by currency, links to source documents, missing items, the person who can supply each and the earliest affected deadline. Mark any filing as accepted only against the NRA processing notice.

## Exported working papers

The package includes `bg-currency-bridge-working-paper.csv` and `bg-sales-journal-evidence.json`. Use the movement schedule to find conversions for review. Obtain the last BGN closing and first EUR opening trial balances plus the account-level conversion and rounding differences from the accounting system. An empty movement schedule cannot establish a zero balance. The sales sample also needs the complete purchase journal, tax-event dates and official VAT treatment.

Authority guidance reviewed 7 December 2026. Recheck the rules for the period being prepared.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
