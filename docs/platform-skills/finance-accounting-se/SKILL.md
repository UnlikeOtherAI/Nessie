---
name: finance-accounting-se
description: Prepare a Swedish monthly accountant handoff with verifikationer, SEK VAT box reconciliations and conditional EU sales schedules. Includes employment and payroll guidance for Sweden.
---

# Monthly accountant handoff for Sweden

Start with the organisationsnummer, registration decision, financial year, accounting currency, VAT reporting period and method (faktureringsmetoden or bokslutsmetoden). An invoice can fall in different VAT periods under the two methods. Check unpaid items at year-end under the latter.

## Every monthly handoff

Confirm the selected team, legal entity, registration status, covered month and underlying book. Record the source of each answer, the book currency, accounting basis, last reconciled balance and date of extraction. If available, use `nessie_finance_ledger_get` for the period statement and retain its `bookId` and `throughSequence` when downloading the CSV or JSON. Ask for the missing book or statement if coverage is incomplete.

Give the accountant the dated journal, account balances and source index. For each entry carry its ID, posting and transaction dates, account, debit and credit, currency, amount, description and voucher reference. Link invoices, credits, bank or till statements and supporting documents by ID. Reconcile opening balances plus movements to closing balances, match cash to statements and explain differences. A structured export can omit original evidence. Record where the accountant can retrieve it and which files are missing.

## Swedish working papers

| Include when | Fields and evidence to give the accountant |
| --- | --- |
| Every month | Verifikationsnummer or other identifier, creation and transaction dates, description, amount, counterparty and supporting voucher. Carry the journal sequence (grundbok), account sequence (huvudbok), opening/movement/closing balance and relevant subsidiary account. Reconcile them to the same vouchers. |
| VAT registered | Work in SEK for the domestic return. Map the taxable bases to the appropriate boxes, including ordinary domestic sales in 05, output VAT at 25%, 12% and 6% in 10–12, deductible input VAT in 48 and payable/refundable balance in 49. Keep the exact amounts and rounding trail to the whole-krona return. Determine rate by supply and date. For example, the food rate fell from 12% to 6% on 1 April 2026, while restaurant services have a separate classification. |
| Reverse-charge acquisition or import | Carry supplier country/ID, supply type, value, applicable rate, output tax and separately supported input deduction. Use boxes 20–24 and 30–32 where applicable. For imports retain the customs decision and base in 50, with output tax in 60–62. |
| Qualifying EU supply | Customer country/VAT number, goods, triangulation or service amount in SEK, transaction date and dispatch/service evidence. Reconcile partner totals in the periodisk sammanställning to the corresponding sales boxes and document timing differences. |
| Currency conversion, credit or correction | Keep source currency/amount, rate and date with evidence when conversion is needed. For a reversal or amended voucher record original ID, correction ID, date and who made the correction. Link the correction in the journal to the original and to the affected VAT period. |

Swedish kronor are the normal accounting currency. The Bookkeeping Act permits EUR for specified legal forms. Keep accounts and vouchers accessible through the end of the seventh year after the calendar year in which the financial year ended. [Bokföringslag (1999:1078), chapters 4, 5 and 7](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/bokforingslag-19991078_sfs-1999-1078/) · [VAT return boxes](https://www.skatteverket.se/foretag/moms/deklareramoms/fyllaimomsdeklarationen.4.3a2a542410ab40a421c80004214.html) · [VAT rates by supply](https://www.skatteverket.se/foretag/moms/saljavarorochtjanster/momssatserochundantagfranmoms.4.58d555751259e4d66168000409.html)

## Filing calendar

Use the tax basis and registered period. Up to SEK 1 million the business may qualify for annual, quarterly or monthly VAT. Above SEK 1 million through SEK 40 million use quarterly or monthly. Above SEK 40 million use monthly. Quarterly returns and payment are normally due on the 12th of the second following month, or 17 August. The ordinary smaller monthly filer has the same second-month rule, with the 17th in both January and August. Large monthly filers generally use the 26th of the next month, or 27 December. Annual due dates depend on the entity, year-end and EU trade. Read the exact due date and any earlier-filing decision from Skatteverket. Correct a filed VAT return by preparing the entire corrected return for that period. [Skatteverket deadlines and thresholds](https://www.skatteverket.se/foretagochorganisationer/moms/deklareramoms/narskajagdeklareramoms.4.6d02084411db6e252fe80008988.html) · [Correcting a return](https://www.skatteverket.se/foretag/moms/deklareramoms/%20rattaenmomsdeklaration.4.3684199413c956649b552c4.html)

For reportable EU sales the recapitulative statement normally covers a month for goods or goods plus services, and a quarter for services alone, subject to approved variations. The deadline is ordinarily the 25th electronically or the 20th on paper in the following month. For a covered public procurement beginning on or after 1 April 2019, obtain the structured e-invoice and recipient routing evidence. [EU sales statements](https://www.skatteverket.se/foretag/moms/deklareramoms/periodisksammanstallningforvarorochtjanster.4.58d555751259e4d661680001093.html) · [Digg on public e-invoicing](https://www.digg.se/kunskap-och-stod/eu-rattsakter/e-fakturadirektivet)

## Delivery

Give the accountant the month, reconciled totals, outstanding differences and open questions with their source IDs. Mark each applicable part as evidenced or incomplete. Record why an inapplicable part was excluded. An unknown registration, missing invoice or unavailable rate stays unresolved and never becomes zero. Cost centre, project and internal notes are optional unless the accountant requests them. Leave official filing and payment to the authorised filer. Record a submission as accepted only against its authority receipt.

Authority guidance checked 7 December 2026. Recheck the rules effective for the transaction and filing period.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
