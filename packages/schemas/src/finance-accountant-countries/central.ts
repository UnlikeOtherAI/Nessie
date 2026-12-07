// These schedules contain internal accounting evidence. The named filings require the authority's own format.
export const centralAccountantProfiles = [
  {
    country: 'AT',
    review: [
      {
        id: 'books',
        appliesWhen: 'Every Austrian close, using the entity’s documented bookkeeping method.',
        records: 'Reconcile journal and Hauptbuch to balances for double entry, or receipts and disbursements to cash and bank for Einnahmen-Ausgaben-Rechnung. Obtain vouchers, private-use splits and missing accounts from the bookkeeper.',
        authorityUrl: 'https://www.usp.gv.at/themen/steuern-finanzen/steuerliche-gewinnermittlung/weitere-informationen-zur-steuerlichen-gewinnermittlung/betriebliches-rechnungswesen/buchfuehrungspflicht-und-buchfuehrung.html',
      },
      {
        id: 'uva',
        appliesWhen: 'VAT-accountable transactions occur or a UVA is due for the period.',
        records: 'Reconcile EUR base, rate, output tax and deductible input tax to UVA boxes. Obtain supply/payment dates, tax basis and elections. Check prior-year turnover above EUR 100,000 for monthly filing, above EUR 55,000 through EUR 100,000 for quarterly. Check exceptions below that range. Usual deadline is the 15th of the second following month.',
        authorityUrl: 'https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/weitere-informationen-zur-umsatzsteuer/entstehen-der-steuerschuld-und-pflichten/umsatzsteuervoranmeldung.html',
      },
      {
        id: 'foreign-currency',
        appliesWhen: 'A supply is invoiced in a currency other than EUR.',
        records: 'Match the original amount to the § 20(6) VAT conversion. Obtain the tax-point date and BMF, ECB or documented daily rate evidence. A cash movement conversion alone does not establish the VAT rate.',
        authorityUrl: 'https://ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Anlage=&Artikel=&FassungVom=2026-10-12&Gesetzesnummer=10004873&Paragraf=20&Uebergangsrecht=',
      },
      {
        id: 'eu-recap',
        appliesWhen: 'The entity makes qualifying intra-EU supplies or services.',
        records: 'Group by customer UID and supply type. Obtain evidence of movement or service and the ZM acknowledgement if filed. The ZM is due by the end of the following month.',
        authorityUrl: 'https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/weitere-informationen-zur-umsatzsteuer/umsaetze-mit-auslandsbezug/zusammenfassende-meldung-zm.html',
      },
      {
        id: 'federal-invoice',
        appliesWhen: 'A covered supply is made to an Austrian federal department.',
        records: 'Obtain the structured original, contract/order reference and actual transmission response. Check the technical exception for foreign contractors.',
        authorityUrl: 'https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/weitere-informationen-zur-umsatzsteuer/vorsteuerabzug-und-rechnung/e-rechnung-an-die-oeffentliche-verwaltung.html',
      },
      {
        id: 'retain-and-correct',
        appliesWhen: 'Every archive, including later adjustments.',
        records: 'Retain linked records generally seven years from the relevant year end, longer for property or pending proceedings. Link corrective vouchers to the originals and show both periods.',
        authorityUrl: 'https://www.usp.gv.at/themen/steuern-finanzen/steuerliche-gewinnermittlung/weitere-informationen-zur-steuerlichen-gewinnermittlung/betriebliches-rechnungswesen/aufbewahrungspflicht.html',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'at-uva-sales-evidence.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerCountry', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'lines', 'payments', 'evidenceHash',
        ],
      },
      {
        source: 'movements', filename: 'at-cash-and-fx-reconciliation.csv', format: 'csv',
        fields: [
          'id', 'date', 'account', 'currency', 'amount', 'flow', 'receiptId', 'reportCurrency',
          'reportAmount', 'rate', 'rateDate', 'rateSource', 'exclusion',
        ],
      },
    ],
  },
  {
    country: 'CZ',
    review: [
      {
        id: 'books-and-currency',
        appliesWhen: 'Every Czech close, using the entity’s accounting or tax-record regime.',
        records: 'Reconcile journal and hlavní kniha or applicable tax records to source vouchers. Confirm functional currency and retain conversion evidence bridging accounts to CZK VAT. Ordinary books and vouchers generally have a five-year term, statements and annual reports ten.',
        authorityUrl: 'https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/ucetnictvi/obecne-informace',
      },
      {
        id: 'control-statement',
        appliesWhen: 'A Czech VAT payer has transactions within kontrolní hlášení.',
        records: 'Reconcile all KH sections, partner DIČ, exact supplier document number, DUZP/DPPD, CZK bases, VAT, deductible share and reverse-charge treatment. Obtain missing tax dates, purchase VAT IDs and classification before preparing prescribed KH XML.',
        authorityUrl: 'https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-dph/struktura-pro-podani-kontrolniho-hlaseni-xml',
      },
      {
        id: 'filing-period',
        appliesWhen: 'A VAT return or KH is due.',
        records: 'Identify legal form and the VAT return election. Legal persons report KH monthly even with quarterly VAT returns. Natural persons follow their VAT period. Ordinarily allow 25 days after period end.',
        authorityUrl: 'https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-DPH/kdy',
      },
      {
        id: 'corrected-kh',
        appliesWhen: 'A filed KH contains an error or omission.',
        records: 'Link original and correcting document, period, discovery date and prior receipt. Post-deadline discovery normally triggers a complete následné KH within five working days. Separate any authority notice and VAT return correction.',
        authorityUrl: 'https://financnisprava.gov.cz/assets/cs/prilohy/d-seznam-dani/predbezne-informace-k-vyplneni-kontrolniho-hlaseni.pdf#page=4',
      },
      {
        id: 'eu-supplies',
        appliesWhen: 'The taxpayer makes a supply reportable on souhrnné hlášení.',
        records: 'Obtain EU VAT ID, type, period, CZK value and qualifying delivery or service evidence. Match amounts independently of domestic KH.',
        authorityUrl: 'https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/informace-stanoviska-a-sdeleni/souhrnna-hlaseni/podavani-souhrnneho-hlaseni-od-roku-2010-a-dale',
      },
      {
        id: 'vat-archive',
        appliesWhen: 'The entity issues or receives covered VAT documents.',
        records: 'Preserve the original invoice and audit trail for ten years from the end of the taxable period in which the supply took place.',
        authorityUrl: 'https://financnisprava.gov.cz/assets/cs/prilohy/d-seznam-dani/2013_Informace_GFR_k_fakturaci.PDF#page=12',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'cz-kh-sales-document-reconciliation.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerTaxIdentifier', 'buyerCountry', 'currency', 'net',
          'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'receipts', filename: 'cz-kh-purchase-document-reconciliation.json', format: 'json',
        fields: [
          'id', 'number', 'date', 'supplierId', 'supplierName', 'currency', 'amount', 'lines',
          'storedHash', 'voidedAt',
        ],
      },
      {
        source: 'credits', filename: 'cz-kh-correction-links.csv', format: 'csv',
        fields: [
          'id', 'number', 'originalInvoiceId', 'issueDate', 'currency', 'net', 'tax', 'gross',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'DE',
    review: [
      {
        id: 'books',
        appliesWhen: 'Every German close, according to the accounting method.',
        records: 'Reconcile journal, accounts and open items or EÜR receipts and payments to original evidence. Retain electronic records, change history and machine-readable ledgers. Ordinary books are retained ten years, vouchers eight and business correspondence six, subject to special rules.',
        authorityUrl: 'https://www.gesetze-im-internet.de/ao_1977/__147.html',
      },
      {
        id: 'vat-advance-return',
        appliesWhen: 'The entity must file an advance return.',
        records: 'Map EUR bases, rates and input/output tax to UStVA boxes, including separately supported reverse charge and intra-EU transactions. Obtain supply dates, cash-basis election and deductible shares. Normally quarterly, monthly above EUR 9,000 prior-year liability, possible office release at EUR 2,000 or less. Normal deadline is day ten following period end. Confirm any extension.',
        authorityUrl: 'https://www.gesetze-im-internet.de/ustg_1980/__18.html',
      },
      {
        id: 'structured-invoice',
        appliesWhen: 'A domestic B2B invoice is within the German e-invoice rules from January 2025.',
        records: 'Keep original structured content, relevant attachments and correction links. Confirm receipt capability and the issuer transition through 2026 or applicable 2027 turnover/EDI relief. Obtain XML if the evidence contains only a rendering.',
        authorityUrl: 'https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html',
      },
      {
        id: 'euro-conversion',
        appliesWhen: 'A VAT base is denominated in a foreign currency.',
        records: 'Retain original amount, EUR base and VAT, conversion date and BMF monthly rate or authorised daily rate evidence. Confirm the tax point separately from settlement.',
        authorityUrl: 'https://www.gesetze-im-internet.de/ustg_1980/__16.html',
      },
      {
        id: 'adjustments',
        appliesWhen: 'A price changes or an invoice is credited or cancelled.',
        records: 'Match the original document and credit, signed VAT difference and the adjustment period. Obtain any corrected VAT filing protocol from the accountant.',
        authorityUrl: 'https://www.gesetze-im-internet.de/ustg_1980/__17.html',
      },
      {
        id: 'prior-filing-error',
        appliesWhen: 'A discovered error in a filed declaration may have understated tax.',
        records: 'Escalate promptly with the affected period, old and corrected amount and document evidence. Track notice and correction status with the accountant.',
        authorityUrl: 'https://www.gesetze-im-internet.de/ao_1977/__153.html',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'de-e-invoice-source-reconciliation.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerCountry', 'buyerCountry', 'buyerTaxIdentifier',
          'currency', 'net', 'tax', 'gross', 'lines', 'operationId', 'evidenceHash',
        ],
      },
      {
        source: 'trialBalance', filename: 'de-susa-balances.csv', format: 'csv',
        fields: [
          'bookId', 'code', 'name', 'currency', 'periodDebit', 'periodCredit', 'closingDebit',
          'closingCredit', 'throughSequence',
        ],
      },
      {
        source: 'credits', filename: 'de-vat-adjustment-links.csv', format: 'csv',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'HU',
    review: [
      {
        id: 'books-and-archive',
        appliesWhen: 'The entity is subject to the Hungarian Accounting Act.',
        records: 'Reconcile vouchers, journal, főkönyvi kivonat and analytical ledgers in the entity’s book currency. Preserve readable supporting documents retrievable by posting reference for at least eight years.',
        authorityUrl: 'https://allamhaztartas.kormany.hu/download/3/9e/63000/ahsz_kapcsolodo_egyseges_%2020250701.pdf#page=75',
      },
      {
        id: 'online-szamla',
        appliesWhen: 'An issued invoice is subject to Hungarian invoice-data reporting.',
        records: 'Match the invoice number, original, tax point and tax IDs to the Online Számla transaction ID, processing status and reported XML. Obtain NAV evidence externally. Software reporting is immediate, manual paper invoices normally within four calendar days or one day if VAT reaches HUF 500,000.',
        authorityUrl: 'https://nav.gov.hu/pfile/file?path=%2Fen%2Ftaxation%2FBooklets%2F14---useful-information-for-start-ups-starters-in-the-vat-regime#page=27',
      },
      {
        id: 'vat-return',
        appliesWhen: 'Hungarian VAT is reportable for a period in 2026.',
        records: 'Reconcile HUF taxable bases, tax amounts and deductible VAT, with exchange-rate source/date and deduction period. Confirm 2665 or eÁFA route. M sheets apply to in-scope domestic input claims on the form route. Monthly or quarterly returns are normally due by the following 20th, annual by 25 February.',
        authorityUrl: 'https://nav.gov.hu/pfile/file?path=%2Fen%2Ftaxation%2FBooklets%2F14---useful-information-for-start-ups-starters-in-the-vat-regime#page=25',
      },
      {
        id: 'eu-statement',
        appliesWhen: 'Reportable Community transactions occurred in 2026.',
        records: 'Obtain EU VAT IDs, transaction types and values for 26A60. The eÁFA return does not include this separate statement.',
        authorityUrl: 'https://nav.gov.hu/pfile/file?path=%2Fen%2Ftaxation%2FBooklets%2F14---useful-information-for-start-ups-starters-in-the-vat-regime#page=25',
      },
      {
        id: 'receipt-report',
        appliesWhen: 'In-scope manual or computer-generated receipts were issued from 1 September 2026.',
        records: 'Obtain daily receipt totals by VAT rate and NAV evidence for reporting within three calendar days. Check register channel and exclude duplicate takings. A captured supplier receipt cannot establish the entity’s issued-receipt report.',
        authorityUrl: 'https://nav.gov.hu/ado/enyugta/nyugtaadat-szolgaltatas',
      },
      {
        id: 'correction',
        appliesWhen: 'An invoice or its Online Számla data needs correction.',
        records: 'Link original invoice, legal amendment or cancellation, dates and signed differences. For a correct invoice with incorrect report data obtain the technical invalidation and replacement status. Check any separate return self-revision.',
        authorityUrl: 'https://nav.gov.hu/ugyfeliranytu/nezzen-utana/tudjon_rola/Az_online_szamlaadat-szolgaltatas_gyakori_hibai',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'hu-online-szamla-invoice-matching.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerCountry',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'credits', filename: 'hu-nav-amendment-links.csv', format: 'csv',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'PL',
    review: [
      {
        id: 'books-and-assets',
        appliesWhen: 'Every Polish close, according to entity and tax-book regime.',
        records: 'Supply Polish-language PLN full books and trial balance or the applicable PKPiR or revenue record. Reconcile assets and vouchers. Check accounting and tax retention separately.',
        authorityUrl: 'https://eli.gov.pl/api/acts/DU/2026/522/text.pdf#page=18',
      },
      {
        id: 'jpk-v7',
        appliesWhen: 'An active VAT taxpayer is required to file JPK_V7.',
        records: 'Reconcile sales and purchases to PLN VAT boxes and obtain tax dates, GTU/procedure/document marks and deductible shares. In 2026 use version (3) from February. JPK_V7K includes monthly records and the quarterly declaration in month three. Normally due by the 25th of the next month.',
        authorityUrl: 'https://podatki.gov.pl/media/wgbkrejs/broszura-jpk_vat-z-deklaracj%C4%85-od-1-lutego-2026-r.pdf#page=4',
      },
      {
        id: 'ksef',
        appliesWhen: 'The invoice is in KSeF scope for its date, issuer and recipient.',
        records: 'Obtain FA(3) original, KSeF ID, dates and acknowledgement, including final acceptance after offline issuance. Confirm cover from 1 February or 1 April 2026 and the small-volume transition through December. Check consumer and foreign-establishment exceptions.',
        authorityUrl: 'https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/zakres-obowiazkowego-ksef/',
      },
      {
        id: 'ksef-jpk-link',
        appliesWhen: 'A February 2026 or later JPK_V7 record refers to an invoice.',
        records: 'Recover NrKSeF or determine the correct OFF/BFK/DI marker using issue mode and evidence. Do not substitute the commercial invoice number or internal evidence hash for the authority identifier.',
        authorityUrl: 'https://podatki.gov.pl/media/wgbkrejs/broszura-jpk_vat-z-deklaracj%C4%85-od-1-lutego-2026-r.pdf#page=12',
      },
      {
        id: 'correction',
        appliesWhen: 'A prior JPK register or invoice changes.',
        records: 'Keep original and correcting invoice numbers, KSeF IDs, reason, signed differences and applicable period. A register correction needs the complete corrected section. Obtain the UPO if filed.',
        authorityUrl: 'https://podatki.gov.pl/media/wgbkrejs/broszura-jpk_vat-z-deklaracj%C4%85-od-1-lutego-2026-r.pdf#page=12',
      },
      {
        id: 'annual-tax-books',
        appliesWhen: 'The company falls into the JPK_PD cohort for its tax year and actual book type.',
        records: 'Preserve required journal, account and fixed-asset data for separate annual JPK_PD. Check monthly versus quarterly VAT cohort and effective tax year.',
        authorityUrl: 'https://podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_pd/pytania-i-odpowiedzi-jpk_pd',
      },
      {
        id: 'ksef-archive',
        appliesWhen: 'A structured invoice is stored in KSeF.',
        records: 'KSeF holds it ten years from the end of the issue year. Retain it outside KSeF if the tax limitation period runs longer. Keep other evidence separately.',
        authorityUrl: 'https://ksef.podatki.gov.pl/media/qzlha3vx/podrecznik-ksef-20-cz-ii-wystawianie-i-otrzymywanie-faktur-w-ksef-20260209.pdf#page=100',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'pl-ksef-to-jpk-sales-matching.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerTaxIdentifier',
          'buyerCountry', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'receipts', filename: 'pl-jpk-purchase-voucher-matching.json', format: 'json',
        fields: [
          'id', 'supplierId', 'supplierName', 'number', 'date', 'currency', 'amount', 'lines',
          'filename', 'storedHash',
        ],
      },
      {
        source: 'credits', filename: 'pl-ksef-correction-links.csv', format: 'csv',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'SK',
    review: [
      {
        id: 'accounting-method',
        appliesWhen: 'Every Slovak close, according to actual bookkeeping method.',
        records: 'Reconcile denník and hlavná kniha for double entry or cash journal, receivables and liabilities for single entry. Obtain original vouchers and balances.',
        authorityUrl: 'https://podpora.financnasprava.sk/205768-%C3%9A%C4%8Dtovn%C3%A9-knihy-%C3%BA%C4%8Dtov%C3%BD-rozvrh',
      },
      {
        id: 'vat-period',
        appliesWhen: 'The entity must prepare a VAT return.',
        records: 'Month is standard. Confirm election for quarterly filing, registration timing and preceding 12-month turnover below EUR 100,000. Record the ordinary 25-day return/payment deadline and specific exceptions.',
        authorityUrl: 'https://podpora.financnasprava.sk/816516-Zmena-zda%C5%88ovacieho-obdobia',
      },
      {
        id: 'kontrolny-vykaz',
        appliesWhen: 'A VAT payer has a KV obligation for the period.',
        records: 'Reconcile outgoing and incoming invoice numbers, IČ DPH, tax dates, EUR bases, rates and deductible amounts to KV sections A–D. Obtain eKasa totals, reverse-charge data and correction links where applicable. Check nil and excluded cases. Use the period’s official XML for filing within 25 days.',
        authorityUrl: 'https://www.financnasprava.sk/sk/podnikatelia/dane/dan-z-pridanej-hodnoty/kontrolny-vykaz-dph',
      },
      {
        id: 'kv-correction',
        appliesWhen: 'Incorrect or incomplete KV data were reported.',
        records: 'Before deadline, rebuild the entire opravný KV. After deadline, provide affected rows in a dodatočný KV, code 1 for cancellation and 2 for addition. Obtain prior XML and acknowledgement.',
        authorityUrl: 'https://www.financnasprava.sk/sk/podnikatelia/dane/dan-z-pridanej-hodnoty/kontrolny-vykaz-dph',
      },
      {
        id: 'eu-recap',
        appliesWhen: 'Qualifying intra-EU transactions occurred.',
        records: 'Obtain customer VAT IDs, type, EUR values and supply evidence. Confirm separate súhrnný výkaz period and 25-day deadline.',
        authorityUrl: 'https://www.financnasprava.sk/sk/podnikatelia/dane/dan-z-pridanej-hodnoty/suhrnny-vykaz-dph/_1',
      },
      {
        id: 'efaktura',
        appliesWhen: 'Structured invoice exchange occurred, or a domestic transaction falls in the phase scheduled from 1 January 2027.',
        records: 'Obtain the actual structured original, delivery confirmation and reporting status. Confirm supplier, recipient, tax point and scope before applying the 2027 mandate.',
        authorityUrl: 'https://www.financnasprava.sk/_img/pfsedit/Dokumenty_PFS/Zverejnovanie_dok/Aktualne/DPH/2026/2026.11.16_009_DPH_2026_IM_FAQ_eFak.pdf#page=25',
      },
      {
        id: 'archive',
        appliesWhen: 'The entity keeps Slovak accounting books and documentation.',
        records: 'Keep books, vouchers, inventories, statements and the account plan generally ten years following the year concerned. Obtain FX and source-document evidence where missing.',
        authorityUrl: 'https://podpora.financnasprava.sk/263497-Uchov%C3%A1vanie-a-ochrana-%C3%BA%C4%8Dtovnej-dokument%C3%A1cie',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'sk-kv-output-invoice-reconciliation.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerTaxIdentifier', 'buyerCountry', 'currency', 'net',
          'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'credits', filename: 'sk-kv-correction-reconciliation.json', format: 'json',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'buyerTaxIdentifier', 'currency',
          'net', 'tax', 'gross', 'lines', 'reason', 'evidenceHash',
        ],
      },
      {
        source: 'payables', filename: 'sk-kv-incoming-document-matching.csv', format: 'csv',
        fields: [
          'id', 'supplierId', 'supplierName', 'reference', 'issuedOn', 'currency', 'amount',
          'receiptId', 'voidedOn',
        ],
      },
    ],
  },
  {
    country: 'SI',
    review: [
      {
        id: 'bookkeeping-method',
        appliesWhen: 'Every Slovenian close, according to entity and method.',
        records: 'Supply double-entry books for a d.o.o., or the applicable sole-trader books or normiranec records. Reconcile vouchers and identify missing sources.',
        authorityUrl: 'https://spot.gov.si/sl/teme/vodenje-poslovnih-knjig',
      },
      {
        id: 'kir-kpr',
        appliesWhen: 'The taxpayer is identified for Slovenian VAT for a period starting from 1 July 2025.',
        records: 'Reconcile both output and deduction records to DDV-O by box. Obtain tax and receipt dates, VAT IDs, taxable bases, rates, deduction rights, reverse charge and import evidence. Select the period’s KIR/KPR schema or prescribed CSV import.',
        authorityUrl: 'https://www.gov.si/novice/2025-05-05-pravocasna-priprava-na-predlozitev-evidence-obracunanega-ddv-in-evidence-odbitka-ddv/',
      },
      {
        id: 'period-and-rp-o',
        appliesWhen: 'DDV-O or EU recap reporting applies.',
        records: 'Confirm monthly or quarterly status and first 12 months after identification. DDV-O is normally due the last working day of the next month, or by the 20th when RP-O is required. For RP-O obtain partner VAT IDs and dispatch/service evidence.',
        authorityUrl: 'https://spot.gov.si/sl/teme/davek-na-dodano-vrednost-ddv',
      },
      {
        id: 'edavki-import',
        appliesWhen: 'The accountant needs an eDavki CSV upload.',
        records: 'Map to the official template, convert to its prescribed CSV and zip it before upload. Retrieve the record ID and processing status. A working-paper export is not an import file.',
        authorityUrl: 'https://edavki.durs.si/EdavkiPortal/OpenPortal/commonPages/documents/New_CSV_Prevajalnik.aspx',
      },
      {
        id: 'register-correction',
        appliesWhen: 'The submitted DDV-O differs from registers already submitted for the period.',
        records: 'Reconcile disagreements by box, preserve the earlier registers and immediately prepare corrected records, at latest within three working days of submitting the return. Obtain the actual eDavki processing evidence.',
        authorityUrl: 'https://pisrs.si/Pis.web/pregledPredpisa?id=ZAKO9042',
      },
      {
        id: 'property-retention',
        appliesWhen: 'Issued or received VAT invoices are archived.',
        records: 'Retain invoices ten years after the relevant year end and real-estate invoices twenty years. Confirm property classification where unclear.',
        authorityUrl: 'https://spot.gov.si/sl/teme/vodenje-poslovnih-knjig',
      },
      {
        id: 'budget-user',
        appliesWhen: 'A public-budget user receives a covered invoice.',
        records: 'Preserve the actual e-invoice and UJP delivery evidence. A future domestic B2B mandate does not establish a 2026 exchange obligation for ordinary private buyers.',
        authorityUrl: 'https://www.gov.si/teme/izmenjava-e-racunov-s-proracunskimi-uporabniki/',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'si-kir-output-reconciliation.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerCountry', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'receipts', filename: 'si-kpr-input-vouchers.json', format: 'json',
        fields: [
          'id', 'number', 'date', 'supplierId', 'supplierName', 'currency', 'amount', 'lines',
          'storedHash', 'voidedAt',
        ],
      },
      {
        source: 'credits', filename: 'si-ddv-adjustment-links.csv', format: 'csv',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
] as const
