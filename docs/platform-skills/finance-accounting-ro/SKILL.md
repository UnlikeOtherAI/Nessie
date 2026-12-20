---
name: finance-accounting-ro
description: Prepare the Romanian monthly accountant handoff with the trial balance, VAT reconciliation and applicable RO e-Factura and D406 evidence. Includes employment and payroll guidance for Romania.
---

# Romania · monthly accountant handoff

Identify the entity and CUI/CIF, accounting basis, financial year, VAT registration and fiscal period, SAF-T cohort and e-Factura scope. Use Romanian descriptions and RON book amounts while retaining foreign-currency values and the exchange-rate date and source. Under Accounting Law 82/1991 as amended by OUG 138/2024, the trial balance is prepared monthly for covered books. [ANAF on the monthly trial balance](https://static.anaf.ro/static/3/Cluj/20250130125754_cj_modif_l82_30ian2025.pdf)

| Working paper | When to include | Fields and evidence |
| --- | --- | --- |
| Monthly books | Every pack under double-entry rules | Balanța de verificare with opening, debit/credit movements and closing by account. Tie Registrul-jurnal to Cartea mare, bank statements and cash book. Link Registrul-inventar and asset/stock movements when relevant. For a single-entry entity request its prescribed receipts/payments and inventory records. |
| VAT control | VAT-registered entity | Sales/purchase journal row, counterparty tax ID, invoice series/number, supply date, VAT code/rate, base, VAT, deductible share, adjustment and D300 reporting period. Link invoices, import entries and exempt-supply evidence. |
| Domestic and EU schedules | Reportable domestic or intra-EU transactions or assigned declaration | Domestic D394 categories and partner IDs, EU D390 partner VAT IDs, Member State and transaction category. Retain VAT checks and goods movement evidence. |
| RO e-Factura | Transaction and entity within the applicable B2B, B2G or B2C scope | Source XML, buyer/seller IDs, issue date and statutory invoice deadline, upload index, response, Ministry-sealed XML or rejection and linked correction. Match the accepted version to the journal. |
| D406 | Entity in SAF-T scope under Order 1783/2021 as amended | Schema/version, period, GL accounts, tax codes, customers/suppliers, journal entries, document IDs and source-document mappings. For the annual assets section obtain the asset register. For stocks capture the authority’s request and due date. |
| Filed-period corrections | Issued invoice, submitted return or electronic submission affected | Original number or receipt, reason, corrected amounts, VAT delta, statutory period and route selected by the accountant. Retain both versions and the resulting receipt. |

D300 is generally due by the 25th after the month or quarter. Verify approved exceptions, special December due dates and the tax calendar. A taxable intra-EU goods acquisition can move a quarterly filer to monthly and split the period. When applicable, D390 follows the transaction month (25th) and D394 the registered reporting period (normally the 30th of the next month, or its last day if shorter). D300 adjustments can require a regularisation line or the material-error procedure. Keep the accountant’s classification and supporting application. [D300 instructions](https://static.anaf.ro/static/10/Anaf/formulare/D300_OPANAF_174_2026.pdf) · [Acquisition period changes](https://static.anaf.ro/static/10/Brasov/Brasov/TVA_AIC_2026.pdf) · [ANAF reporting guide](https://static.anaf.ro/static/10/Iasi/material_informativ_23-11-2026.pdf#page=62) · [Material-error order](https://static.anaf.ro/static/10/Anaf/legislatie/OPANAF_3604_2015.pdf)

From 1 January 2026 the ordinary in-scope e-Factura transmission limit is five working days from issue, capped at five working days after the statutory issuance deadline. Flag outstanding transmissions immediately. Small taxpayers entered the D406 rollout on 1 January 2025, subject to exclusions. Regular D406 data is due by the last calendar day of the month following the applicable month or quarter. Assets follow the annual financial statement deadline and stock data is on request. A spreadsheet handoff supplies working evidence. The official D406 requires ANAF’s applicable XML schema and validation/submission process. [e-Factura timing](https://static.anaf.ro/static/3/Galati/20260202132103_termen%20transmitere%20factura%20electronica.pdf) · [D406 calendar](https://static.anaf.ro/static/3/Cluj/20250627121421_cj_saft_27iun2025pdf.pdf) · [Schema and validator](https://static.anaf.ro/static/10/Anaf/Informatii_R/saf_t.htm)

Keep mandatory accounting registers and supporting records, including payroll sheets, for five years from 1 July of the year after the financial year in which they were drawn up. Check document-specific longer rules and active proceedings. Finish with ledger-to-journal differences, missing XML or transport evidence and any unconfirmed fiscal period, giving the responsible person and next affected deadline. [Finance Ministry Order 1447/2023](https://static.anaf.ro/static/10/Anaf/legislatie/OMF_1447_2023.pdf)

## Exported working papers

The package includes `ro-balanta-de-verificare-working-paper.csv` and `ro-efactura-document-matching.json`. Compare the trial balance’s period movements and closing debits and credits with the local books. Match invoice rows to e-Factura by number, date and tax ID. Obtain the actual sealed XML, upload index and ANAF receipt.

Authority guidance reviewed 7 December 2026. Recheck the rules for the period being prepared.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
