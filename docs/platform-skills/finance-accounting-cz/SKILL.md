---
name: finance-accounting-cz
description: Prepare Czech bookkeeping and VAT evidence, including the control-statement XML, its separate reporting period and full-period corrections. Includes employment and payroll guidance for Czechia.
---

# Czechia · monthly accountant handoff

Identify the entity (IČO, DIČ if assigned), legal form, month, accounting method and VAT registration. Ask separately for the VAT return period and whether reportable Czech control-statement transactions occurred. Record the accountant's cutoff and any outstanding notice with its date of service.

## Working papers to export

| Part | Include when | Fields and evidence |
| --- | --- | --- |
| Close index | Every handoff | Entity, period, source coverage, accounting currency, bank and cash statement references, totals by source, unresolved differences and missing evidence. Confirm an empty month with the record owner. |
| Books or tax records | According to the entity's actual regime | For double entry export deník and hlavní kniha with entry ID, date, account pair, amount and voucher link, plus balances and open receivables/payables. For tax evidence supply income, expenses, assets and debts. If entitled to simple accounting, supply the cash journal, receivables/payables and supporting books. [Financial Administration accounting guidance](https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/ucetnictvi/obecne-informace) |
| Currency bridge | Books or invoices in another currency | Keep source currency and amounts, chosen accounting currency, CZK taxable base and VAT, FX date, rate and source. From 1 January 2024 eligible entities may adopt EUR, USD or GBP as their functional accounting currency. Czech VAT control amounts are reported in CZK. [Accounting currency guidance](https://financnisprava.gov.cz/cs/dane/danove-tiskopisy/upozorneni-k-tiskopisum/dan-z-prijmu-pravnickych-osob/upozorneni-k-tiskopisum-2024) · [Control form instructions](https://www.e-sbirka.cz/sbr-cache/souborove-dokumenty/787855/ORIGINAL/STAHNI/sbcr2023c060z0112u004#page=1) |
| VAT and kontrolní hlášení | VAT payer with reportable domestic transactions | Export sales and purchases separately with partner DIČ where required, supplier's exact document number, date tax arose (DUZP/DPPD as applicable), rate, base, tax, deductible share, reverse-charge classification and KH section. Preserve leading zeros. Reconcile detailed and aggregated sections to the return and source invoices. Apply the section rules, including the CZK 10,000 gross boundary where relevant. [Authority examples](https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-dph/caste-dotazy-a-odpovedi) · [KH XML structure](https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-dph/struktura-pro-podani-kontrolniho-hlaseni-xml) |
| EU supplies or public contract | Qualifying intra-EU transaction or public e-invoice | For souhrnné hlášení retain destination VAT ID, transaction code, value and transport/service evidence. For a public buyer retain the original structured invoice and delivery record when used. Check the procuring body's requirements. [EU statement](https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/informace-stanoviska-a-sdeleni/souhrnna-hlaseni/podavani-souhrnneho-hlaseni-od-roku-2010-a-dale) · [Public e-invoice framework](https://mf.gov.cz/cs/dane-a-ucetnictvi/elektronicka-fakturace/pravni-ramce) |
| Correction | Source document, claim or previously filed KH changes | Link original and correcting document numbers, original and revised values, discovery date, affected period and prior filing receipt. Flag the effect separately on the VAT return and KH. [KH deadlines](https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-DPH/kdy) · [Full-period correction](https://financnisprava.gov.cz/assets/cs/prilohy/d-seznam-dani/predbezne-informace-k-vyplneni-kontrolniho-hlaseni.pdf#page=4) |

## Calendar, corrections and archive

The VAT return is generally due within 25 days after the taxable period. Monthly is the default. From 2025, prior-year domestic turnover up to CZK 15 million is one condition for electing a quarter. Confirm the election and remaining eligibility conditions. For reportable transactions, a legal person submits KH monthly even when its return is quarterly. A natural person follows their return period. Keep month-level records in either case. Use the prescribed electronic KH structure. [VAT return service](https://portal.gov.cz/sluzby-vs/danove-priznani-k-dani-z-pridane-hodnoty-S4205) · [Quarterly election](https://financnisprava.gov.cz/assets/cs/prilohy/d-seznam-dani/82973_Souhrnna-informace-k-novele-DPH-2025.pdf#page=3) · [KH timing](https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-DPH/kdy) · [XML definition](https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-dph/struktura-pro-podani-kontrolniho-hlaseni-xml)

Before the deadline, prepare an *opravné* replacement if needed. After the deadline, discovering incomplete or incorrect KH data normally starts five working days for a *následné* KH. Rebuild the complete period with corrections. Handle a formal authority notice against its own deadline. Keep the prior version and acknowledgements. [Financial Administration deadlines](https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-DPH/kdy) · [KH correction instructions](https://financnisprava.gov.cz/assets/cs/prilohy/d-seznam-dani/predbezne-informace-k-vyplneni-kontrolniho-hlaseni.pdf#page=4)

Keep VAT documents ten years from the end of the taxable period of the supply. Accounting documents, books and inventories generally have a five-year period from accounting period end, financial statements and annual reports ten. Apply the longer applicable term and preserve the original electronic document and its audit trail. [VAT invoicing guidance](https://financnisprava.gov.cz/assets/cs/prilohy/d-seznam-dani/2013_Informace_GFR_k_fakturaci.PDF#page=12) · [Accounting retention](https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/ucetnictvi/obecne-informace)

**Reviewed 7 December 2026.** An unidentified registration, unresolved reverse charge, missing supplier document ID or disputed tax date belongs on the exception list. Give the accountant a readable reconciliation and any source-system XML labelled with the period and version. A prepared export conveys no filing status.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
