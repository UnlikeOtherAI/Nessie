---
name: finance-accounting-pt
description: Prepare Portuguese monthly accounts and e-Fatura evidence, distinguishing issued-document communication, periodic IVA and accounting SAF-T (PT). Includes employment and payroll guidance for Portugal.
---

# Prepare monthly accounts for Portugal

Identify the NIF, Portuguese establishment and invoicing rules, tax region (mainland, Madeira or Azores), VAT scheme, assigned period and invoicing software. The early deadline for communicating issued documents can fall before the accountant finishes the books. Rules checked 7 December 2026.

## Assemble the working papers

- **Every pack.** Supply ledger or cashbook, bank reconciliation, sales, supplier purchases, open items and originals. Link dated entries to sequentially numbered source documents and any credit/debit notes. Capture NIFs as shown, issue and supply dates, type, series/number, net base per rate, VAT, gross, exemption reason if applicable, and tax region. Reconcile book, invoice series and missing documents. Keep VAT records and supporting material for the ten subsequent calendar years. For article 51 capital-goods records count from the last applicable adjustment. [CIVA articles 36](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva36.aspx), [44](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva44.aspx) and [52](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva52.aspx)
- **Issuer within Portuguese invoicing/reporting scope.** Include ATCUD, document status, source/rectified document, buyer NIF as required, program certificate where applicable and reason for non-taxation. Preserve the issued original, including required QR code where produced by certified software. Reconcile issuer records to e-Fatura accepted documents, adjustments, rejections and any missing series. Never invent an ATCUD or reconstruct a missing signed record from a scan. AT instructs issuers to communicate documents as issued even if the ATCUD is missing. [AT e-Fatura fields](https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00978.aspx), [ATCUD scope](https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/questoes_frequentes/pages/faqs-00594.aspx) and [QR code rules](https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/questoes_frequentes/pages/faqs-00084.aspx)
- **Foreign currency.** Retain invoice currency, original gross, euro base/tax, conversion rate, date and source. Article 16 allows the tax-point rate or the first working day of that month under its prescribed rate sources. In SAF-T (PT), CurrencyCode is EUR. Foreign SourceDocuments also carry the source ISO currency and gross total in that currency. [CIVA article 16](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva16.aspx) and [AT technical FAQ](https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/questoes_frequentes/pages/faqs-00082.aspx)
- **Periodic VAT filer.** Split output VAT by region, base and rate, input VAT by deductible category, EU acquisitions/imports and reverse charges, plus corrections. Identify each supporting invoice/customs entry and allocation. Flag amounts without evidence of entitlement. Reconcile the draft declaração periódica to the tax accounts and compare issued documents to e-Fatura. Review cash-regime receipts where applicable. [CIVA accounting](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva44.aspx) and [AT issuer instructions](https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00978.aspx)

## Close, communicate and correct

Under the ordinary rule for documents issued from 1 January 2023, in-scope issuers communicate invoice data to AT by the 5th of the following month. Check the current calendar and any no-invoicing communication for a nil month. Web service, Portal das Finanças entry and the specified multidocument file based on invoicing SAF-T (PT) are routes. The file route requires version 1.04_01 for the applicable documents. Portal-issued invoices are already communicated. Preserve the AT receipt/status. The accounting SAF-T used for IES/DA is a different file and obligation: the 2026 Budget sets that submission for periods from 2027, delivered from 2028. Recheck later legislation for the year concerned. [AT routes and version](https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00978.aspx) and [Budget Law 73-A/2025](https://diariodarepublica.pt/dr/detalhe/lei/73-a-2025-993270096)

VAT returns generally follow calendar months where prior-year turnover is at least €650,000, otherwise quarters, subject to elections and statutory exclusions. Use the taxpayer’s registration, including the January 2027 transition for affected fuel suppliers. Ordinary electronic filing is by the 20th and payment by the 25th of the second following month. For June or Q2 those deadlines move to 20 and 25 September respectively, subject to the calendar. Keep submission and payment evidence separate from the working pack. [CIVA filing](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva41.aspx), [payment](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva27.aspx) and [fuel transition](https://diariodarepublica.pt/dr/detalhe/lei/65-2026-1191346238)

For an invoice error issue or obtain a separately numbered corrective document linked to the original and communicate it on the issuer’s normal route. Retain the reason, corrected amounts, affected period and, for a downward tax adjustment in the supplier’s favour, evidence of the buyer's acknowledgement or reimbursement. A buyer that already deducted the original VAT must correct by the end of the tax period following receipt in the circumstances of article 78(4). Have the accountant select the appropriate adjustment or replacement return for filed-period errors. [CIVA article 78](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva78.aspx) and [AT correction reporting](https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00978.aspx)

## Review the exported evidence

Use `pt-efatura-issued-document-review.json` and `pt-efatura-rectifying-document-review.json` to match invoice and credit values against e-Fatura. Obtain ATCUD, series validation, tax region, certificate and transmission status from the original/AT if absent. For a month without any reportable documents the issuer normally communicates nil. The Portal-only exception requires exclusive use of its issuance facility and no active series validation codes. [AT nil-month guidance](https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00993.aspx)

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
