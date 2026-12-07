/** Country working papers and the evidence an accountant still needs to obtain. */
export const southAccountantProfiles = [
  {
    country: 'BG',
    review: [
      {
        id: 'monthly-books',
        appliesWhen: 'Every month, using the entity’s accounting basis.',
        records: 'Tie dated postings and opening/closing balances to statements and cash totals. Obtain the EIK and original Bulgarian documents.',
        authorityUrl: 'https://www.minfin.bg/upload/45220/ZAKON_za_scetovodstvoto.pdf',
      },
      {
        id: 'currency-changeover',
        appliesWhen: 'BGN evidence or balances cross 1 January 2026, or the declaration relates to a pre-2026 period.',
        records: 'Obtain the original BGN closing and EUR opening trial balances and account-level rounding differences. Reconcile them at 1.95583 BGN per EUR. The movement extract covers recorded transactions only.',
        authorityUrl: 'https://www.evroto.bg/en/euro/business/faq',
      },
      {
        id: 'vat-journals',
        appliesWhen: 'Registered for ordinary Bulgarian VAT during the period.',
        records: 'Obtain complete sales and purchase journals, tax-event dates, import and reverse-charge protocols, credit entitlement and NRA receipt. Reconcile both journals to the monthly VAT declaration due by the 14th.',
        authorityUrl: 'https://nra.bg/wps/wcm/connect/agency/site/uslugi/spravka.deklaraciq',
      },
      {
        id: 'eu-supplies',
        appliesWhen: 'A transaction qualifies for VIES reporting.',
        records: 'Verify customer VAT ID, Member State, supply type, value and transport evidence for the separate VIES deadline on the 14th.',
        authorityUrl: 'https://nra.bg/wps/portal/nra-en/taxes.en/vat.transactions.eu.en/vies.en',
      },
      {
        id: 'saf-t',
        appliesWhen: 'The entity meets the applicable phased SAF-T cohort, beginning 1 January 2026.',
        records: 'Obtain the cohort determination, account and tax mappings, current NRA schema and accepted receipt. Regular monthly data is due by the end of the next month. Assets and inventories have separate triggers.',
        authorityUrl: 'https://nra.bg/wps/portal/nra/proekti/sistema-za-schetovodno-otchitane/sistema-za-schetovodno-otchitane',
      },
      {
        id: 'filed-vat-correction',
        appliesWhen: 'A filed VAT journal contains an omission or incorrect entry.',
        records: 'Identify document, discovery date, tax period and delta. Apply article 126’s pre-deadline replacement or post-deadline omission/notification procedure.',
        authorityUrl: 'https://nra.bg/wps/portal/nra/taxes/dds-v-balgariya/dds-bulgaria',
      },
    ],
    schedules: [
      {
        source: 'movements', filename: 'bg-currency-bridge-working-paper.csv', format: 'csv',
        fields: ['id', 'accountId', 'date', 'description', 'currency', 'amount', 'flow', 'reportCurrency',
          'reportAmount', 'rate', 'rateDate', 'rateSource', 'rateRevision', 'exclusion'],
      },
      {
        source: 'invoices', filename: 'bg-sales-journal-evidence.json', format: 'json',
        fields: ['id', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerName', 'buyerCountry',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash'],
      },
    ],
  },
  {
    country: 'CY',
    review: [
      {
        id: 'monthly-books',
        appliesWhen: 'Every month, under the entity’s accounting basis.',
        records: 'Reconcile EUR book amounts, original currency, journal evidence, cash, bank, assets and liabilities. Obtain the entity’s tax ID and certificate.',
        authorityUrl: 'https://www.gov.cy/mof-tax/en/documents/maintenance-of-books-and-records/',
      },
      {
        id: 'vat-period',
        appliesWhen: 'VAT registration or liability to register applies.',
        records: 'Bridge monthly sales and purchases to the assigned TFA period and return boxes. Obtain tax points, eligible input VAT, customs documents and rate evidence. Check the tenth day of the second month after period end.',
        authorityUrl: 'https://www.gov.cy/media/sites/167/2026/01/ENG-%CE%9F%CE%B4%CE%B7%CE%B3%CF%8C%CF%82-%CE%A6%CE%A0%CE%91.pdf',
      },
      {
        id: 'vies',
        appliesWhen: 'Qualifying intra-EU transactions or an active VIES obligation.',
        records: 'Review customer Member State, VAT ID, type and value against dispatch evidence. If a statement was due last month, check the nil statement or evidence of cessation under article 42Γ(3). VIES is due by the 15th of the next month.',
        authorityUrl: 'https://www.gov.cy/mof-tax/en/documents/vies-vat-information-exchange-system/sychnes-erotiseis-gia-ton-anakefalaiotiko-pinaka-vies/',
      },
      {
        id: 'procurement',
        appliesWhen: 'Invoicing a public body under a covered procurement contract.',
        records: 'Obtain contract reference, structured invoice and receipt from the prescribed channel.',
        authorityUrl: 'https://www.gov.cy/media/sites/14/2024/03/DPA_Factsheets_2022_Cyprus_vFinal_0.pdf#page=24',
      },
      {
        id: 'amendment',
        appliesWhen: 'An already submitted TFA period changes.',
        records: 'Supply the prior receipt, corrected box amounts, reason and approval. Obtain the separate TFA amendment outcome.',
        authorityUrl: 'https://www.gov.cy/mof-tfa/en/documents/user-guide-return-amend/',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'cy-vies-customer-review.csv', format: 'csv',
        fields: ['id', 'number', 'issueDate', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'currency',
          'net', 'tax', 'gross', 'evidenceHash'],
      },
      {
        source: 'receipts', filename: 'cy-input-vat-evidence.json', format: 'json',
        fields: ['id', 'supplierId', 'supplierName', 'number', 'date', 'currency', 'amount', 'lines',
          'storedHash', 'voidedAt'],
      },
    ],
  },
  {
    country: 'ES',
    review: [
      {
        id: 'territory',
        appliesWhen: 'Every month, including supplies with a territorial connection outside common-territory IVA.',
        records: 'Record NIF, establishments, transaction territory, regime and competent authority. Identify IGIC, IPSI or foral allocation from the facts before assigning returns.',
        authorityUrl: 'https://www.boe.es/eli/es/l/1992/12/28/37/con',
      },
      {
        id: 'books',
        appliesWhen: 'Books required under the Commercial Code.',
        records: 'Reconcile the Diario and inventory/annual accounts book. Retain the records and supporting evidence for at least six years after the last entry.',
        authorityUrl: 'https://www.boe.es/eli/es/rd/1885/08/22/%281%29/con',
      },
      {
        id: 'modelo-303',
        appliesWhen: 'Common-territory Modelo 303 applies.',
        records: 'Bridge issue/receipt books to EUR tax bases, rates, deductible VAT and the assigned monthly or quarterly period. Request deduction dates, investment schedules and previous receipt where applicable.',
        authorityUrl: 'https://sede.agenciatributaria.gob.es/Sede/iva/presentar-declaracion-iva-modelo-303/plazo-presentacion-modelo-303.html',
      },
      {
        id: 'sii',
        appliesWhen: 'SII enrolment applies by obligation or election.',
        records: 'Obtain reporting keys, dates, acceptance status, rejections and corrections. Compare to the declared book on the short statutory clock, usually four days excluding weekends and national holidays.',
        authorityUrl: 'https://sede.agenciatributaria.gob.es/Sede/en_gb/impuestos-tasas/iva/iva-libros-registro-iva-traves-aeat/preguntas-frecuentes/1-cuestiones-generales.html',
      },
      {
        id: 'foral-batuz',
        appliesWhen: 'Bizkaia’s Batuz rules apply to the entity for the period.',
        records: 'Match TicketBAI references and LROE entries to the provincial records. Obtain the relevant foral receipt and check any other applicable province separately.',
        authorityUrl: 'https://www.bizkaia.eus/documents/d/departamento-euskera-y-cultura/batuz_presentacion_24112025_entidadesambitodeporte',
      },
      {
        id: 'rectification',
        appliesWhen: 'The accountant identifies an error in a previously submitted 303.',
        records: 'Record tax delta, period and original receipt. For September or Q3 2024 onward check the rectifying 303 route and exceptions.',
        authorityUrl: 'https://sede.agenciatributaria.gob.es/Sede/iva/presentar-declaracion-iva-modelo-303/errores-declaracion.html',
      },
      {
        id: 'b2b-invoice-phase',
        appliesWhen: 'A domestic B2B invoice may fall within RD 238/2026.',
        records: 'Obtain buyer establishment and prior-year turnover. Test the 12- or 24-month phase from the implementing order effective 6 October 2026.',
        authorityUrl: 'https://www.boe.es/eli/es/rd/2026/03/25/238/con',
      },
      {
        id: 'invoicing-software',
        appliesWhen: 'The entity uses invoicing software covered by RRSIF.',
        records: 'Obtain the software regime and taxpayer type. Check the 1 January or 1 July 2027 application dates separately from SII and B2B invoice exchange.',
        authorityUrl: 'https://sede.agenciatributaria.gob.es/Sede/iva/sistemas-informaticos-facturacion-verifactu/preguntas-frecuentes.html',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'es-issued-invoice-book-evidence.json', format: 'json',
        fields: ['id', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerName', 'buyerCountry',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash'],
      },
      {
        source: 'credits', filename: 'es-rectifying-document-links.csv', format: 'csv',
        fields: ['id', 'originalInvoiceId', 'number', 'issueDate', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'reason', 'evidenceHash'],
      },
    ],
  },
  {
    country: 'GR',
    review: [
      {
        id: 'accounting-books',
        appliesWhen: 'Every month, using the business’s single- or double-entry basis.',
        records: 'Obtain AFM, commencement date, income/expense book or journal, ledgers and trial balance. Tie balances to the source documents and preserve retrievable accounting records for at least five years after period end.',
        authorityUrl: 'https://www.aade.gr/en/services-information/useful-guides/commencement-business-activity/keeping-accounting-books',
      },
      {
        id: 'return-period',
        appliesWhen: 'Registered under the normal VAT regime.',
        records: 'Reconcile to the monthly or quarterly period and obtain the actual election. Single-entry start dates from 2024 onward can require monthly returns under A.1049/2025. Check 24-month election eligibility.',
        authorityUrl: 'https://aade.gr/sites/default/files/2025-04/a1049_2025fek.pdf',
      },
      {
        id: 'vat-bridge',
        appliesWhen: 'VAT return or F4/F5 recapitulative tables apply.',
        records: 'Bridge EUR VAT bases and deductions to Form 050, due on the last working day of the following month. Obtain VAT IDs and transport evidence for reportable EU transactions due on the 26th.',
        authorityUrl: 'https://www.aade.gr/en/vat-vies-returns',
      },
      {
        id: 'mydata',
        appliesWhen: 'Invoices, credits or classifications must be transmitted to myDATA.',
        records: 'Match source documents to AFM, classification, registration MARK, any original/cancellation MARK and AADE response. Request missing identifiers and reconcile discrepancies before amending a return.',
        authorityUrl: 'https://aade.gr/sites/default/files/2024-10/ENG_myDATA%20API%20Documentation%20v1.0.9_official_erp.pdf',
      },
      {
        id: 'einvoice-cohort',
        appliesWhen: 'The business issues invoices within Greece’s mandatory electronic-invoicing scope.',
        records: 'Obtain 2023 gross revenue, issuance channel and commencement declaration. Confirm 2 March or 2 November 2026 cohort and eligibility for the second cohort transition.',
        authorityUrl: 'https://www.aade.gr/en/mandatory-electronic-invoicing-digital-goods-movement-documents-frequently-asked-questions-answers',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'gr-mydata-invoice-reconciliation.json', format: 'json',
        fields: ['id', 'issuerId', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerName',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash'],
      },
      {
        source: 'credits', filename: 'gr-mydata-credit-links.csv', format: 'csv',
        fields: ['id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross', 'reason',
          'evidenceHash'],
      },
    ],
  },
  {
    country: 'IT',
    review: [
      {
        id: 'monthly-books',
        appliesWhen: 'Every month, following the ordinary, simplified or forfettario regime.',
        records: 'Obtain codice fiscale, partita IVA and regime. Tie cash, bank and open items to postings. Obtain the journal and inventory book where required and track the ten-year civil record period.',
        authorityUrl: 'https://www.normattiva.it/eli/id/1942/04/04/042U0262/CONSOLIDATED/20260614',
      },
      {
        id: 'sdi',
        appliesWhen: 'Transaction is within SdI invoicing scope.',
        records: 'Match invoice series, type and IVA or natura to original XML, IdSdI and delivery or rejection status. Obtain tax point and statutory clock, generally 12 days for an immediate invoice.',
        authorityUrl: 'https://www.agenziaentrate.gov.it/portale/documents/20143/451259/Guida_compilazione-FE-Esterometro-V_1.9_2024-03-05.pdf',
      },
      {
        id: 'variation-note',
        appliesWhen: 'An issued invoice changes or the transmission is rejected.',
        records: 'Obtain the original reference, reason, linked nota di variazione or reissued XML, and SdI response. A rejection and a credit on an issued invoice need different evidence.',
        authorityUrl: 'https://assistenzafe.agenziaentrate.gov.it/FatturazioneUIKIT/fatture-e-corrispettiviassistenza-on-line-9.html',
      },
      {
        id: 'preservation',
        appliesWhen: 'Electronic invoices were issued or received.',
        records: 'Obtain the compliant preservation archive evidence under article 39, in addition to the original XML and readable copy.',
        authorityUrl: 'https://agenziaentrate.gov.it/portale/web/guest/aree-tematiche/fatturazione-elettronica/guida-fatturazione-elettronica/come-predisporre-inviare-ricevere-fe/come-si-conservano-fe',
      },
      {
        id: 'settlement',
        appliesWhen: 'Periodic IVA settlement applies.',
        records: 'Reconcile VAT register amounts and carried credit to the payment obligation and F24 receipt. Check monthly payment on the 16th, or the entity’s quarterly calendar.',
        authorityUrl: 'https://www1.agenziaentrate.gov.it/servizi/scadenzario/main.php?chi=10&come=507&cosa=11100&entroil=16-09-2025&op=4&vista=0',
      },
      {
        id: 'lipe',
        appliesWhen: 'Liability for quarterly LIPE communication applies.',
        records: 'Link each settlement to the relevant quarter and accepted LIPE. Check any Q4 annual-return option and the authority calendar. Obtain the original receipt and revised figures for corrections.',
        authorityUrl: 'https://www1.agenziaentrate.gov.it/servizi/scadenzario/main.php/main.php?chi=1595&come=554&cosa=11746&entroil=30-09-2026&op=4',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'it-sdi-document-matching.json', format: 'json',
        fields: ['id', 'issuerId', 'issuerVersion', 'number', 'issueDate', 'sellerTaxRegistrations', 'buyerName',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash'],
      },
      {
        source: 'credits', filename: 'it-variation-note-links.csv', format: 'csv',
        fields: ['id', 'originalInvoiceId', 'number', 'issueDate', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'reason', 'evidenceHash'],
      },
    ],
  },
  {
    country: 'MT',
    review: [
      {
        id: 'monthly-books',
        appliesWhen: 'Every month, using the entity’s accounting basis.',
        records: 'Reconcile EUR and original amounts, receipts/payments and bank balances. Companies need assets, liabilities and inventory evidence where applicable and generally retain accounting records for ten years.',
        authorityUrl: 'https://legislation.mt/getpdf/6a1836349844fb1e280ec744#page=109',
      },
      {
        id: 'article-10',
        appliesWhen: 'The entity is registered under article 10.',
        records: 'Reconcile issued tax invoices or fiscal receipts, deductible input tax and assigned return. Check the electronic deadline, ordinarily the 22nd of the second month after period end, and any direction from MTCA.',
        authorityUrl: 'https://mtca.gov.mt/docs/default-source/documents/registrations-and-de-registrations-faqs.pdf',
      },
      {
        id: 'sme',
        appliesWhen: 'Article 11 or article 11A SME relief applies.',
        records: 'Track domestic turnover, fiscal receipts and annual declaration. For cross-border relief obtain EX identification, participating states and quarterly turnover evidence. Check the election and effective date.',
        authorityUrl: 'https://mtca.gov.mt/docs/default-source/documents/registrations-and-de-registrations-faqs.pdf',
      },
      {
        id: 'article-12',
        appliesWhen: 'An acquisition or service triggers article 12 registration or accounting.',
        records: 'Obtain supplier country and VAT ID, place of supply, dispatch evidence and reverse-charge calculation. Validate the goods threshold and separate services rule.',
        authorityUrl: 'https://mtca.gov.mt/docs/default-source/documents/registrations-and-de-registrations-faqs.pdf',
      },
      {
        id: 'correction',
        appliesWhen: 'A filed VAT return requires correction.',
        records: 'Identify the original period, receipt, supporting credit or invoice and revised totals. Obtain the MTCA correction acknowledgement.',
        authorityUrl: 'https://mtca.gov.mt/1/top-level-menu-bar/eservices/vat',
      },
      {
        id: 'retention',
        appliesWhen: 'VAT records are present.',
        records: 'Apply the six-year VAT period with the later start for late/corrected returns or capital goods, and ten-year electronic retention for intra-EU distance sales of goods.',
        authorityUrl: 'https://mtca.gov.mt/business-tax/vat1/vat-compliance/vat-records',
      },
    ],
    schedules: [
      {
        source: 'receipts', filename: 'mt-purchase-document-reconciliation.json', format: 'json',
        fields: ['id', 'date', 'supplierId', 'supplierName', 'number', 'currency', 'amount', 'lines', 'filename',
          'storedHash', 'voidedAt'],
      },
      {
        source: 'invoices', filename: 'mt-sales-turnover-evidence.csv', format: 'csv',
        fields: ['id', 'number', 'issueDate', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'currency',
          'net', 'tax', 'gross', 'evidenceHash'],
      },
    ],
  },
  {
    country: 'RO',
    review: [
      {
        id: 'trial-balance',
        appliesWhen: 'Entity keeps double-entry books under Law 82/1991.',
        records: 'Reconcile monthly balanța de verificare with the journal and general ledger, cash and bank statements. Obtain statutory RON balances and source currency details.',
        authorityUrl: 'https://static.anaf.ro/static/3/Cluj/20250130125754_cj_modif_l82_30ian2025.pdf',
      },
      {
        id: 'vat-control',
        appliesWhen: 'Registered for ordinary Romanian VAT.',
        records: 'Reconcile D300 to purchase and sales journals and the fiscal period, generally due by the 25th. Confirm whether a taxable intra-EU acquisition changes quarterly reporting to monthly.',
        authorityUrl: 'https://static.anaf.ro/static/10/Anaf/formulare/D300_OPANAF_174_2026.pdf',
      },
      {
        id: 'domestic-eu-statements',
        appliesWhen: 'D394 or D390 reporting applies.',
        records: 'Separate domestic transactions and EU partner VAT IDs, categories and goods movement evidence. Verify D394 by the 30th or shorter month end, and D390 by the 25th.',
        authorityUrl: 'https://static.anaf.ro/static/10/Iasi/material_informativ_23-11-2026.pdf#page=62',
      },
      {
        id: 'efactura',
        appliesWhen: 'Transaction falls within mandatory RO e-Factura scope.',
        records: 'Obtain original XML, upload index, sealed response or rejection and any correction. From 1 January 2026 check five working days from issue and the cap measured from the statutory issue deadline.',
        authorityUrl: 'https://static.anaf.ro/static/3/Galati/20260202132103_termen%20transmitere%20factura%20electronica.pdf',
      },
      {
        id: 'saf-t',
        appliesWhen: 'Entity is within its D406 cohort under Order 1783/2021, including covered small taxpayers from January 2025.',
        records: 'Obtain current ANAF schema, mapped journals and master data, validation and submission receipt. Regular data is monthly/quarterly, assets annual and stock data on request.',
        authorityUrl: 'https://static.anaf.ro/static/3/Cluj/20250627121421_cj_saft_27iun2025pdf.pdf',
      },
      {
        id: 'material-errors',
        appliesWhen: 'An already filed D300 needs correction.',
        records: 'Quantify the delta, original receipt and reason. Obtain the accountant’s classification between a regularisation and a request under the material-error procedure.',
        authorityUrl: 'https://static.anaf.ro/static/10/Anaf/legislatie/OPANAF_3604_2015.pdf',
      },
      {
        id: 'retention',
        appliesWhen: 'Statutory registers and supporting financial accounting records are held.',
        records: 'Track five years from 1 July of the year after the financial year of creation and identify evidence subject to longer retention.',
        authorityUrl: 'https://static.anaf.ro/static/10/Anaf/legislatie/OMF_1447_2023.pdf',
      },
    ],
    schedules: [
      {
        source: 'trialBalance', filename: 'ro-balanta-de-verificare-working-paper.csv', format: 'csv',
        fields: ['bookId', 'throughSequence', 'code', 'name', 'kind', 'currency', 'periodDebit', 'periodCredit',
          'closingDebit', 'closingCredit'],
      },
      {
        source: 'invoices', filename: 'ro-efactura-document-matching.json', format: 'json',
        fields: ['id', 'number', 'issueDate', 'sellerRegistrations', 'sellerTaxRegistrations', 'buyerName',
          'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash'],
      },
    ],
  },
] as const
