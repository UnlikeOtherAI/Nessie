---
name: finance-accounting-be
description: Prepare Belgian monthly journals and VAT grids, preserving domestic structured B2B invoices and evidence for Intervat corrections. Includes employment and payroll guidance for Belgium.
---

# Prepare monthly accounts for Belgium

Confirm enterprise and VAT numbers, establishment, VAT regime, filing frequency, customer type and supply country. Record whether a specific Article 44 exemption or other exclusion applies. Rules checked 7 December 2026.

## Assemble the working papers

- **Every pack.** Supply the month’s purchases, sales, cash and bank movements, debit/credit balances and source index. Link each accounting entry to its numbered invoice, receipt, credit note or other dated evidence. Reconcile each bank statement and retain a list of unmatched entries and missing originals.
- **Periodic VAT filer.** Keep separate incoming and outgoing invoice registers and, for relevant sales without invoices, the daily receipts journal by establishment. Record book sequence, invoice number and dates, parties/VAT IDs, description, net by rate, VAT due, deductible VAT, gross, account and credit-note reference. Carry local VAT grid assignments, including purchase categories, reverse charge, intra-Community movements and adjustments where relevant. For foreign currency preserve source values, rate/date and the total VAT due or adjusted in euros where Belgian invoicing rules apply. Tie grids to the VAT control accounts. [Royal Decree No. 1, articles 5 and 14–16](https://www.ejustice.just.fgov.be/eli/arrete/1992/12/29/1992003823/justel) and [Intervat return](https://finances.belgium.be/fr/E-services/Intervat/comment-utiliser-intervat/deposer-declaration-periodique)
- **Domestic B2B in scope.** Since 1 January 2026 most transactions between established Belgian VAT taxpayers require structured invoices. Peppol BIS UBL over Peppol is the default. An agreed alternative must meet the European standard and permitted syntax. Preserve source XML, invoice/credit-note relationship, recipient ID, delivery evidence and readable rendering. Treat a PDF preview as a companion. Small-business VAT exemption alone does not remove the obligation. Check Article 44 exempt operations, exclusively exempt businesses, non-established parties, sector exceptions and B2G contract rules separately. B2C sales fall outside the B2B sending rule. The structured exchange goes to the trading partner. The periodic VAT declaration has its own destination. [Official scope](https://efacture.belgium.be/fr/article/pour-qui-la-facturation-electronique-deviendra-t-elle-obligatoire), [statutory format](https://www.ejustice.just.fgov.be/eli/arrete/1992/12/29/1992003823/justel) and [credit notes](https://efacture.belgium.be/fr/FAQ/questions-specifiques-sur-la-facturation-electronique)
- **Retention category.** FPS Finance’s guidance dated 8 April 2026 gives seven years for invoice originals/copies from 1 January following issue. Record extended 15- or 25-year cases for immovable investment goods or qualifying property leases subject to VAT adjustments. Archive readable, complete invoices and their provenance. [Federal invoice archive guidance](https://efacture.belgium.be/fr/article/comment-conserver-des-factures-recues-la-facturation-electronique)

## Close and correct the period

Use the assigned period. Monthly returns and payments normally fall due on the 20th of the next month. Eligible quarterly filers have until the 25th after quarter-end since 1 January 2025. Quarterly eligibility generally requires annual turnover no higher than €2.5m, with a €250,000 sublimit for specified goods and additional rules for EU supplies. Check the current calendar for holidays and extensions. Deliver grid totals and attachments for review. A filing through Intervat needs the authorised filer and its acknowledgement. [Royal Decree No. 1, article 18](https://www.ejustice.just.fgov.be/eli/arrete/1992/12/29/1992003823/justel), [return deadlines](https://finances.belgium.be/sites/default/files/downloads/nouvelle-chaine-tva-20250131.pdf#page=4) and [Intervat](https://finances.belgium.be/fr/E-services/Intervat/comment-utiliser-intervat/deposer-declaration-periodique)

If an invoice changes, preserve the original and associate the correction with it. A credit note changing an original structured invoice follows its format. From 1 January 2025 a periodic corrective return cannot be filed after the statutory deadline. Put a qualifying material error discovered afterwards into the next return and distinguish it from an event requiring a corrective document. Record discovery date, affected grids, amount, reason, next period and accountant decision for other errors. [FPS Finance correction rules](https://finances.belgium.be/sites/default/files/downloads/nouvelle-chaine-tva-20250131.pdf#page=4) and [structured credit notes](https://efacture.belgium.be/fr/FAQ/questions-specifiques-sur-la-facturation-electronique)

## Review the exported evidence

Use `be-outgoing-invoice-register-review.json` for issued lines, `be-incoming-evidence-review.json` for receipt evidence and `be-structured-credit-links.csv` to identify the original of a credit. Confirm invoice-book sequence and actual input deductibility with the accountant. An evidence hash identifies a record but cannot supply missing Peppol XML or proof of delivery.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
