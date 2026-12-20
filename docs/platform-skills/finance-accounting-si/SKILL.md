---
name: finance-accounting-si
description: Prepare Slovenian books and reconcile the KIR and KPR electronic VAT records to DDV-O, including early RP-O deadlines and eDavki corrections. Includes employment and payroll guidance for Slovenia.
---

# Slovenia · monthly accountant handoff

Record the entity, Slovenian tax number, DDV identification, activity, book type and actual tax period. For a quarterly filer, show this month's movement and the quarter-to-date reconciliation. Keep the accountant's delivery date separate from the eDavki filing calendar.

## Working papers to export

| Part | Include when | Fields and evidence |
| --- | --- | --- |
| Close index | Every handoff | Entity, period, VAT status and frequency, book type, source coverage, bank/cash control totals, missing numbers and unresolved differences. Confirm whether the entity had activity. |
| Accounting records | According to entity type and tax method | A d.o.o. uses double entry. Export the journal, ledger and balances with voucher IDs. For an s.p. using eligible single-entry books, provide its records of income, costs and assets. A normiranec keeps the applicable tax records, including issued invoices, under its regime. Confirm VAT identification independently. [SPOT bookkeeping](https://spot.gov.si/sl/teme/vodenje-poslovnih-knjig) · [Entity comparison](https://spot.gov.si/sl/teme/primerjava-med-s-p-in-d-o-o) |
| KIR and KPR | Identified for Slovenian VAT for a period from 1 July 2025 | Build separate evidence for output VAT and deductions. Retain document number, invoice and supply dates, receipt date for purchases, party and VAT ID where applicable, EUR bases by treatment/rate, VAT charged and actually deducted, exemptions and reverse-charge rows. Reconcile each total to the corresponding DDV-O field. Keep invoices, credit notes and import evidence. [Finance Ministry notice](https://www.gov.si/novice/2025-05-05-pravocasna-priprava-na-predlozitev-evidence-obracunanega-ddv-in-evidence-odbitka-ddv/) · [eDavki record specifications](https://edavki.durs.si/EdavkiPortal/%5B1547210%5D/OpenPortal/Pages/Technicals/FormsXml.aspx) |
| FX and EU sales | Foreign currency or transactions reportable on RP-O | Keep source currency/amount, EUR base and VAT, rate, date and source. For ordinary non-import VAT conversion, use the applicable ECB reference rate published by Banka Slovenije at the tax point or substantiate an authorised alternative. Group RP-O transactions by customer VAT ID and retain dispatch/service evidence. [VAT Act art. 39](https://pisrs.si/Pis.web/pregledPredpisa?d-49687-s=2&id=ZAKO4701&print=1&tab=osnovni) · [Implementation rule](https://pisrs.si/Pis.web/pregledPredpisa?d-16544-p=2&d-49682-p=3&id=PRAV7542) · [SPOT VAT calendar](https://spot.gov.si/sl/teme/davek-na-dodano-vrednost-ddv) |
| Public buyer or private e-invoice | Public-budget user or actual structured invoice | Keep the issued structured original, recipient, delivery route and UJP acknowledgement if available. For 2026 distinguish public-budget-user exchange from the domestic business e-invoice mandate scheduled for 1 January 2028. [Treasury exchange](https://www.gov.si/teme/izmenjava-e-racunov-s-proracunskimi-uporabniki/) · [Domestic rollout](https://www.gov.si/novice/2025-10-23-drzavni-zbor-sprejel-zakon-o-izmenjavi-elektronskih-racunov-in-drugih-elektronskih-dokumentov/) |
| Correction | Credit note, rejected evidence or inconsistent filed records | Link the original and correction, signed amounts, reason, affected tax period, prior submission ID and eDavki result. If a submitted DDV-O differs from records already lodged, corrected records are due immediately and at latest within three working days of lodging the return. [VAT Act art. 85b](https://pisrs.si/Pis.web/pregledPredpisa?id=ZAKO9042) · [FURS reconciliation check](https://www.fu.gov.si/novica/preverjanje_oddaje_in_usklajenosti_evidenc_ddv-15997/) |

## Period, format and archive

New VAT identifications generally file monthly for the first 12 months. After that, check prior-year taxable turnover, RP-O obligations and other conditions for quarterly status under art. 89. DDV-O is normally due by the last working day of the next month, or the 20th if an EU recapitulative report is required. The electronic registers follow the applicable DDV-O deadline. If the registers arrive at least three working days early and a return has not already been filed, FURS can prepare a prefilled return. Inspect its status and amounts. [SPOT deadlines](https://spot.gov.si/sl/teme/davek-na-dodano-vrednost-ddv) · [VAT Act](https://pisrs.si/Pis.web/pregledPredpisa?d-49687-s=2&id=ZAKO4701&print=1&tab=osnovni) · [FURS prefill](https://www.gov.si/novice/2025-05-05-pravocasna-priprava-na-predlozitev-evidence-obracunanega-ddv-in-evidence-odbitka-ddv/)

Use the period's published KIR/KPR schema for XML or JSON. For the eDavki spreadsheet route the official converter makes a prescribed CSV, which must be zipped for import. A generic accountant CSV cannot stand in for that file. Preserve the submitted version, record ID and processing result. Inspect the mismatch fields if DDV-O and the accepted registers disagree. [eDavki technical schemas](https://edavki.durs.si/EdavkiPortal/%5B1547210%5D/OpenPortal/Pages/Technicals/FormsXml.aspx) · [Official CSV converter](https://edavki.durs.si/EdavkiPortal/OpenPortal/commonPages/documents/New_CSV_Prevajalnik.aspx) · [FURS status and mismatch instructions](https://www.fu.gov.si/fileadmin/Internet/Davki_in_druge_dajatve/Podrocja/Davek_na_dodano_vrednost/Opis/Navodila_za_vpogled_in_preverjanje_evidenc_obracunanega_DDV_in_odbitka_DDV_v_eDavkih.pdf#page=1)

Keep issued and received invoices for ten years after the end of the relevant year, or twenty years for real-estate invoices. Preserve the original evidence, readable content and transaction links throughout. [SPOT invoice retention](https://spot.gov.si/sl/teme/vodenje-poslovnih-knjig)

**Reviewed 7 December 2026.** Check the actual identification date, atypical VAT status and any special filing calendar before allocating a due date. Label missing purchase evidence, unconfirmed tax treatments or absent eDavki acknowledgements for the accountant's review.

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)
