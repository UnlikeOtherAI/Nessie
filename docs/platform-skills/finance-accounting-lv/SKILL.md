---
name: finance-accounting-lv
description: Prepare Latvian monthly accountant records and PVN schedules, including EDS annexes and budget-sector e-invoice evidence where applicable. Includes employment and payroll guidance for Latvia.
---

# Monthly accountant handoff for Latvia

Obtain the entity's registration number, VAT status and effective date from its VID registration. Distinguish ordinary VAT registration from the special small-business registration under section 139², which has a separate payment notification route for qualifying transactions.

## Every monthly handoff

Confirm the selected team, legal entity, registration status, covered month and underlying book. Record the source of each answer, the book currency, accounting basis, last reconciled balance and date of extraction. If available, use `nessie_finance_ledger_get` for the period statement and retain its `bookId` and `throughSequence` when downloading the CSV or JSON. Ask for the missing book or statement if coverage is incomplete.

Give the accountant the dated journal, account balances and source index. For each entry carry its ID, posting and transaction dates, account, debit and credit, currency, amount, description and voucher reference. Link invoices, credits, bank or till statements and supporting documents by ID. Reconcile opening balances plus movements to closing balances, match cash to statements and explain differences. A structured export can omit original evidence. Record where the accountant can retrieve it and which files are missing.

## Latvian working papers

| Include when | Fields and evidence to give the accountant |
| --- | --- |
| Every month | Source document type, date and number, parties, transaction description, quantity/value, chronological entry and systematic ledger accounts. Keep the source and correction trail. Use EUR for the registers. For foreign currency preserve original amount and the reference rate in effect at the start of the transaction day. Use the ECB rate where available and document the statutory alternative otherwise. |
| Ordinary VAT registration | Reconcile taxable value and output VAT by rate, exempt/zero-rated amounts, acquisition or reverse-charge VAT, deductible and blocked input tax to the PVN return. Use the supply date and statutory category. Latvia's standard rate is 21%, with 12% and 5% for specified categories. |
| PVN 1 reportable transactions | Classify Part I purchases/imports and specified recipient-accounted items, Part II eligible intra-EU acquisitions/services and Part III reportable supplies. Carry partner name and registration/VAT ID, document type, number/date, type of transaction, base and tax. Apply each part's grouping rules. In Part I the EUR 150 threshold is net per document for ordinary itemisation, with specified items reported individually even below it. Preserve invoice detail beneath aggregates. |
| Qualifying EU supplies | PVN 2 by Member State, customer VAT ID, transaction code and amount. Carry original period/line and corrected values for PVN 3 where the EU sales report needs correction. Obtain the invoice and movement or service evidence. |
| Budget-sector structured invoice in scope | Entity and recipient identifiers, invoice ID/date, exchanged structured original, delivery channel and VID submission status/date. Verify from the actual payload and submission acknowledgement. |
| Amendment | Link original posting and source, dated reason and corrected entry. For a filed return prepare the correction against the appropriate EDS period, capture changed annexes and preserve the previous receipt. |

Accounting registers, inventories and accounting organisation documents generally require ten years of storage. Other source documents require at least five years and sufficient time to trace transactions. Payroll and annual statements have separate periods. [Accounting Law §§7–11, 28](https://likumi.lv/ta/en/en/id/324249-accounting-law) · [VAT rates](https://www.vid.gov.lv/lv/pievienotas-vertibas-nodokla-likmes) · [Cabinet Regulation 40 on returns and annexes](https://likumi.lv/ta/id/254279-noteikumi-par-pievienotas-vertibas-nodokla-deklaracijam)

## VID filing and e-invoices

Ordinary VAT registration starts with six monthly periods. Monthly filing also applies above EUR 50,000 in taxable transactions in the preceding or current tax year, or for specified EU transactions such as qualifying intra-EU supplies and cross-border services. Other eligible ordinary filers report quarterly. Reconcile the three monthly handoffs when a quarter is due. File the period return and applicable annexes in EDS by the 20th after period-end and pay by the 23rd, checking the calendar for non-working days. Check correction limits and audit status when an earlier return changes. [VAT Law §§115–119](https://likumi.lv/ta/en/id/253451-value-added-tax-law) · [VID corrections](https://www.vid.gov.lv/lv/labojumi-un-precizejumi-0) · [Special VAT registration](https://www.vid.gov.lv/lv/ipasa-pvn-registracijas-kartiba-mazajiem-uznemumiem)

In 2026 identify transactions involving budget institutions subject to structured e-invoicing and VID data transmission. VID specifies transmission within five working days of issue for covered invoices. The general domestic business-to-business obligation is scheduled for 1 January 2028. Check the parties, transaction, exceptions and effective date before marking transmission due. [VID e-invoices and implementation dates](https://www.vid.gov.lv/lv/e-rekini)

## Delivery

Give the accountant the month, reconciled totals, outstanding differences and open questions with their source IDs. Mark each applicable part as evidenced or incomplete. Record why an inapplicable part was excluded. An unknown registration, missing invoice or unavailable rate stays unresolved and never becomes zero. Cost centre, project and internal notes are optional unless the accountant requests them. Leave official filing and payment to the authorised filer. Record a submission as accepted only against its authority receipt.

Authority guidance checked 7 December 2026. Recheck the rules effective for the transaction and filing period.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

For 2026 rates, filings and thresholds, see [Commercial and corporate tax](commercial-tax.md) and [Personal tax and sole traders](personal-tax.md).
