---
name: finance-accounting-fi
description: Prepare Finnish monthly bookkeeping, voucher and VAT working papers for an accountant, including MyTax periods and applicable EU sales. Includes employment and payroll guidance for Finland.
---

# Monthly accountant handoff for Finland

Record the Finnish Business ID (Y-tunnus), VAT registration, tax period in MyTax and VAT timing basis. The month always defines the handoff. Combine months only for a return whose assigned period covers them.

## Every monthly handoff

Confirm the selected team, legal entity, registration status, covered month and underlying book. Record the source of each answer, the book currency, accounting basis, last reconciled balance and date of extraction. If available, use `nessie_finance_ledger_get` for the period statement and retain its `bookId` and `throughSequence` when downloading the CSV or JSON. Ask for the missing book or statement if coverage is incomplete.

Give the accountant the dated journal, account balances and source index. For each entry carry its ID, posting and transaction dates, account, debit and credit, currency, amount, description and voucher reference. Link invoices, credits, bank or till statements and supporting documents by ID. Reconcile opening balances plus movements to closing balances, match cash to statements and explain differences. A structured export can omit original evidence. Record where the accountant can retrieve it and which files are missing.

## Finnish working papers

| Include when | Fields and evidence to give the accountant |
| --- | --- |
| Every month | Voucher (tosite) number or other unique identifier, voucher date, event date, amount, account, narrative and linked journal/general-ledger entry. Show what was supplied or received from the invoice or delivery evidence. Retain the chart of accounts and audit trail from voucher to returns and financial statements. |
| VAT registered | Sales grouped by tax point and rate, output VAT by rate, deductible VAT for the period, restricted amount and reason, and net payable/refundable. Link each amount to invoices, credits or a supported adjustment. Finland's general rate is 25.5%. The former 14% rate became 13.5% on 1 January 2026. Check the category and tax point for each line, including 10%, zero and exempt treatments. |
| Foreign-currency domestic invoice | Source currency, original amount, exchange rate, rate source and applicable date, VAT payable in euros and resulting EUR posting. Follow the VAT timing basis when selecting the rate. |
| EU goods/services, imports or domestic reverse charge | Split goods and services, supplier/customer VAT ID and Member State, taxable value and VAT due. For import VAT obtain the customs clearance decision, clearance date and tax base including relevant costs. Record the deductible amount separately. For reportable EU sales retain the customer totals for the recapitulative statement, including triangular sales where applicable. |
| Payment-basis scheme, credit or error | Keep settlement date and allocation where timing depends on payment. Link each credit or correction voucher to the original, its amount, reason and affected period. Distinguish a later price adjustment from an error in an already filed return. |

Keep books, financial statements, chart of accounts and the list of books and materials for at least ten years from financial year-end. Keep vouchers, transaction correspondence and other covered material for at least six years from the end of the calendar year in which the financial year ended, subject to longer specific rules. Keep the correction trace and a dated, authenticated voucher where the entity prepares its own adjusting evidence. [Accounting Act 1336/1997, chapter 2](https://www.finlex.fi/fi/lainsaadanto/1997/1336) · [Vero VAT invoices](https://www.vero.fi/en/detailed-guidance/guidance/48090/vat-invoice-requirements/) · [VAT rates](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/rates-of-vat/) · [Import VAT](https://vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/international-commerce/value-added-taxation-of-imported-goods/import-vat-must-be-filed-and-paid-on-your-own-initiative/)

## MyTax obligations

VAT is normally monthly. An approved longer period can be quarterly at annual turnover up to EUR 100,000 or quarterly/annual up to EUR 30,000. Confirm the actual period and any primary-producer exception. Monthly and quarterly VAT returns and payments ordinarily fall due on the 12th of the second month after the period. Annual filing and payment fall due at the end of the following February. Check the next business day for weekends and holidays. Cover nil periods for ordinary registered businesses. An error normally requires a complete replacement for the original period. Vero permits a limited alternative for errors changing tax by at most EUR 500 under its timing and other conditions. [Tax periods](https://vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/when-to-file-and-pay/tax-period/) · [Filing, payment and corrections](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/when-to-file-and-pay/)

For qualifying intra-EU sales the customer-level recapitulative statement is electronic and monthly, due by the 20th following the sale month even if domestic VAT is quarterly. For invoices to the Finnish state check the required structured e-invoice channel, routing address and purchase/order reference. Save the transmitted invoice and delivery evidence with the voucher. [EU recapitulative statement](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/international-commerce/intra-community-trade/eu-vat-recapitulative-statement/) · [Invoicing the state](https://www.valtiokonttori.fi/en/services/government-e-invoices/invoicing-the-state/)

## Delivery

Give the accountant the month, reconciled totals, outstanding differences and open questions with their source IDs. Mark each applicable part as evidenced or incomplete. Record why an inapplicable part was excluded. An unknown registration, missing invoice or unavailable rate stays unresolved and never becomes zero. Cost centre, project and internal notes are optional unless the accountant requests them. Leave official filing and payment to the authorised filer. Record a submission as accepted only against its authority receipt.

Authority guidance checked 7 December 2026. Recheck the rules effective for the transaction and filing period.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)

