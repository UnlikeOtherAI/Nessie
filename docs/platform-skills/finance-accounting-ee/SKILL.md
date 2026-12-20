---
name: finance-accounting-ee
description: Prepare Estonian monthly accounting and KMD working papers, including the KMD INF counterparty test and applicable VD sales. Includes employment and payroll guidance for Estonia.
---

# Monthly accountant handoff for Estonia

Establish the registry code, VAT ID, registration type (ordinary or limited liability for VAT), month and any different period approved by the Estonian Tax and Customs Board. Read the applicable return version in e-MTA.

## Every monthly handoff

Confirm the selected team, legal entity, registration status, covered month and underlying book. Record the source of each answer, the book currency, accounting basis, last reconciled balance and date of extraction. If available, use `nessie_finance_ledger_get` for the period statement and retain its `bookId` and `throughSequence` when downloading the CSV or JSON. Ask for the missing book or statement if coverage is incomplete.

Give the accountant the dated journal, account balances and source index. For each entry carry its ID, posting and transaction dates, account, debit and credit, currency, amount, description and voucher reference. Link invoices, credits, bank or till statements and supporting documents by ID. Reconcile opening balances plus movements to closing balances, match cash to statements and explain differences. A structured export can omit original evidence. Record where the accountant can retrieve it and which files are missing.

## Estonian working papers

| Include when | Fields and evidence to give the accountant |
| --- | --- |
| Every month | Source-document identifier and date, economic substance, quantity and price or amount as relevant, parties, posting date, journal entry and debit/credit accounts. Keep entries searchable chronologically and by account. Give balances and tax calculations in EUR, retaining original currency, amount and dated conversion evidence where relevant. |
| Ordinary VAT registration | KMD schedule of taxable supplies by rate, zero-rated and exempt supplies separately, acquisition/reverse-charge VAT, deductible input VAT and adjustments. Link taxable amounts to documents and the period of supply. Standard VAT has been 24% since 1 July 2025. Check reduced rates and the original treatment for credit notes. Through 31 December 2026 a cash-basis taxpayer can still use 9% for accommodation or 5% for press publications if the invoice and qualifying service or dispatch both predate 1 January 2025. Obtain the original invoice, delivery or supply date and payment record. [Estonian Tax and Customs Board](https://www.emta.ee/en/business-client/taxes-and-payment/value-added-tax) |
| KMD INF, Part A sales | For each covered domestic business partner total eligible sales invoices excluding VAT within the tax period. At EUR 1,000 or more, list covered invoices with partner registry code/name, invoice number/date, net amount, rate, taxable turnover declared in the period and special code when applicable. Use the authority's credit-note and exclusion rules. |
| KMD INF, Part B purchases | Apply the threshold independently to qualifying purchases from each partner. For reportable invoices supply partner, invoice ID/date, total including VAT and input VAT actually deducted in the period. Supply invoice VAT and special code when required by the form. A single EUR 600 sale and a EUR 600 purchase from the same partner do not meet either threshold by themselves. |
| Qualifying intra-EU sales or corrections | Provide partner Member State and VAT ID, goods, services, triangulation or call-off stock data where applicable. Reconcile the VD to KMD. Retain the original VD period/partner and amended values for VDP corrections. |
| Corrected journal or return | Link the original, correction, reason, preparer, date and revised amounts. Keep the originally filed KMD/INF and affected part before editing or re-uploading in e-MTA. Verify all values in the replacement scope. |

Keep source documents and journals/ledgers for seven years from the end of the relevant financial year. Count seven years from expiry for documents concerning long-term rights and liabilities. The VAT Act also specifies seven years from issue or receipt for invoices, with original invoice information preserved, and a separate clock for import declarations. Account for both clocks in the archive. [Accounting Act §§6–12](https://www.riigiteataja.ee/en/tolge/pdf/510072025005) · [VAT Act §§27, 36–37](https://www.riigiteataja.ee/en/akt/530122025010) · [VAT rates](https://emta.ee/en/business-client/taxes-and-payment/value-added-tax/vat-rates-and-supply-exempt-tax/value-added-tax-rates)

## e-MTA and structured invoices

For ordinary VAT payers KMD and KMD INF generally cover a calendar month, with return and payment due by the 20th of the following month. Record an evidenced nil period or absence of reportable annex rows as appropriate. A limited-liability VAT payer has different obligations. VD for qualifying EU supplies is separately due by the 20th of the following month. A prior return error and a subsequent commercial credit can belong to different periods. Use the invoice and filing history to establish which event occurred. [Filing KMD and KMD INF](https://emta.ee/en/business-client/taxes-and-payment/value-added-tax/filing-vat-returns-and-reports) · [KMD INF fields](https://www.emta.ee/sites/default/files/documents/2025-07/vorm_kmd_inf_2025_07_eng.pdf) · [VD and VDP](https://www.emta.ee/en/business-client/taxes-and-payment/tax-returns-exchange-information/vat-return-forms-vd-and-vdp)

Since 1 July 2025 a recipient registered in the business register as an e-invoice receiver can require a structured invoice. Check the recipient's registration and agreed format, and retain the original exchanged data. For 2026 use the period's KMD/INF. The authority describes a later data-based model from April 2027 with sales, reverse-charge acquisitions, adjustments and purchases. Verify its effective period before mapping a later handoff. [Ministry of Finance e-invoicing guidance](https://www.fin.ee/finantspoliitika-valissuhted/arvestusvaldkond/raamatupidamise-algdokumendid-arved-e-arved) · [Tax board transition guidance](https://www.emta.ee/en/business-client/taxes-and-payment/value-added-tax/filing-vat-returns-and-reports/submission-vat-returns-will-become-data-based-2027)

## Delivery

Give the accountant the month, reconciled totals, outstanding differences and open questions with their source IDs. Mark each applicable part as evidenced or incomplete. Record why an inapplicable part was excluded. An unknown registration, missing invoice or unavailable rate stays unresolved and never becomes zero. Cost centre, project and internal notes are optional unless the accountant requests them. Leave official filing and payment to the authorised filer. Record a submission as accepted only against its authority receipt.

Authority guidance checked 7 December 2026. Recheck the rules effective for the transaction and filing period.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
