---
name: finance-accounting-pl
description: Prepare Polish accounting records and reconcile JPK_V7 sales and purchases to KSeF invoices, including quarterly filers and the 2026 phase-in. Includes employment and payroll guidance for Poland.
---

# Poland · monthly accountant handoff

Record the entity, NIP, month, book type, active VAT status, filing period and KSeF scope. Keep three decisions separate: which books the accountant needs, which invoices pass through KSeF and which JPK information is due. Obtain the practice's import layout for the working papers.

## Working papers to export

| Part | Include when | Fields and evidence |
| --- | --- | --- |
| Close index | Every handoff | NIP if assigned, period, ledger regime, invoice sources and counts, missing source ranges, bank statement coverage, unreconciled items, accountant cutoff and archive references. |
| Books and assets | According to income-tax and accounting regime | For full books supply Polish-language PLN journal, general/subledger accounts, trial balance and voucher IDs. For PKPiR supply the relevant revenue/expense columns, for a lump-sum regime its revenue record by rate. Add asset additions, disposals and depreciation where applicable. Preserve fields required for the entity's annual JPK_PD cohort. [Accounting Act arts. 9, 13, 74](https://eli.gov.pl/api/acts/DU/2026/522/text.pdf#page=18) · [Annual JPK_PD coverage](https://podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_pd/pytania-i-odpowiedzi-jpk_pd) |
| VAT register | Active VAT taxpayer in JPK_V7 scope | Export sales and purchases with NIP where assigned, actual invoice number, issue/supply/receipt dates, PLN base and VAT by rate, deductible VAT, JPK box, applicable GTU/procedure/document codes and KSeF reference or applicable OFF/BFK/DI marker. Retain original currency, rate source and conversion date on FX rows. Check the tax point and any earlier invoice date for the NBP or permitted alternative rate. [Current JPK schemas](https://podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_vat-z-deklaracja/pliki-do-pobrania) · [VAT records and corrections](https://podatki.gov.pl/media/wgbkrejs/broszura-jpk_vat-z-deklaracj%C4%85-od-1-lutego-2026-r.pdf#page=12) · [Currency conversion](https://podatki.gov.pl/media/eulinfzg/przewodnik-podatkowy-inwestora-podatek-vat.pdf#page=30) |
| KSeF invoice reconciliation | Covered issued or received structured invoices | Keep original FA(3) XML, supplier invoice number, KSeF ID, issue/receipt timestamps and platform acknowledgement where available. Match purchases as well as sales. For an offline or outage invoice retain mode, issue/delivery evidence, upload deadline and final acceptance. For an excluded transaction keep the actual source and reason. [KSeF scope](https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/zakres-obowiazkowego-ksef/) · [FA(3)](https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/faktura-ustrukturyzowana-i-struktura-logiczna-fa/) · [JPK references](https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/numer-ksef-i-zbiorczy-identyfikator/) |
| Correction | Credit, debit, cancelled transaction or filing error | Preserve original and correcting invoice identifiers, both KSeF numbers where available, adjustment reason, signed changes and applicable period. For a JPK register correction prepare the complete corrected register section. Include the declaration section when affected. Keep the earlier submission and official receipt (UPO). [Ministry correction examples](https://podatki.gov.pl/media/wgbkrejs/broszura-jpk_vat-z-deklaracj%C4%85-od-1-lutego-2026-r.pdf#page=12) |
| EU transactions | Reportable intra-EU transactions | Keep country and VAT IDs, transaction type, amounts and delivery evidence for separate VAT-UE review. Record any OSS sales separately so the accountant can reconcile their treatment. [Ministry VAT guidance](https://podatki.gov.pl/podatki-firmowe/vat/informacje-podstawowe) |

## Calendar and transitions

JPK_V7 is an electronic VAT filing. An in-scope monthly filer sends JPK_V7M by the 25th of the next month, subject to the working-day rule. A quarterly filer sends JPK_V7K **every month**: register only for months one and two, then month three's register plus the declaration for the quarter. Apply version (3) for periods from February 2026. Keep the period-specific schema for historical corrections. JPK_PD follows the income-tax year and phased taxpayer/book-type coverage. Check the annual obligation separately. [VAT calendar](https://podatki.gov.pl/podatki-firmowe/vat/informacje-podstawowe) · [Quarterly XML content](https://podatki.gov.pl/media/wgbkrejs/broszura-jpk_vat-z-deklaracj%C4%85-od-1-lutego-2026-r.pdf#page=4) · [Schema versions](https://podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_vat-z-deklaracja/pliki-do-pobrania) · [JPK_PD schedule](https://podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_pd/pytania-i-odpowiedzi-jpk_pd)

KSeF receipt started on 1 February 2026 for covered buyers. Issuance started that day for taxpayers with over PLN 200 million of VAT-inclusive 2024 sales, and on 1 April for other covered issuers. Through 31 December 2026 check the PLN 10,000 monthly gross limit for invoices issued outside KSeF under the small-volume transition. Classify consumer sales and foreign businesses by actual statutory scope, including participation of a Polish fixed establishment. Retain supporting turnover and establishment evidence for an exception. [Ministry scope and dates](https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/zakres-obowiazkowego-ksef/)

Accounting books and ordinary vouchers generally have a five-year accounting retention period measured from the beginning of the following year. Check longer or differently measured categories and the tax limitation period. KSeF stores structured invoices for ten years from the end of the issue year. If the tax limitation period still runs afterward, retain the invoice outside KSeF. Archive non-KSeF evidence separately. [Accounting Act arts. 73–74](https://eli.gov.pl/api/acts/DU/2026/522/text.pdf#page=76) · [KSeF retention example](https://ksef.podatki.gov.pl/media/qzlha3vx/podrecznik-ksef-20-cz-ii-wystawianie-i-otrzymywanie-faktur-w-ksef-20260209.pdf#page=100)

**Reviewed 7 December 2026.** If a KSeF number is missing, identify the channel, exception or outstanding upload. Leave the JPK marker unresolved until supported. A spreadsheet or FA(3) invoice is insufficient evidence of a JPK filing. Record the exact period and UPO only when supplied.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
