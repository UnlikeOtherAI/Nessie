/** Accountant review prompts and source projections. Statutory submissions need their own evidence. */
export const westAccountantProfiles = [
  {
    country: 'GB',
    review: [
      {
        id: 'vat-account',
        appliesWhen: 'The entity is UK VAT registered for this period.',
        records: 'Tie sales, purchases, tax points, VAT by rate, deductible input tax and adjustments to the VAT account. Confirm the scheme and digital links before MTD submission.',
        authorityUrl: 'https://www.gov.uk/government/publications/vat-notice-70022-making-tax-digital-for-vat/vat-notice-70022-making-tax-digital-for-vat',
      },
      {
        id: 'sterling-vat',
        appliesWhen: 'A document uses a foreign currency and UK VAT is due.',
        records: 'For a full UK invoice under regulation 14(1), check total VAT in sterling. Retain sterling net and VAT by rate for HMRC reconciliation with the tax-point rate.',
        authorityUrl: 'https://www.gov.uk/guidance/foreign-currency-transactions-vat-and-tour-operators',
      },
      {
        id: 'northern-ireland-goods',
        appliesWhen: 'Goods moved between Northern Ireland and the EU.',
        records: 'Obtain dispatch or acquisition evidence, XI and customer VAT numbers and qualifying EC Sales List values. Buyer address alone cannot establish the movement.',
        authorityUrl: 'https://www.gov.uk/register-for-vat/selling-or-moving-goods-between-northern-ireland-and-the-eu',
      },
      {
        id: 'postponed-import-vat',
        appliesWhen: 'The importer used postponed VAT accounting.',
        records: 'Match customs entries to the monthly HMRC postponed import VAT statement and the return for the import date. Flag missing statements.',
        authorityUrl: 'https://www.gov.uk/guidance/complete-your-vat-return-to-account-for-import-vat',
      },
      {
        id: 'error-disclosure',
        appliesWhen: 'A VAT error relates to an already filed period.',
        records: 'Record discovery date, net error and current box 6. Check the £10,000, 1% and £50,000 tests and deliberate-error disclosure before adjusting a return.',
        authorityUrl: 'https://www.gov.uk/guidance/how-to-correct-vat-errors-and-make-adjustments-or-claims-vat-notice-70045',
      },
      {
        id: 'income-tax-updates',
        appliesWhen: 'A sole trader or landlord is within MTD for Income Tax from 6 April 2026.',
        records: 'Keep dated income and expenses by business and property source for cumulative quarterly updates. Confirm qualifying income and exemptions separately.',
        authorityUrl: 'https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax/using-making-tax-digital-for-income-tax-for-the-first-time',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'gb-output-vat-working-lines.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerTaxRegistrations', 'currency', 'net', 'tax', 'gross',
          'lines', 'payments', 'evidenceHash',
        ],
      },
      {
        source: 'movements', filename: 'gb-sterling-conversion-evidence.csv', format: 'csv',
        fields: [
          'id', 'accountId', 'date', 'receiptId', 'currency', 'amount', 'reportCurrency',
          'reportAmount', 'rate', 'rateDate', 'rateSource', 'rateRevision', 'exclusion',
        ],
      },
    ],
  },
  {
    country: 'IE',
    review: [
      {
        id: 'vat-three',
        appliesWhen: 'The entity has an Irish VAT3 period.',
        records: 'Reconcile T1 and T2 to source VAT, T3 or T4 to the balance. Use the assigned taxable period and basis. Confirm deductible input, including supported imports.',
        authorityUrl: 'https://www.revenue.ie/en/vat/accounting-for-vat/how-to-account-for-value-added-tax/completing-vat3-return.aspx',
      },
      {
        id: 'trading-details',
        appliesWhen: 'An Irish VAT-registered business prepares its annual RTD.',
        records: 'Carry net values by VAT rate and separate sales, purchases for resale and other deductible purchases across monthly closes. Confirm purchase purpose from invoices.',
        authorityUrl: 'https://www.revenue.ie/en/vat/accounting-for-vat/how-to-account-for-value-added-tax/when-vat-becomes-payable.aspx',
      },
      {
        id: 'foreign-invoices',
        appliesWhen: 'Irish VAT invoices were issued in a foreign currency.',
        records: 'Preserve the euro equivalents and Central Bank selling rate at the time the invoice was due, or evidence of Revenue agreement to the method used.',
        authorityUrl: 'https://www.revenue.ie/en/vat/vat-records-invoices-credit-notes/invoices/information-required-vat-invoice.aspx',
      },
      {
        id: 'eu-returns',
        appliesWhen: 'Qualifying EU transactions or postponed imports occurred.',
        records: 'Separate E1/E2 goods and ES1/ES2 services. Reconcile PA1 to customs value plus duty. Obtain movement, service and customs evidence outside invoice totals.',
        authorityUrl: 'https://www.revenue.ie/en/vat/accounting-for-vat/how-to-account-for-value-added-tax/completing-vat3-return.aspx',
      },
      {
        id: 'vies-statement',
        appliesWhen: 'Supplies to VAT-registered EU customers qualify for VIES.',
        records: 'Check customer VAT IDs and country, qualifying goods or service evidence and credit notes against the separate VIES statement.',
        authorityUrl: 'https://www.revenue.ie/en/customs/businesses/importing-exporting/vies-intrastat-mutual-assistance-vima/index.aspx',
      },
      {
        id: 'vat-three-amendment',
        appliesWhen: 'An accepted VAT3 needs correction.',
        records: 'Preserve original amounts, corrected period figures and source notes. Use the additional-period amendment in ROS after processing and keep both receipts.',
        authorityUrl: 'https://www.revenue.ie/en/online-services/services/ros/ros-help/something-is-not-working/issues-completing-and-submitting-returns/unable-to-amend-a-return.aspx',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'ie-rtd-sales-rate-evidence.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerTaxRegistrations', 'currency', 'net', 'tax', 'gross',
          'lines', 'payments',
        ],
      },
      {
        source: 'receipts', filename: 'ie-rtd-purchase-evidence.json', format: 'json',
        fields: [
          'id', 'date', 'supplierName', 'number', 'currency', 'amount', 'lines', 'storedHash',
          'voidedAt',
        ],
      },
      {
        source: 'credits', filename: 'ie-vat-adjustment-evidence.json', format: 'json',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'buyerTaxIdentifier', 'reason',
          'currency', 'net', 'tax', 'gross', 'lines',
        ],
      },
    ],
  },
  {
    country: 'FR',
    review: [
      {
        id: 'french-books',
        appliesWhen: 'The enterprise keeps French commercial accounting records.',
        records: 'Obtain French euro books and source documents. Trace journal ID, date, account, amount and direction to the actual piece reference and ledger account code.',
        authorityUrl: 'https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006219327/2026-07-06',
      },
      {
        id: 'periodic-vat',
        appliesWhen: 'The taxpayer files CA3 or CA12 for the period.',
        records: 'Confirm tax regime, instalments, due date and deductible VAT. Separate collections on services, domestic supplies, EU acquisitions, imports and fixed assets.',
        authorityUrl: 'https://www.impots.gouv.fr/professionnel/les-regimes-dimposition-la-tva',
      },
      {
        id: 'service-collections',
        appliesWhen: 'French VAT on a service or advance is due on collection.',
        records: 'This schedule starts from invoices issued in the month. Match dated settlements to bank or cash receipts, including earlier invoices and unallocated advances. Check reversals, VAT by rate and any option for debits.',
        authorityUrl: 'https://bofip.impots.gouv.fr/bofip/13901-PGP.html/identifiant%3DBOI-TVA-DECLA-20-30-60-20260930',
      },
      {
        id: 'structured-invoicing',
        appliesWhen: 'Goods or services fall within the French domestic B2B mandate for the relevant cohort.',
        records: 'From September 2026 check reception, and issuance by large and intermediate enterprises. SMEs generally issue from September 2027. Obtain the platform original and status.',
        authorityUrl: 'https://www.impots.gouv.fr/professionnel/questions/partir-de-quand-suis-je-concerne-par-la-reforme-de-la-facturation',
      },
      {
        id: 'transaction-reporting',
        appliesWhen: 'A taxpayer in an active e-reporting cohort has covered consumer or international transactions, or reportable service collections.',
        records: 'Separate dates and VAT rates for transactions and actual settlements. Monthly normal filers report transactions in three windows and payments monthly. Obtain platform receipts.',
        authorityUrl: 'https://www.impots.gouv.fr/sites/default/files/media/1_metier/2_professionnel/EV/2_gestion/290_facturation_electronique/japprof_frequences-et-delais-de-transmission.pdf#page=1',
      },
      {
        id: 'audit-file',
        appliesWhen: 'The tax authority requests computerised books during an audit.',
        records: 'Obtain the prescribed FEC from the validated accounting system for the audit period. Journal rows alone lack statutory fields, including supporting-piece references.',
        authorityUrl: 'https://www.impots.gouv.fr/fichiers-standards-des-ecritures-comptables',
      },
      {
        id: 'simplified-transition',
        appliesWhen: 'A general simplified VAT filer is closing FY 2026 or a non-calendar 2026/27 year.',
        records: 'Check the final CA12 and transition to CA3. The annual CA12 for 31 December 2026 is due 4 May 2027. Agricultural and non-calendar cases have different rules.',
        authorityUrl: 'https://www.impots.gouv.fr/actualite/le-regime-simplifie-dimposition-la-tva-est-supprime-compter-du-1er-janvier-2027',
      },
    ],
    schedules: [
      {
        source: 'journal', filename: 'fr-journal-working-entries.csv', format: 'csv',
        fields: [
          'bookId', 'journalId', 'id', 'position', 'sequence', 'date', 'accountId', 'memo',
          'currency', 'side', 'amount', 'reversesId',
        ],
      },
      {
        source: 'invoices', filename: 'fr-service-collections-review.json', format: 'json',
        fields: [
          'id', 'number', 'buyerCountry', 'buyerTaxIdentifier', 'issueDate', 'currency', 'net',
          'supplyKind', 'tax', 'gross', 'lines', 'allocations', 'payments', 'outstanding',
        ],
      },
      {
        source: 'credits', filename: 'fr-avoir-links.csv', format: 'csv',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'currency', 'net', 'tax', 'gross',
          'reason', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'BE',
    review: [
      {
        id: 'vat-books',
        appliesWhen: 'The entity keeps Belgian VAT books.',
        records: 'Reconcile incoming and outgoing book sequences and daily receipts where applicable. Check VAT grids, euro VAT, recoverability, evidence and establishment.',
        authorityUrl: 'https://www.ejustice.just.fgov.be/eli/arrete/1992/12/29/1992003823/justel',
      },
      {
        id: 'structured-invoice',
        appliesWhen: 'From January 2026 the domestic transaction falls under the Belgian B2B mandate.',
        records: 'Obtain original Peppol BIS UBL or a mutually agreed compliant alternative and its delivery evidence. Check Article 44, non-established and sector exceptions.',
        authorityUrl: 'https://efacture.belgium.be/fr/article/pour-qui-la-facturation-electronique-deviendra-t-elle-obligatoire',
      },
      {
        id: 'structured-credit',
        appliesWhen: 'A credit or debit note modifies an original structured invoice.',
        records: 'Preserve the structured correction in the original format and its reference. Check the original format when a 2026 credit relates to a 2025 invoice.',
        authorityUrl: 'https://efacture.belgium.be/fr/FAQ/questions-specifiques-sur-la-facturation-electronique',
      },
      {
        id: 'intervat-period',
        appliesWhen: 'A periodic VAT return is due or a previously filed period has an error.',
        records: 'Confirm monthly 20th or quarterly 25th deadline and the actual calendar. After the statutory deadline put qualifying material errors on the next return.',
        authorityUrl: 'https://finances.belgium.be/sites/default/files/downloads/nouvelle-chaine-tva-20250131.pdf#page=4',
      },
      {
        id: 'invoice-archive',
        appliesWhen: 'Belgian VAT invoices or copies need archiving.',
        records: 'Keep invoice evidence for seven years from 1 January following issue. Identify qualifying property adjustment records requiring 15 or 25 years.',
        authorityUrl: 'https://efacture.belgium.be/fr/article/comment-conserver-des-factures-recues-la-facturation-electronique',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'be-outgoing-invoice-register-review.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'sellerCountry', 'sellerTaxRegistrations', 'buyerName',
          'buyerCountry', 'buyerTaxIdentifier', 'currency', 'net', 'tax', 'gross', 'lines',
          'evidenceHash',
        ],
      },
      {
        source: 'credits', filename: 'be-structured-credit-links.csv', format: 'csv',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'reason', 'evidenceHash',
        ],
      },
      {
        source: 'receipts', filename: 'be-incoming-evidence-review.json', format: 'json',
        fields: [
          'id', 'date', 'number', 'supplierName', 'currency', 'amount', 'lines', 'mime',
          'storedHash', 'voidedAt',
        ],
      },
    ],
  },
  {
    country: 'NL',
    review: [
      {
        id: 'vat-basis',
        appliesWhen: 'The entity has a Dutch VAT return period.',
        records: 'Confirm KOR participation or applicable return and invoice or cash basis. Reconcile invoices or receipts and deductible purchases to return sections.',
        authorityUrl: 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/administratie_bijhouden/wat_administreert_u_voor_de_btw/wat_administreert_u_voor_de_btw',
      },
      {
        id: 'icp',
        appliesWhen: 'The entity makes qualifying supplies of goods or services to another EU member state.',
        records: 'Verify customer VAT ID, destination, goods or services and euro value. Check the €50,000 quarterly goods threshold, prior quarters and separate ICP period.',
        authorityUrl: 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/zakendoen_met_het_buitenland/goederen_en_diensten_naar_andere_eu_landen/opgaaf_icp/tijdvak_opgaaf_icp/tijdvak_opgaaf_icp',
      },
      {
        id: 'ecb-or-customs',
        appliesWhen: 'An EU acquisition or import is denominated in another currency.',
        records: 'Document the permitted euro conversion at chargeability for acquisitions and the customs conversion for imports. Establish the applicable date from the transaction.',
        authorityUrl: 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/internationaal/btw_voor_buitenlandse_ondernemers/btw_berekenen/btw_berekenen',
      },
      {
        id: 'suppletie',
        appliesWhen: 'Filed Dutch VAT figures require correction.',
        records: 'Record amount and discovery date. Up to €1,000 may go in the next return. Larger corrections require Suppletie btw as soon as possible and within eight weeks.',
        authorityUrl: 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_aangifte_doen_en_betalen/aangifte_corrigeren/',
      },
      {
        id: 'public-invoice',
        appliesWhen: 'The customer is the Dutch central government.',
        records: 'Preserve the structured e-invoice and transmission evidence from the invoicing system. A rendering or booked amount does not evidence transmission.',
        authorityUrl: 'https://business.gov.nl/regulations/invoice-requirements/',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'nl-icp-customer-invoice-evidence.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier',
          'currency', 'net', 'tax', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'credits', filename: 'nl-icp-customer-credit-evidence.csv', format: 'csv',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'buyerCountry', 'buyerTaxIdentifier',
          'currency', 'net', 'tax', 'reason',
        ],
      },
    ],
  },
  {
    country: 'LU',
    review: [
      {
        id: 'aed-period',
        appliesWhen: 'The entity is registered for ordinary Luxembourg VAT.',
        records: 'Use the AED notification. Check prior-year turnover and the total of EU goods acquisitions and inbound EU services against €112,000 and €620,000.',
        authorityUrl: 'https://pfi.public.lu/fr/professionnel/tva/en-cours-activite-economique/declarations-tva.html',
      },
      {
        id: 'vat-currency',
        appliesWhen: 'A taxable invoice is issued in a currency other than EUR.',
        records: 'Obtain the original and article 37 conversion. Reconcile euro VAT due or corrected and keep the original currency plus original invoice reference for adjustments.',
        authorityUrl: 'https://pfi.public.lu/dam-assets/pdf/legislation/tva/loi/loi-tva-2026-01-01.pdf#page=96',
      },
      {
        id: 'eu-statement',
        appliesWhen: 'The taxpayer has reportable intra-EU supplies.',
        records: 'Check goods or services, customer VAT number, period, value and credit references. Reconcile statements to the corresponding VAT period.',
        authorityUrl: 'https://guichet.public.lu/en/entreprises/fiscalite/notions-fiscales/principes-echeances/calendrier-fiscal.html',
      },
      {
        id: 'public-contract',
        appliesWhen: 'The sale is under a covered public procurement or concession contract.',
        records: 'From 18 March 2023 all sizes use compliant structured invoices through Peppol or MyGuichet. Obtain contract reference, original and delivery evidence.',
        authorityUrl: 'https://guichet.public.lu/en/entreprises/gestion-juridique-comptabilite/marche-public-concession/facturation/emission-facture-electronique-marche-public-contrat-concession.html',
      },
      {
        id: 'audit-file',
        appliesWhen: 'AED requests a FAIA for the relevant audit year.',
        records: 'Check PCN, electronic bookkeeping, scheme, turnover and transaction volume. Obtain the required native audit export. A trial balance cannot reconstruct the file.',
        authorityUrl: 'https://guichet.public.lu/en/entreprises/fiscalite/impots-benefices/tva/declarations/declaration-tva.html',
      },
      {
        id: 'ecdf-correction',
        appliesWhen: 'An already submitted eCDF VAT declaration needs correction.',
        records: 'Obtain the filed declaration, reconcile changed totals and preserve the original and corrected filing acknowledgements.',
        authorityUrl: 'https://guichet.public.lu/en/entreprises/fiscalite/impots-benefices/tva/declarations/declaration-tva.html',
      },
    ],
    schedules: [
      {
        source: 'trialBalance', filename: 'lu-pcn-account-mapping-review.csv', format: 'csv',
        fields: [
          'bookId', 'throughSequence', 'code', 'name', 'kind', 'currency', 'periodDebit',
          'periodCredit', 'closingDebit', 'closingCredit',
        ],
      },
      {
        source: 'invoices', filename: 'lu-eu-sales-source-lines.json', format: 'json',
        fields: [
          'id', 'number', 'issueDate', 'buyerCountry', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
    ],
  },
  {
    country: 'PT',
    review: [
      {
        id: 'invoice-communication',
        appliesWhen: 'The issuer is subject to Portuguese invoice communication for the month.',
        records: 'Reconcile type, NIFs, series, ATCUD, tax region and status to e-Fatura by the 5th of the next month under the ordinary rule. Obtain the AT acknowledgement.',
        authorityUrl: 'https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00978.aspx',
      },
      {
        id: 'nil-communication',
        appliesWhen: 'No reportable documents were issued in the month.',
        records: 'Check the nil communication and its receipt. The Portal-only exception requires exclusive use of its issuance facility and no active series validation codes.',
        authorityUrl: 'https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00993.aspx',
      },
      {
        id: 'foreign-documents',
        appliesWhen: 'An issued SAF-T source document uses foreign currency.',
        records: 'Retain EUR values and the original ISO currency, foreign gross including tax and exchange details. Obtain statutory files from the invoicing system.',
        authorityUrl: 'https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/questoes_frequentes/pages/faqs-00082.aspx',
      },
      {
        id: 'vat-period',
        appliesWhen: 'A Portuguese periodic VAT return is required.',
        records: 'Check assigned frequency, elections and exclusions. File normally by the 20th of the second month, with June and Q2 due 20 September before calendar adjustments.',
        authorityUrl: 'https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva41.aspx',
      },
      {
        id: 'decreasing-tax',
        appliesWhen: 'A supplier seeks to reduce VAT after a correction.',
        records: 'Obtain the original, rectifying note and evidence the buyer knew of the correction or received reimbursement. Reconcile amounts to the affected VAT period.',
        authorityUrl: 'https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva78.aspx',
      },
      {
        id: 'accounting-file',
        appliesWhen: 'An annual IES/DA accounting SAF-T is requested.',
        records: 'Distinguish monthly invoicing data from the accounting file. Budget Law 73-A/2025 sets accounting submission for periods from 2027, delivered from 2028. Recheck the year.',
        authorityUrl: 'https://diariodarepublica.pt/dr/detalhe/lei/73-a-2025-993270096',
      },
    ],
    schedules: [
      {
        source: 'invoices', filename: 'pt-efatura-issued-document-review.json', format: 'json',
        fields: [
          'id', 'issuerId', 'sellerTaxRegistrations', 'buyerTaxIdentifier', 'number', 'issueDate',
          'currency', 'net', 'tax', 'gross', 'lines', 'evidenceHash',
        ],
      },
      {
        source: 'credits', filename: 'pt-efatura-rectifying-document-review.json', format: 'json',
        fields: [
          'id', 'originalInvoiceId', 'number', 'issueDate', 'buyerTaxIdentifier', 'currency', 'net',
          'tax', 'gross', 'reason', 'lines', 'evidenceHash',
        ],
      },
    ],
  },
] as const
