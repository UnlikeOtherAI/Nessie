---
name: finance-accounting-dk
description: Prepare the monthly Danish bookkeeping and moms working papers, including DKK controls, A/B/C boxes and EU sales when applicable. Includes employment and payroll guidance for Denmark.
---

# Monthly accountant handoff for Denmark

Prepare one month of Danish books even when the business settles moms quarterly or half-yearly. Obtain the CVR/SE number, VAT registration and settlement period shown in TastSelv Erhverv. Identify the legal entity covered by each registration.

## Every monthly handoff

Confirm the selected team, legal entity, registration status, covered month and underlying book. Record the source of each answer, the book currency, accounting basis, last reconciled balance and date of extraction. If available, use `nessie_finance_ledger_get` for the period statement and retain its `bookId` and `throughSequence` when downloading the CSV or JSON. Ask for the missing book or statement if coverage is incomplete.

Give the accountant the dated journal, account balances and source index. For each entry carry its ID, posting and transaction dates, account, debit and credit, currency, amount, description and voucher reference. Link invoices, credits, bank or till statements and supporting documents by ID. Reconcile opening balances plus movements to closing balances, match cash to statements and explain differences. A structured export can omit original evidence. Record where the accountant can retrieve it and which files are missing.

## Danish working papers

| Include when | Fields and evidence to give the accountant |
| --- | --- |
| Every month | Bilag number and date, transaction ID, account, posting amount and reference to the invoice, cash slip or bank record. Show the path from voucher to posting to balance, and from a reported balance back to its postings. |
| Books or invoice in foreign currency | Original amount and currency, transaction date, exchange rate or other documented conversion factor, DKK equivalent and rounding difference. The Act permits DKK, EUR or another relevant currency for the books and requires the ability to reconstruct DKK. |
| VAT registered | Sales and purchase schedules by invoice date, counterparty, invoice number, description, consideration, rate, salgsmoms, købsmoms and recoverable share. Reconcile invoice totals, including unpaid invoices, to the VAT accounts. Check bank receipts for qualifying prepayments before invoicing. Include VAT in the payment period and reconcile the later invoice to avoid counting it twice. Identify the reason and evidence for exemptions, restricted deduction or adjustments. Denmark generally charges 25%. |
| Cross-border goods or services | Carry partner country and VAT ID, goods/service classification, foreign purchase VAT and supporting transport or customs evidence. Split box A EU purchases into goods and services, box B EU sales into reportable goods, other box B goods and reportable services, and box C other qualifying VAT-free sales. Keep the partner-level EU sales listing where required. |
| Credit, void or prior-period error | Carry the original bilag/invoice ID, signed difference, date, reason, correcting entry and period affected. Preserve both versions and the decision on amending a filed return. |

The Bookkeeping Act §§7–12 governs entries, evidence, conversion and preservation. Keep accounting material for five years from the end of the relevant financial year. Skattestyrelsen specifies ten years for property acquisition and conversion records. [Bookkeeping Act](https://www.retsinformation.dk/eli/lta/2022/700) · [Skattestyrelsen VAT accounts](https://skat.dk/en-us/businesses/vat/vat-what-to-do/how-to-do-your-business-vat-accounts) · [Standard VAT rate](https://skat.dk/en-us/businesses/vat/get-started-on-vat)

## Filing and digital bookkeeping

Use the authority calendar for both payment and filing. Monthly settlement normally applies over DKK 50 million annual taxable revenue and is generally due on the 25th of the next month, with calendar exceptions. New registrants and businesses assessed at DKK 5–50 million normally settle quarterly. Businesses below DKK 5 million that file and pay on time may settle half-yearly. For Q4 and the second half of 2026 the deadline is 1 March 2027. An ordinary registered business files for a nil period. Qualifying EU sales are reported separately by customer, normally monthly by the 25th, or quarterly where authorised, only for periods with reportable sales. Correct an error against its original period in TastSelv. Periods at least three years old have a separate request procedure. [Settlement periods and deadlines](https://skat.dk/en-us/businesses/vat/deadlines-filing-vat-returns-and-paying-vat) · [Correcting a VAT return](https://skat.dk/en-us/businesses/vat/vat-what-to-do/how-to-change-your-vat-return-or-vat-payment)

Record the bookkeeping system and financial-year start where digital bookkeeping applies. For annual-report filers the first covered year begins on or after 1 July 2024 for registered standard systems or 1 January 2025 for other systems. From 2026 check businesses outside the annual-report requirement for net turnover above DKK 300,000 in each of two consecutive income years. Preserve digitally required entries and vouchers in the applicable system. Monthly export to an accountant is a separate activity. [Danish Business Authority implementation guidance](https://erhvervsstyrelsen.dk/vejledning-bogfoeringsloven)

## Delivery

Give the accountant the month, reconciled totals, outstanding differences and open questions with their source IDs. Mark each applicable part as evidenced or incomplete. Record why an inapplicable part was excluded. An unknown registration, missing invoice or unavailable rate stays unresolved and never becomes zero. Cost centre, project and internal notes are optional unless the accountant requests them. Leave official filing and payment to the authorised filer. Record a submission as accepted only against its authority receipt.

Authority guidance checked 7 December 2026. Recheck the rules effective for the transaction and filing period.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
