---
name: finance-accounting-it
description: Prepare an Italian accountant’s monthly close from the applicable books, VAT registers, SdI invoice outcomes and settlement evidence. Includes employment and payroll guidance for Italy.
---

# Italy · monthly accountant handoff

Record the entity, codice fiscale, partita IVA, accounting regime, VAT settlement frequency, business activities and month. Establish whether ordinary, simplified or forfettario rules apply before requesting registers. Deliver the accountant’s reconciliation and exception list. Invoice delivery, legal preservation, LIPE reporting and F24 payment are separate processes.

| Working paper | When to include | Fields and evidence |
| --- | --- | --- |
| Monthly reconciliation | Every pack | Posting date, source document, counterparty, account/category, transaction currency, EUR and FX basis. Reconcile cash, banks and open invoices to their statements and documents. |
| Commercial books | Entity subject to ordinary commercial bookkeeping | Libro giornale entry and debit/credit, ledger movement, closing trial balance, inventory book/asset reference where relevant. Use the applicable simplified records for eligible regimes. |
| VAT registers | Regime requires sales, purchases or retail receipts registers | Serial number and date, tax point, receipt/registration date, counterparty tax ID, taxable base, aliquota or natura code, VAT and deductible amount. Tie sales, purchases and applicable corrispettivi totals to source documents and settlement. |
| Electronic invoices | Transaction subject to Sistema di Interscambio (SdI) | Original invoice XML, tipo documento, invoice number, sender/recipient IDs, IdSdI and notification of delivery, inability to deliver or rejection. Reconcile to VAT books. A scarto needs prompt correction and retransmission. |
| Adjustments and special transactions | Credit/debit, cross-border, reverse charge, split payment or withholding applies | Original invoice reference, reason, adjustment type and amount, relevant integration document or customs entry, VAT treatment and payment evidence. For a decrease to an issued invoice link the applicable nota di credito (e.g. TD04). |
| Settlement | Periodic IVA settlement applies | Opening credit, output VAT, deductible input, adjustments, carried credit, amount due and matching F24 receipt if paid. Show which month or quarter is affected. |

Under Civil Code articles 2214 and 2220, covered entrepreneurs keep the journal and inventory book and retain accounting records for ten years after the last entry. Preserve invoices and correspondence and check longer periods for outstanding assessments. Electronic invoices issued and received require compliant electronic preservation under DPR 633/1972 article 39. Ask for the conservation provider or archive evidence alongside XML. A readable PDF covers only the human review copy. [Civil Code](https://www.normattiva.it/eli/id/1942/04/04/042U0262/CONSOLIDATED/20260614) · [Tax Agency preservation guidance](https://agenziaentrate.gov.it/portale/web/guest/aree-tematiche/fatturazione-elettronica/guida-fatturazione-elettronica/come-predisporre-inviare-ricevere-fe/come-si-conservano-fe)

Domestic e-invoicing through SdI began broadly in 2019. Determine scope for the period, customer and sector, particularly healthcare supplies to individuals. For an ordinary immediate invoice, check the 12-day issuance clock from the transaction. Deferred invoices and foreign integrations have their own rules. Flag overdue or rejected invoices as soon as found. [Tax Agency invoice types and timing](https://www.agenziaentrate.gov.it/portale/documents/20143/451259/Guida_compilazione-FE-Esterometro-V_1.9_2024-03-05.pdf) · [Agency invoice and correction FAQ](https://assistenzafe.agenziaentrate.gov.it/FatturazioneUIKIT/fatture-e-corrispettiviassistenza-on-line-9.html)

Monthly IVA payment is generally due on the 16th of the next month. Quarterly settlements have a different calendar, with special Q4 rules. In-scope LIPE communications aggregate settlement data quarterly even for monthly payers. Verify the actual calendar day, holidays, exemptions and annual-return option for Q4. For example, the Agency lists 30 September 2026 for Q2 LIPE. If an already reported settlement changes, show the original LIPE receipt, revised figures and affected annual return to the accountant for the applicable correction. [Agency payment calendar](https://www1.agenziaentrate.gov.it/servizi/scadenzario/main.php?chi=10&come=507&cosa=11100&entroil=16-09-2025&op=4&vista=0) · [Q2 LIPE notice](https://www1.agenziaentrate.gov.it/servizi/scadenzario/main.php/main.php?chi=1595&come=554&cosa=11746&entroil=30-09-2026&op=4)

If the regime, tax code or receipt is missing, label the affected subtotal provisional. Request the regime election, original XML, SdI response or F24 receipt from its owner, with the first affected deadline.

## Exported working papers

The package includes `it-sdi-document-matching.json` and `it-variation-note-links.csv`. Match issued invoices and credits to original XML using number, date, tax ID and total. Obtain the actual IdSdI, document type, delivery state and conservation receipt from the provider.

Authority guidance reviewed 7 December 2026. Recheck the rules for the period being prepared.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

For 2026 rates, filings and thresholds, see [Commercial and corporate tax](commercial-tax.md) and [Personal tax and sole traders](personal-tax.md).
