---
name: finance-accounting-lt
description: Prepare Lithuanian monthly bookkeeping, FR0600 VAT reconciliation and incoming and outgoing i.SAF invoice working papers for an accountant. Includes employment and payroll guidance for Lithuania.
---

# Monthly accountant handoff for Lithuania

Verify the entity code, Lithuanian VAT number, legal form, registration dates, ordinary or small-business (SVS) scheme and assigned VAT period in VMI. Check the i.SAF period independently, including in a month when no FR0600 is due.

## Every monthly handoff

Confirm the selected team, legal entity, registration status, covered month and underlying book. Record the source of each answer, the book currency, accounting basis, last reconciled balance and date of extraction. If available, use `nessie_finance_ledger_get` for the period statement and retain its `bookId` and `throughSequence` when downloading the CSV or JSON. Ask for the missing book or statement if coverage is incomplete.

Give the accountant the dated journal, account balances and source index. For each entry carry its ID, posting and transaction dates, account, debit and credit, currency, amount, description and voucher reference. Link invoices, credits, bank or till statements and supporting documents by ID. Reconcile opening balances plus movements to closing balances, match cash to statements and explain differences. A structured export can omit original evidence. Record where the accountant can retrieve it and which files are missing.

## Lithuanian working papers

| Include when | Fields and evidence to give the accountant |
| --- | --- |
| Every month | Source-document number and date, parties, event date, description, unit/quantity if relevant, EUR amount, debit/credit accounts and link to the general ledger (didžioji knyga). Reconcile receipts, payables, invoice balances and cash. Retain both amounts, rate source and date for foreign currency. |
| Ordinary VAT registration | FR0600 reconciliation of sales by taxable category/rate, exempt or zero-rated supplies, acquisitions, import/reverse-charge VAT and deductible input VAT. Link values to invoice lines, customs decisions or other adjustments. General VAT is 21%. From 1 January 2026 the reduced rates are 12% and 5% for qualifying supplies. Preserve the original tax point on credits for earlier supplies. |
| i.SAF register obligation | Prepare separate issued and received registers. Carry seller/buyer registration numbers, country and VAT IDs where applicable, invoice serial/number, invoice type and issue date, relevant receipt, registration or tax point date, VMI tax classification, taxable base, rate and VAT per tax category in EUR. Distinguish unsupported or unavailable codes. Compare with FR0600 and explain differences such as imports or transactions outside the register. |
| Qualifying intra-EU supplies | Prepare FR0564 by reporting month, partner Member State/VAT ID, goods, services or triangulation amount as applicable. Keep the invoice and transport or service evidence. |
| Correction | Preserve the original, credit/debit document or adjusting posting, linked identifier, date, reason and affected register period. Compare revised i.SAF and any accepted FR0600 independently. Correcting i.SAF does not establish that a filed return was amended. |

Follow the Financial Accounting Act and applicable records schedule. Keep issued and received VAT invoices for ten years from issue. The records schedule lists ten years for financial accounting registers. Check the separate retention class and clock for payroll and other documents. [Financial Accounting Act IX-574](https://e-seimas.lrs.lt/portal/legalAct/lt/TAD/TAIS.154657/asr) · [Official retention schedule](https://e-tar.lt/rs/actualedition/TAR.11379DB2A362/rZkJePVNLm/) · [VMI VAT invoice guidance](https://www.vmi.lt/evmi/documents/20142/737112/Leidinys_PVM_saskaitos_fakturos.pdf/) · [VAT rates and effective dates](https://www.vmi.lt/evmi/pvm-tarifai?lang=en)

## Separate register, return and EU deadlines

For ordinary VAT-registered legal persons i.SAF generally covers each calendar month and is due through i.MAS by the next month's 20th. Natural persons follow their assigned monthly or half-year period. Check VMI's empty-register requirement when no reportable invoices exist. Keep the period-specific register status and reconcile each register back to source totals. VMI's classification and XML specification apply to official imports. The monthly handoff is a working paper. [VMI register periods](https://www.vmi.lt/evmi/i.saf-registru-teikimo-terminai) · [VMI register submission and correction](https://www.vmi.lt/evmi/duomenu-teikimas-tikslinimas)

Ordinary FR0600 in EDS and the VAT payment are normally due by the following month's 25th after the tax period. Legal persons generally report monthly. Eligible legal persons with revenue below EUR 300,000 and without disqualifying EU acquisitions can request quarterly filing. Natural persons generally report half-yearly unless assigned monthly. For qualifying EU supplies FR0564 is due by the 25th after the transaction month. Under the local SVS scheme in force from 1 May 2025, check event-based PVM101 and any FR0564 duty. SVS participants have no i.SAF register filing duty. For a tax authority request check i.SAF-T scope and schema separately. [VMI ordinary and SVS obligations](https://www.vmi.lt/evmi/pagrindines-prievoles-tapus-pvm-moketoju) · [FR0600 and i.SAF cross-checks](https://www.vmi.lt/evmi/aktualus-klausimai-del-pvm-deklaracijos-fr0600-vertinimo) · [VMI SAF-T](https://www.vmi.lt/evmi/saf-t1)

## Delivery

Give the accountant the month, reconciled totals, outstanding differences and open questions with their source IDs. Mark each applicable part as evidenced or incomplete. Record why an inapplicable part was excluded. An unknown registration, missing invoice or unavailable rate stays unresolved and never becomes zero. Cost centre, project and internal notes are optional unless the accountant requests them. Leave official filing and payment to the authorised filer. Record a submission as accepted only against its authority receipt.

Authority guidance checked 7 December 2026. Recheck the rules effective for the transaction and filing period.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

For 2026 rates, filings and thresholds, see [Commercial and corporate tax](commercial-tax.md) and [Personal tax and sole traders](personal-tax.md).
