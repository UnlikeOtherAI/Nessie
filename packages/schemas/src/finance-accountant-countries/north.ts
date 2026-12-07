// Evidence projections for internal monthly working papers. Review conditions require accountant confirmation.
export const northAccountantProfiles = [
  {
    country: 'DK',
    review: [
      {
        id: 'bilag',
        appliesWhen: 'Every Danish month',
        records: 'Match dated bilag, journal and ledger balances. For foreign currency retain transaction-date rate'
          + ' or conversion factor back to DKK. Cash movement rates alone do not establish invoice VAT'
          + ' conversion.',
        authorityUrl: 'https://www.retsinformation.dk/eli/lta/2022/700',
      },
      {
        id: 'moms',
        appliesWhen: 'Ordinary Danish VAT registration covers the period',
        records: 'Reconcile sales and purchases, including unpaid invoices, to output and deductible input moms.'
          + ' Include qualifying unbilled prepayments in the payment period and reconcile them to the later invoice. Confirm deduction and any restricted share from the vouchers.',
        authorityUrl: 'https://skat.dk/en-us/businesses/vat/vat-what-to-do/how-to-do-your-business-vat-accounts',
      },
      {
        id: 'eu-trade',
        appliesWhen: 'The period includes cross-border purchases, supplies or exports',
        records: 'Review A goods/services, both B goods boxes, B services and C against partner VAT IDs, shipping'
          + ' evidence and customs records. Buyer country alone cannot assign a box.',
        authorityUrl: 'https://skat.dk/en-us/businesses/vat/vat-what-to-do/how-to-do-your-business-vat-accounts',
      },
      {
        id: 'settlement',
        appliesWhen: 'VAT registration or reportable VAT-exempt EU sales are confirmed',
        records: 'Confirm monthly, quarterly or half-yearly domestic settlement in TastSelv and the dated calendar.'
          + ' Qualifying EU sales have their own partner listing, generally due on the 25th for months with'
          + ' sales.',
        authorityUrl: 'https://skat.dk/en-us/businesses/vat/deadlines-filing-vat-returns-and-paying-vat',
      },
      {
        id: 'digital-books',
        appliesWhen: 'Annual-report status, system type or two years of turnover place the entity in digital bookkeeping',
        records: 'Obtain accounting-system and fiscal-year evidence. From 2026 check turnover above DKK 300,000 in'
          + ' each of two consecutive income years for non-annual-report filers.',
        authorityUrl: 'https://erhvervsstyrelsen.dk/vejledning-bogfoeringsloven',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'dk-moms-sales-review.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerName', 'buyerCountry',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'movements', filename: 'dk-cash-fx-review.csv', format: 'csv',
        fields: [
          'id', 'accountId', 'date', 'currency', 'amount', 'reportCurrency', 'reportAmount', 'rate',
          'rateDate', 'rateSource', 'rateRevision', 'exclusion',
        ],
      },
    ],
  },
  {
    country: 'FI',
    review: [
      {
        id: 'tositteet',
        appliesWhen: 'Every Finnish month',
        records: 'Reconcile uniquely numbered and dated vouchers to journal, general ledger and accounts in both'
          + ' directions. Obtain original external evidence or a supported adjusting voucher.',
        authorityUrl: 'https://www.finlex.fi/fi/lainsaadanto/1997/1336',
      },
      {
        id: 'mytax-vat',
        appliesWhen: 'The entity is registered for ordinary Finnish VAT',
        records: 'Confirm tax point and timing basis, output VAT by rate, reverse-charge VAT and recoverable input'
          + ' VAT. MyTax generally expects filing and payment on the 12th of the second month after a monthly or'
          + ' quarterly period, or end of February for an annual period. Preserve the prior version for a'
          + ' replacement.',
        authorityUrl: 'https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/when-to-file-and-pay/',
      },
      {
        id: 'euro-vat',
        appliesWhen: 'Domestic Finnish sales are invoiced in foreign currency',
        records: 'Obtain original invoice VAT in EUR and exchange rate, source and applicable date. Compare any'
          + ' recorded cash conversion separately.',
        authorityUrl: 'https://www.vero.fi/en/detailed-guidance/guidance/48090/vat-invoice-requirements/',
      },
      {
        id: 'imports',
        appliesWhen: 'The company imports goods subject to Finnish import VAT',
        records: 'Obtain customs clearance decision, clearance date, costs and tax base. Separate tax due from the'
          + ' amount eligible for deduction.',
        authorityUrl: 'https://vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/international-commerce/value-added-taxation-of-imported-goods/import-vat-must-be-filed-and-paid-on-your-own-initiative/',
      },
      {
        id: 'eu-recap',
        appliesWhen: 'The month includes qualifying intra-EU sales',
        records: 'Reconcile customer VAT IDs and goods, services or triangulation amounts to supply evidence. The'
          + ' separate statement is generally due by the 20th of the following month.',
        authorityUrl: 'https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/international-commerce/intra-community-trade/eu-vat-recapitulative-statement/',
      },
      {
        id: 'state-invoice',
        appliesWhen: 'The state is the invoice recipient',
        records: 'Obtain the structured invoice, order or contract reference, routing address and delivery evidence'
          + ' separately.',
        authorityUrl: 'https://www.valtiokonttori.fi/en/services/government-e-invoices/invoicing-the-state/',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'fi-vat-rate-and-eu-sales-review.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'currency',
          'net', 'tax', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'credits', filename: 'fi-credit-voucher-review.json', format: 'json',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross', 'lines',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'SE',
    review: [
      {
        id: 'verifikationer',
        appliesWhen: 'Every Swedish month',
        records: 'Trace journal order and account order to verifikationer showing dates, counterparty, event and'
          + ' amount. For corrections obtain the original reference, correction date and preparer.',
        authorityUrl: 'https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/bokforingslag-19991078_sfs-1999-1078/',
      },
      {
        id: 'moms-boxes',
        appliesWhen: 'Ordinary Swedish VAT registration covers the period',
        records: 'Reconcile taxable sales including box 05, rate-specific output 10–12, deduction 48 and net 49 in'
          + ' SEK. Where relevant check 20–24 and 30–32 for reverse charge or 50 and 60–62 for imports. Obtain'
          + ' VAT timing method, customs and deduction evidence.',
        authorityUrl: 'https://www.skatteverket.se/foretag/moms/deklareramoms/fyllaimomsdeklarationen.4.3a2a542410ab40a421c80004214.html',
      },
      {
        id: 'moms-period',
        appliesWhen: 'A Swedish VAT return is due',
        records: 'Verify registered month, quarter or year, tax basis and annual filer type. Ordinary monthly dates'
          + ' differ at SEK 40 million. Confirm the actual return and payment date with Skatteverket.',
        authorityUrl: 'https://www.skatteverket.se/foretagochorganisationer/moms/deklareramoms/narskajagdeklareramoms.4.6d02084411db6e252fe80008988.html',
      },
      {
        id: 'periodisk-sammanstallning',
        appliesWhen: 'Qualifying intra-EU supplies were made',
        records: 'Group goods, triangulation and services by country and customer VAT ID with dispatch or service'
          + ' evidence. Defaults are monthly for goods, quarterly for services alone, due on the 25th'
          + ' electronically or 20th on paper.',
        authorityUrl: 'https://www.skatteverket.se/foretag/moms/deklareramoms/periodisksammanstallningforvarorochtjanster.4.58d555751259e4d661680001093.html',
      },
      {
        id: 'public-e-invoice',
        appliesWhen: 'A covered Swedish public procurement began on or after 1 April 2019',
        records: 'Request the structured e-invoice and recipient delivery evidence. An invoice record alone cannot'
          + ' establish the buyer or procurement is covered.',
        authorityUrl: 'https://www.digg.se/kunskap-och-stod/eu-rattsakter/e-fakturadirektivet',
      },
    ],
    schedules: [
      {
        source: 'journal', filename: 'se-verifikation-journal-review.csv', format: 'csv',
        fields: [
          'id', 'bookId', 'journalId', 'sequence', 'position', 'date', 'memo', 'accountId', 'side',
          'currency', 'amount', 'reversesId',
        ],
      },
      {
        source: 'invoices', filename: 'se-moms-sales-and-partners.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'currency',
          'net', 'tax', 'lines', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'EE',
    review: [
      {
        id: 'source-journal',
        appliesWhen: 'Every Estonian month',
        records: 'Trace dated source documents through the journal and accounts. Keep EUR amounts and original'
          + ' currency/rate evidence where relevant. Record the old and new entry, reason, editor and date for'
          + ' corrections.',
        authorityUrl: 'https://www.riigiteataja.ee/en/tolge/pdf/510072025005',
      },
      {
        id: 'kmd',
        appliesWhen: 'Ordinary Estonian VAT registration covers the 2026 period',
        records: 'Reconcile taxable supply by rate, zero and exempt supply, acquisitions, adjustments and deductible'
          + ' VAT. Normally file and pay by the 20th following the month. Verify registration type and any'
          + ' different approved period.',
        authorityUrl: 'https://emta.ee/en/business-client/taxes-and-payment/value-added-tax/filing-vat-returns-and-reports',
      },
      {
        id: 'cash-basis-rate-transition',
        appliesWhen: 'An Estonian cash-basis taxpayer receives payment for accommodation or press publications through 31 December 2026.',
        records: 'Check the invoice and accommodation or electronic publication supply date, or printed publication dispatch date. If both predate 1 January 2025, the eligible rates are 9% for accommodation and 5% for press.',
        authorityUrl: 'https://www.emta.ee/en/business-client/taxes-and-payment/value-added-tax',
      },
      {
        id: 'kmd-inf-a',
        appliesWhen: 'Covered sales invoices to one eligible partner total at least EUR 1,000 excluding VAT in the period under the KMD INF rules',
        records: 'Review partner registry code/name, invoice number/date, net total, rate, period supply and special'
          + ' code if applicable. Confirm domestic status, exclusions and credit treatment before calculating'
          + ' the test.',
        authorityUrl: 'https://www.emta.ee/sites/default/files/documents/2025-07/vorm_kmd_inf_2025_07_eng.pdf',
      },
      {
        id: 'kmd-inf-b',
        appliesWhen: 'Covered purchase invoices from one eligible partner separately meet the EUR 1,000 net threshold under the KMD INF rules',
        records: 'Reconcile each invoice gross amount and input VAT actually deducted. Obtain missing partner'
          + ' registry ID, original supplier invoice, cash-basis information and any special code.',
        authorityUrl: 'https://www.emta.ee/sites/default/files/documents/2025-07/vorm_kmd_inf_2025_07_eng.pdf',
      },
      {
        id: 'vd',
        appliesWhen: 'Qualifying intra-EU supplies or corrections exist',
        records: 'Obtain partner VAT ID, Member State, transaction category and values for VD or original-period VDP'
          + ' correction. Check dispatch evidence. VD is generally due by the following month\'s 20th.',
        authorityUrl: 'https://www.emta.ee/en/business-client/taxes-and-payment/tax-returns-exchange-information/vat-return-forms-vd-and-vdp',
      },
      {
        id: 'e-invoice',
        appliesWhen: 'The business-register recipient has elected to receive structured e-invoices',
        records: 'Verify the recipient, agreed format and original machine-readable invoice under the rules'
          + ' effective July 2025.',
        authorityUrl: 'https://www.fin.ee/finantspoliitika-valissuhted/arvestusvaldkond/raamatupidamise-algdokumendid-arved-e-arved',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'ee-kmd-inf-sales-review.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'currency',
          'net', 'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'receipts', filename: 'ee-kmd-inf-purchase-review.json', format: 'json',
        fields: [
          'id', 'supplierId', 'supplierName', 'number', 'date', 'currency', 'amount', 'lines', 'filename',
          'storedHash', 'voidedAt',
        ],
      },
    ],
  },
  {
    country: 'LV',
    review: [
      {
        id: 'accounting-registers',
        appliesWhen: 'Every Latvian month',
        records: 'Trace source documents through chronological and systematic registers. For foreign currency obtain'
          + ' the rate in effect at the beginning of the transaction day, normally from the ECB, and reconcile'
          + ' EUR values.',
        authorityUrl: 'https://likumi.lv/ta/en/en/id/324249-accounting-law',
      },
      {
        id: 'pvn-period',
        appliesWhen: 'The business is registered for ordinary Latvian VAT',
        records: 'Check VAT Law section 115 including new registration, EUR 50,000 taxable transactions or'
          + ' qualifying EU trade. Reconcile EDS month or quarter, generally due by the 20th with payment by the'
          + ' 23rd after period-end.',
        authorityUrl: 'https://likumi.lv/ta/en/id/253451-value-added-tax-law',
      },
      {
        id: 'pvn-one',
        appliesWhen: 'The ordinary VAT return includes transactions covered by PVN 1',
        records: 'Review Part I purchase/import and recipient-accounted items, Part II qualifying EU'
          + ' acquisitions/services and Part III supplies. Obtain partner VAT IDs and document type,'
          + ' number/date, base, VAT and treatment. Verify itemisation, EUR 150 and exception rules for the'
          + ' applicable part.',
        authorityUrl: 'https://likumi.lv/ta/id/254279-noteikumi-par-pievienotas-vertibas-nodokla-deklaracijam',
      },
      {
        id: 'pvn-two',
        appliesWhen: 'Qualifying EU sales or a previous EU sales report correction exist',
        records: 'Reconcile counterparty VAT ID, Member State, type and value to PVN 2 and preserve original period'
          + ' and amendment for PVN 3.',
        authorityUrl: 'https://likumi.lv/ta/id/254279-noteikumi-par-pievienotas-vertibas-nodokla-deklaracijam',
      },
      {
        id: 'budget-e-invoice',
        appliesWhen: 'A budget institution participates in a covered 2026 domestic transaction',
        records: 'Request native structured invoice and transmission receipt. Check VID\'s five-working-day'
          + ' transmission deadline. General domestic B2B obligation is scheduled for 2028.',
        authorityUrl: 'https://www.vid.gov.lv/lv/e-rekini',
      },
      {
        id: 'special-registration',
        appliesWhen: 'The business uses the section 139² small-business VAT registration',
        records: 'Check its separate payment notification and covered transactions before assigning an ordinary PVN'
          + ' return or input deduction.',
        authorityUrl: 'https://www.vid.gov.lv/lv/ipasa-pvn-registracijas-kartiba-mazajiem-uznemumiem',
      },
    ],
    schedules: [
      {
        source: 'receipts', filename: 'lv-pvn-purchase-vouchers.json', format: 'json',
        fields: [
          'id', 'supplierId', 'supplierName', 'number', 'date', 'currency', 'amount', 'lines',
          'storedHash', 'filename', 'voidedAt',
        ],
      },
      {
        source: 'invoices', filename: 'lv-pvn-supply-vouchers.json', format: 'json',
        fields: [
          'id', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'number', 'issueDate', 'currency',
          'net', 'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'LT',
    review: [
      {
        id: 'general-ledger',
        appliesWhen: 'Every Lithuanian month',
        records: 'Trace invoices and other economic event records to the didžioji knyga. Obtain EUR equivalents with'
          + ' dated conversion evidence for foreign amounts and preserve the journal, voucher and correction'
          + ' links.',
        authorityUrl: 'https://e-seimas.lrs.lt/portal/legalAct/lt/TAD/TAIS.154657/asr',
      },
      {
        id: 'isaf-registers',
        appliesWhen: 'The Lithuanian taxpayer has an i.SAF invoice-register obligation',
        records: 'Prepare separate received and issued registers with parties, IDs, dates, type, tax classification'
          + ' and EUR bases and VAT by category. Confirm missing seller/buyer IDs, tax point and VMI'
          + ' classification. Legal persons generally submit each month by the 20th even when FR0600 is'
          + ' quarterly.',
        authorityUrl: 'https://www.vmi.lt/evmi/duomenu-teikimas-tikslinimas',
      },
      {
        id: 'fr0600',
        appliesWhen: 'The entity is an ordinary VAT payer and its assigned month, quarter or half-year ends',
        records: 'Reconcile rated/exempt sales, imports, reverse charge and recoverable input VAT. Confirm payment'
          + ' and EDS filing by the next month\'s 25th. Verify legal form, assigned period and any EU'
          + ' acquisitions.',
        authorityUrl: 'https://www.vmi.lt/evmi/pagrindines-prievoles-tapus-pvm-moketoju',
      },
      {
        id: 'fr0564',
        appliesWhen: 'Qualifying intra-EU goods or services were supplied',
        records: 'Prepare country, partner VAT ID and supply category/value by customer for the month. Obtain'
          + ' dispatch or service evidence. FR0564 is normally due by the 25th of the following month.',
        authorityUrl: 'https://www.vmi.lt/evmi/pagrindines-prievoles-tapus-pvm-moketoju',
      },
      {
        id: 'svs',
        appliesWhen: 'The domestic small-business scheme applies from May 2025',
        records: 'Check taxable events for PVM101, any FR0564 and payment. VMI exempts these participants from i.SAF'
          + ' registers.',
        authorityUrl: 'https://www.vmi.lt/evmi/pagrindines-prievoles-tapus-pvm-moketoju',
      },
      {
        id: 'register-correction',
        appliesWhen: 'An accepted invoice register or VAT declaration may change',
        records: 'Compare original and revised entries and VMI acceptance separately for i.SAF and FR0600. A'
          + ' register correction does not establish a return correction.',
        authorityUrl: 'https://www.vmi.lt/evmi/aktualus-klausimai-del-pvm-deklaracijos-fr0600-vertinimo',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'lt-isaf-issued-invoice-review.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerName', 'buyerCountry',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'receipts', filename: 'lt-isaf-received-invoice-review.json', format: 'json',
        fields: [
          'id', 'date', 'supplierId', 'supplierName', 'number', 'currency', 'amount', 'lines', 'filename',
          'storedHash', 'voidedAt',
        ],
      },
      {
        source: 'credits', filename: 'lt-isaf-issued-credit-review.json', format: 'json',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'lines', 'reason', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'HR',
    review: [
      {
        id: 'dnevnik',
        appliesWhen: 'Every Croatian month',
        records: 'Reconcile dated source documents and approvals through the dnevnik, glavna knjiga and subsidiary'
          + ' ledgers in EUR. Preserve separate credit, reversal and correction references.',
        authorityUrl: 'https://narodne-novine.nn.hr/clanci/sluzbeni/full/2024_07_85_1474.html',
      },
      {
        id: 'pdv',
        appliesWhen: 'A Croatian VAT return period ends under the rules effective January 2026',
        records: 'Reconcile output tax by rate, deductible input, import and reverse-charge tax, and corrections.'
          + ' Confirm monthly or eligible quarterly filing, timing basis and the following month\'s last-day'
          + ' deadline. Obtain original invoices and customs evidence.',
        authorityUrl: 'https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_12_151_2262.html',
      },
      {
        id: 'eu-statements',
        appliesWhen: 'Reportable intra-EU acquisitions, received services or supplies occurred',
        records: 'Prepare PDV-S supplier and ZP customer VAT IDs, Member States and split goods/services amounts.'
          + ' Reconcile with PDV and evidence of dispatch or supply. Check the month-end filing date for 2026.',
        authorityUrl: 'https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_12_151_2262.html',
      },
      {
        id: 'fiscalisation',
        appliesWhen: 'An in-scope domestic eRačun is issued or received',
        records: 'Obtain original structured invoice, issuer/recipient OIB, required line KPD codes, fiscalisation'
          + ' acknowledgements and status. Check the 2026 VAT-payer issue/receive mandate and phase-in for other'
          + ' covered taxpayers. An invoice hash proves neither delivery nor fiscalisation.',
        authorityUrl: 'https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_06_89_1233.html',
      },
      {
        id: 'eizvjestavanje',
        appliesWhen: 'An in-scope eRačun was rejected by the recipient or collected by the issuer',
        records: 'Match invoice and OIBs to rejection date/reason or collection date/amount/method and operator'
          + ' acknowledgement. The reporting deadline is the 20th of the following month, separately from PDV.',
        authorityUrl: 'https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_06_89_1233.html',
      },
      {
        id: 'fiscal-archive',
        appliesWhen: 'A fiscalised eRačun qualifies for the statutory retention exception',
        records: 'Verify fiscalisation and retain its original format for six years from the end of the issue year.'
          + ' Classify other ledger evidence against the general eleven-year rule.',
        authorityUrl: 'https://narodne-novine.nn.hr/clanci/sluzbeni/2025_12_151_2254.html',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'hr-pdv-issued-invoice-review.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerRegistrations', 'sellerTaxRegistrations',
          'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines',
          'payments', 'evidenceHash',
        ],
      },
      {
        source: 'credits', filename: 'hr-pdv-invoice-corrections.json', format: 'json',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross', 'lines',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
] as const
