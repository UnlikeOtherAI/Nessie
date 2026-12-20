---
name: finance-accounting-hr
description: Prepare Croatian monthly journal and PDV accountant working papers with conditional eRačun fiscalisation, payment and rejection evidence. Includes employment and payroll guidance for Croatia.
---

# Monthly accountant handoff for Croatia

Confirm the legal entity's OIB, Croatian VAT ID, registration dates, filing period and VAT basis in ePorezna. Record the period of each invoice and fiscal event. The January 2026 transition changed both filing deadlines and invoice records.

## Every monthly handoff

Confirm the selected team, legal entity, registration status, covered month and underlying book. Record the source of each answer, the book currency, accounting basis, last reconciled balance and date of extraction. If available, use `nessie_finance_ledger_get` for the period statement and retain its `bookId` and `throughSequence` when downloading the CSV or JSON. Ask for the missing book or statement if coverage is incomplete.

Give the accountant the dated journal, account balances and source index. For each entry carry its ID, posting and transaction dates, account, debit and credit, currency, amount, description and voucher reference. Link invoices, credits, bank or till statements and supporting documents by ID. Reconcile opening balances plus movements to closing balances, match cash to statements and explain differences. A structured export can omit original evidence. Record where the accountant can retrieve it and which files are missing.

## Croatian working papers

| Include when | Fields and evidence to give the accountant |
| --- | --- |
| Every month | Source document type and unique number, issuer/recipient, event description, amount, event and preparation dates and approval evidence. Supply dnevnik (journal), glavna knjiga (general ledger), supporting subsidiary ledgers and their reconciliation in EUR. Keep foreign amount, currency and dated conversion evidence when relevant. |
| VAT registered | Reconcile issued and received invoice evidence to PDV taxable bases and output VAT by 25%, 13% and 5% where applicable, exempt/zero-rated amounts, purchases, deductible and blocked pretporez, adjustments and net payable/refundable. Keep invoice date, tax point, OIB/VAT ID and original credit reference. For cash-basis rules retain linked payment dates and amounts. |
| Applicable EU transactions | Prepare PDV-S acquisition/received-service values by supplier Member State/VAT ID and ZP qualifying intra-EU supply values by customer and transaction category. Keep goods and services separate and attach dispatch or service evidence. For non-EU imports obtain customs documentation and the tax base. |
| Domestic structured eRačun in scope | Issuer and recipient OIB, invoice number, issue/delivery date, line description, quantity, KPD classification where required, net, tax category/rate, tax, total, and original invoice reference for corrections. Link native structured invoice, exchange status and separate issuer/recipient fiscalisation acknowledgements. A PDF or invoice hash alone cannot establish fiscalisation. |
| Rejection or collection of an in-scope eRačun | For a recipient rejection keep original invoice ID, issuer/recipient OIB, date and reason. For an issuer collection keep invoice ID, amount received, date and payment method. Obtain eIzvještavanje status from the responsible operator. Reconcile partial payments individually. |
| Correction or cancellation | Keep the initial posting, document and status. Link the credit, reversal or replacement by ID, reason, amount and date. Identify which PDV period, EU statement or fiscalisation message needs review. |

Business ledgers and ordinary supporting vouchers generally have an eleven-year minimum, measured from the end of the relevant business year. The Accounting Act's 2025 amendment recognises the Fiscalisation Act exception. For issued and received eRačuni actually fiscalised, keep the original format for six years from the end of the year of issue. Keep separate ledger, payroll and other retention classes. [Accounting Act, articles 7–14](https://narodne-novine.nn.hr/clanci/sluzbeni/full/2024_07_85_1474.html) · [2025 Accounting Act amendment](https://narodne-novine.nn.hr/clanci/sluzbeni/2025_12_151_2254.html) · [Fiscalisation Act, including article 35](https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_06_89_1233.html)

## Filing and fiscalisation from 2026

Ordinary VAT is monthly. Quarterly reporting is available for qualifying taxpayers whose prior-year supplies including VAT were below EUR 110,000 and who do not undertake disqualifying intra-EU transactions. Verify the actual period. From 1 January 2026 the ordinary PDV return and applicable PDV-S and ZP statements are due by the last day of the following month. Ordinary VAT payment also falls at month-end. Compare the current form and ePorezna calendar. Preserve the invoice-level inputs needed to complete PDV. The 2026 rule changes removed the old prescribed I-RA/U-RA books and separate U-RA submission. For a filed error use the correction procedure and retain the original and subsequent acknowledgement. [VAT period threshold](https://narodne-novine.nn.hr/clanci/sluzbeni/2023_10_114_1614.html) · [VAT Act amendments effective 2026](https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_12_151_2262.html) · [VAT regulation](https://narodne-novine.nn.hr/clanci/sluzbeni/full/2026_01_11_90.html) · [Tax procedure](https://narodne-novine.nn.hr/clanci/sluzbeni/2016_12_115_2519.html)

From 1 January 2026 Croatian VAT-registered businesses generally issue and receive structured invoices for covered domestic transactions. Other covered income/profit taxpayers receive them during 2026 and generally begin issuing them on 1 January 2027. Identify statutory exceptions and distinguish domestic B2B exchange, consumer fiscal receipts and cross-border transactions. For the applicable eIzvještavanje duties, recipients report rejections and issuers report collections by the 20th of the following month. Keep the separate fiscalisation and tax-return deadlines in the handoff. [Tax Administration fiscalisation guide](https://porezna-uprava.gov.hr/UserDocsImages/Regulativa/Vodici/Vodic_Fiskalizacija%202.0.pdf) · [Fiscalisation Act, articles 38–53](https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_06_89_1233.html) · [Tax rates](https://investcroatia.gov.hr/en/tax-system/)

## Delivery

Give the accountant the month, reconciled totals, outstanding differences and open questions with their source IDs. Mark each applicable part as evidenced or incomplete. Record why an inapplicable part was excluded. An unknown registration, missing invoice or unavailable rate stays unresolved and never becomes zero. Cost centre, project and internal notes are optional unless the accountant requests them. Leave official filing and payment to the authorised filer. Record a submission as accepted only against its authority receipt.

Authority guidance checked 7 December 2026. Recheck the rules effective for the transaction and filing period.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)

