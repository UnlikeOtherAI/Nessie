import type {
  ComplianceCadence,
  ComplianceExportFormat,
  ComplianceObligationCategory,
  CountryCatalogueEntry,
  CountryExportObligationSpec,
  CountryNationalRegisterSpec,
} from '@nessie/schemas/finance-compliance'

export type NorthSouthEastCountryCode =
  | 'DK' | 'SE' | 'FI' | 'EE' | 'LV' | 'LT'
  | 'ES' | 'PT' | 'IT' | 'GR' | 'CY' | 'MT'
  | 'RO' | 'BG' | 'HR' | 'SI'

const R_STD = [30, 14, 7, 3, 1]
const R_FAST = [14, 7, 3, 1]
const R_ANNUAL = [60, 30, 14, 7, 1]

function exp(
  obligationCode: string,
  title: string,
  category: ComplianceObligationCategory,
  exportFormat: ComplianceExportFormat,
  exportDialect: string,
  authority: string,
  cadence: ComplianceCadence,
  dueRuleSummary: string,
  defaultReminderDays: number[] = R_STD,
): CountryExportObligationSpec {
  return {
    obligationCode,
    title,
    category,
    exportFormat,
    exportDialect,
    authority,
    cadence,
    dueRuleSummary,
    defaultReminderDays,
  }
}

function reg(
  registerCode: string,
  registerName: string,
  countryCode: NorthSouthEastCountryCode,
  supportsAutoApi: boolean,
  apiKind: 'public_open_api' | 'keyed_api' | 'manual_or_agent',
  portalUrlTemplate: string,
  lookupHelp: string,
  publishedSignals: string[],
): CountryNationalRegisterSpec {
  return {
    registerCode,
    registerName,
    countryCode,
    supportsAutoApi,
    apiKind,
    portalUrlTemplate,
    lookupHelp,
    publishedSignals,
  }
}

const SIG_STD = ['legal_name', 'status', 'registered_address', 'annual_accounts']

export const NORTH_SOUTH_EAST_CATALOGUE: Record<NorthSouthEastCountryCode, CountryCatalogueEntry> = {
  DK: {
    countryCode: 'DK',
    countryName: 'Denmark',
    currency: 'DKK',
    taxAuthority: 'Skattestyrelsen',
    exports: [
      exp('dk_moms', 'VAT Return (Moms)', 'vat', 'xml', 'Skattestyrelsen TastSelv Moms XML', 'Skattestyrelsen', 'quarterly', '1st of 3rd month after quarter end'),
      exp('dk_saft', 'SAF-T DK / NemHandel Export', 'saft_export', 'xml', 'Bogføringsloven SAF-T DK / OIOUBL XML', 'Erhvervsstyrelsen', 'annual', 'Digital bookkeeping archive; delivered on request', R_ANNUAL),
      exp('dk_cit_di', 'Corporate Tax Return (DI)', 'cit', 'portal', 'Skattestyrelsen DI Selskabsskat', 'Skattestyrelsen', 'annual', '30 June following FY (6 months post-FY)', R_ANNUAL),
      exp('dk_annual_accounts', 'Annual Report (Årsrapport)', 'annual_accounts', 'xbrl', 'Erhvervsstyrelsen Årsrapport XBRL', 'Erhvervsstyrelsen', 'annual', '6 months after FY end', R_ANNUAL),
      exp('dk_eindkomst', 'Monthly Payroll (eIndkomst)', 'payroll', 'xml', 'Skattestyrelsen eIndkomst XML', 'Skattestyrelsen', 'monthly', '10th of following month', R_FAST),
      exp('dk_eu_salg', 'EU Sales Without VAT', 'ec_sales', 'csv', 'Skattestyrelsen EU-salg uden moms CSV', 'Skattestyrelsen', 'quarterly', '25th of month after quarter end', R_FAST),
    ],
    registers: [
      reg('dk_cvr', 'Virk CVR (Business Register)', 'DK', false, 'manual_or_agent', 'https://datacvr.virk.dk/enhed/virksomhed/{id}', '8-digit CVR number, e.g. 10150817.', ['legal_name', 'status', 'registered_address', 'annual_accounts', 'officers']),
    ],
  },
  SE: {
    countryCode: 'SE',
    countryName: 'Sweden',
    currency: 'SEK',
    taxAuthority: 'Skatteverket',
    exports: [
      exp('se_moms', 'VAT Return (Momsdeklaration)', 'vat', 'xml', 'Skatteverket eSKD Moms XML', 'Skatteverket', 'quarterly', '12th of 2nd month after quarter end'),
      exp('se_sie4', 'SIE4 Accounting Exchange File', 'saft_export', 'sie4', 'SIE4 Standard Accounting File (.se)', 'Skatteverket / FAR', 'annual', 'Annual close and accountant handoff', R_ANNUAL),
      exp('se_ink2', 'Corporate Tax Return (INK2)', 'cit', 'xml', 'Skatteverket INK2 XML', 'Skatteverket', 'annual', '1 July for calendar FY (6 months post-FY)', R_ANNUAL),
      exp('se_annual_accounts', 'Annual Report (Årsredovisning)', 'annual_accounts', 'xbrl', 'Bolagsverket iXBRL Årsredovisning', 'Bolagsverket', 'annual', '7 months after FY end', R_ANNUAL),
      exp('se_agi', 'Monthly Employer Return (AGI)', 'payroll', 'xml', 'Skatteverket AGI XML', 'Skatteverket', 'monthly', '12th of following month', R_FAST),
      exp('se_ps', 'EU Recap Statement', 'ec_sales', 'xml', 'Skatteverket Periodisk sammanställning XML', 'Skatteverket', 'quarterly', '25th of month after quarter end', R_FAST),
    ],
    registers: [
      reg('se_bolagsverket', 'Bolagsverket', 'SE', false, 'manual_or_agent', 'https://foretagsinfo.bolagsverket.se/sok-foretagsinformation-web/foretag/{id}', '10-digit organisationsnummer (e.g. 5560123456).', SIG_STD),
    ],
  },
  FI: {
    countryCode: 'FI',
    countryName: 'Finland',
    currency: 'EUR',
    taxAuthority: 'Verohallinto (OmaVero / Tulorekisteri)',
    exports: [
      exp('fi_alv', 'VAT Return (OmaVero ALV)', 'vat', 'xml', 'Verohallinto OmaVero ALV XML', 'Verohallinto', 'monthly', '12th of 2nd following month'),
      exp('fi_finvoice', 'Finvoice 3.0 e-Invoicing', 'einvoice', 'xml', 'Finvoice 3.0 / TEAPPSXML 3.0', 'Verohallinto', 'real_time', 'B2G mandatory & standard B2B e-invoice', R_STD),
      exp('fi_cit_6b', 'Corporate Tax Return (Form 6B)', 'cit', 'xml', 'Verohallinto Form 6B XML', 'Verohallinto', 'annual', '4 months after FY end', R_ANNUAL),
      exp('fi_annual_accounts', 'Annual Accounts (Tilinpäätös)', 'annual_accounts', 'xbrl', 'PRH Tilinpäätös iXBRL', 'PRH', 'annual', '8 months after FY end (2M post-AGM)', R_ANNUAL),
      exp(
        'fi_tulorekisteri',
        'Earnings Payment Report',
        'payroll',
        'xml',
        'Tulorekisteri Payroll XML',
        'Tulorekisteri',
        'event_triggered',
        '5 days after payment date (summary 5th M+1)',
        R_FAST,
      ),
      exp('fi_eu_summary', 'VAT EU Recapitulative Statement', 'ec_sales', 'xml', 'OmaVero EU Summary XML', 'Verohallinto', 'monthly', '20th of following month', R_FAST),
    ],
    registers: [
      reg('fi_prh_ytj', 'PRH / YTJ (Business Information System)', 'FI', true, 'public_open_api', 'https://tietopalvelu.ytj.fi/yritys/{id}', 'Business ID (Y-tunnus), e.g. 0112038-9.', ['legal_name', 'status', 'registered_address', 'vat_status']),
    ],
  },
  EE: {
    countryCode: 'EE',
    countryName: 'Estonia',
    currency: 'EUR',
    taxAuthority: 'EMTA (Maksu- ja Tolliamet)',
    exports: [
      exp('ee_kmd', 'VAT Return (KMD)', 'vat', 'xml', 'EMTA KMD XML', 'EMTA', 'monthly', '20th of following month'),
      exp('ee_kmd_inf', 'VAT Invoice Annex (KMD INF)', 'vat_ledger', 'xml', 'EMTA KMD INF XML', 'EMTA', 'monthly', '20th of following month', R_FAST),
      exp('ee_tsd', 'Payroll & Income Tax Return (TSD)', 'payroll', 'xml', 'EMTA TSD XBRL GL XML', 'EMTA', 'monthly', '10th of following month', R_FAST),
      exp('ee_cit_tsd', 'Distributed Profit Tax (TSD Annex 7)', 'cit', 'xml', 'EMTA TSD Annex 7 XML', 'EMTA', 'monthly', '10th of month after profit distribution', R_STD),
      exp('ee_annual_accounts', 'Annual Report (Majandusaasta aruanne)', 'annual_accounts', 'xbrl', 'e-Äriregister XBRL Report', 'RIK / e-Äriregister', 'annual', '6 months after FY end', R_ANNUAL),
      exp('ee_vd', 'Intra-EU Supply Report (VD)', 'ec_sales', 'xml', 'EMTA VD XML', 'EMTA', 'monthly', '20th of following month', R_FAST),
    ],
    registers: [
      reg('ee_ariregister', 'e-Äriregister', 'EE', false, 'manual_or_agent', 'https://ariregister.rik.ee/eng/company/{id}', '8-digit registry code, e.g. 12345678.', ['legal_name', 'status', 'registered_address', 'annual_accounts', 'officers']),
    ],
  },
  LV: {
    countryCode: 'LV',
    countryName: 'Latvia',
    currency: 'EUR',
    taxAuthority: 'VID (Valsts ieņēmumu dienests / EDS)',
    exports: [
      exp('lv_pvn', 'VAT Return & Annexes (PVN)', 'vat', 'xml', 'VID EDS PVN XML', 'VID', 'monthly', '20th of following month'),
      exp('lv_uin', 'Distributed Profit Tax (UIN)', 'cit', 'xml', 'VID EDS UIN XML', 'VID', 'monthly', '20th of month after distribution', R_STD),
      exp('lv_annual_accounts', 'Annual Report (Gada pārskats)', 'annual_accounts', 'xml', 'VID EDS Gada pārskats XML', 'VID / UR', 'annual', '4 months after FY end (7M for large)', R_ANNUAL),
      exp('lv_vsaoi_iin', 'Employer Social & Tax Report', 'payroll', 'xml', 'VID EDS Darba devēja ziņojums XML', 'VID', 'monthly', '17th of following month', R_FAST),
      exp('lv_pvn2', 'EU Goods & Services Annex (PVN 2)', 'ec_sales', 'xml', 'VID EDS PVN 2 XML', 'VID', 'monthly', '20th of following month', R_FAST),
    ],
    registers: [
      reg('lv_ur', 'Uzņēmumu reģistrs', 'LV', false, 'manual_or_agent', 'https://info.ur.gov.lv/#/legal-entity/{id}', '11-digit registration number, e.g. 40003000000.', SIG_STD),
    ],
  },
  LT: {
    countryCode: 'LT',
    countryName: 'Lithuania',
    currency: 'EUR',
    taxAuthority: 'VMI (i.MAS)',
    exports: [
      exp('lt_fr0600', 'VAT Return (FR0600)', 'vat', 'xml', 'VMI EDS FR0600 XML', 'VMI', 'monthly', '25th of following month'),
      exp('lt_isaf', 'Invoice Register (i.SAF 1.2)', 'vat_ledger', 'xml', 'VMI i.MAS i.SAF 1.2 XML', 'VMI', 'monthly', '20th of following month', R_FAST),
      exp('lt_saft', 'SAF-T Accounting File (i.SAF-T)', 'saft_export', 'xml', 'VMI i.SAF-T LT v2.01 XML', 'VMI', 'annual', 'Prepared annually; submitted on VMI request', R_ANNUAL),
      exp('lt_pln204', 'Corporate Tax Return (PLN204)', 'cit', 'xml', 'VMI EDS PLN204 XML', 'VMI', 'annual', '15 June following FY', R_ANNUAL),
      exp('lt_annual_accounts', 'Statutory Financial Statements', 'annual_accounts', 'xbrl', 'Registrų centras JAR Accounts', 'Registrų centras', 'annual', '5 months after FY end (30d post-AGM)', R_ANNUAL),
      exp('lt_sam', 'Monthly Payroll (SAM / GPM313)', 'payroll', 'xml', 'Sodra SAM & VMI GPM313 XML', 'Sodra / VMI', 'monthly', '15th of following month', R_FAST),
      exp('lt_fr0564', 'EU Supply Report (FR0564)', 'ec_sales', 'xml', 'VMI EDS FR0564 XML', 'VMI', 'monthly', '25th of following month', R_FAST),
    ],
    registers: [
      reg('lt_jar', 'Registrų centras JAR', 'LT', false, 'manual_or_agent', 'https://www.registrucentras.lt/jar/p/en/?kodas={id}', '9-digit legal entity code, e.g. 123456789.', SIG_STD),
    ],
  },
  ES: {
    countryCode: 'ES',
    countryName: 'Spain',
    currency: 'EUR',
    taxAuthority: 'AEAT (Agencia Tributaria)',
    exports: [
      exp('es_mod303', 'VAT Return (Modelo 303)', 'vat', 'xml', 'AEAT Modelo 303 XML', 'AEAT', 'quarterly', '20th of month after quarter (30 Jan Q4)'),
      exp('es_sii_verifactu', 'SII / Veri*Factu e-Invoicing', 'einvoice', 'xml', 'AEAT SII / Veri*Factu / Facturae 3.2.2 XML', 'AEAT', 'real_time', 'Real-time (Veri*Factu) or 4 business days (SII)', R_STD),
      exp('es_mod200', 'Corporate Tax Return (Modelo 200)', 'cit', 'xml', 'AEAT Modelo 200 XML', 'AEAT', 'annual', '25 July (25 days after 6M post-FY)', R_ANNUAL),
      exp('es_annual_accounts', 'Annual Accounts (Cuentas Anuales)', 'annual_accounts', 'xbrl', 'Registro Mercantil XBRL', 'Registro Mercantil', 'annual', '7 months after FY end (1M post-approval)', R_ANNUAL),
      exp('es_mod111', 'Payroll Withholding (Modelo 111)', 'payroll', 'xml', 'AEAT Modelo 111 & TGSS Cret@ XML', 'AEAT / TGSS', 'quarterly', '20th of month after quarter end', R_FAST),
      exp('es_mod349', 'Intra-EU Summary (Modelo 349)', 'ec_sales', 'xml', 'AEAT Modelo 349 XML', 'AEAT', 'quarterly', '20th of month after quarter end', R_FAST),
    ],
    registers: [
      reg('es_registro_mercantil', 'Registro Mercantil / BORME', 'ES', false, 'manual_or_agent', 'https://www.rmc.es/Home.aspx?lang=en&id={id}', 'CIF/NIF or BORME registry reference.', SIG_STD),
    ],
  },
  PT: {
    countryCode: 'PT',
    countryName: 'Portugal',
    currency: 'EUR',
    taxAuthority: 'Autoridade Tributária (AT)',
    exports: [
      exp('pt_iva', 'Periodic VAT Return (IVA)', 'vat', 'xml', 'AT Portal das Finanças IVA XML', 'AT', 'quarterly', '20th of 2nd month after quarter end'),
      exp('pt_saft_faturacao', 'SAF-T Billing File (ATCUD/QR)', 'saft_export', 'xml', 'AT SAF-T (PT) v1.04_01 XML', 'AT', 'monthly', '5th of following month', R_FAST),
      exp('pt_irc_m22', 'Corporate Tax Return (Modelo 22)', 'cit', 'xml', 'AT Modelo 22 IRC XML', 'AT', 'annual', '31 May following FY', R_ANNUAL),
      exp('pt_ies', 'Simplified Business Info (IES/DA)', 'annual_accounts', 'xml', 'AT IES / DA XML', 'AT / MJ', 'annual', '15 July following FY', R_ANNUAL),
      exp('pt_dmr', 'Monthly Payroll Return (DMR)', 'payroll', 'xml', 'AT DMR & SS DRI XML', 'AT / SS', 'monthly', '10th of following month', R_FAST),
      exp('pt_recap', 'EU Recap Statement (IVA)', 'ec_sales', 'xml', 'AT Declaração Recapitulativa XML', 'AT', 'quarterly', '20th of month after quarter end', R_FAST),
    ],
    registers: [
      reg('pt_portal_justica', 'Portal da Justiça (Registo Comercial)', 'PT', false, 'manual_or_agent', 'https://publicacoes.mj.pt/Pesquisa.aspx?nif={id}', '9-digit NIPC/NIF number, e.g. 500123456.', SIG_STD),
    ],
  },
  IT: {
    countryCode: 'IT',
    countryName: 'Italy',
    currency: 'EUR',
    taxAuthority: 'Agenzia delle Entrate / INPS',
    exports: [
      exp(
        'it_lipe',
        'Periodic VAT Communication (LIPE)',
        'vat_ledger',
        'xml',
        'AdE LIPE XML',
        'Agenzia delle Entrate',
        'quarterly',
        'Q1: 31 May, Q2: 30 Sep, Q3: 30 Nov, Q4: 28 Feb next year',
      ),
      exp('it_iva_annuale', 'Annual VAT Return', 'vat', 'xml', 'AdE Dichiarazione IVA Annuale XML', 'Agenzia delle Entrate', 'annual', '30 April following FY', R_ANNUAL),
      exp('it_fatturapa', 'e-Invoicing (FatturaPA / SdI)', 'einvoice', 'xml', 'AdE FatturaPA v1.2.3 XML', 'Agenzia delle Entrate', 'real_time', 'Transmitted to SdI within 12 days of supply', R_STD),
      exp('it_ires_sc', 'Corporate Tax (Redditi SC / IRAP)', 'cit', 'xml', 'AdE Redditi SC / IRAP XML', 'Agenzia delle Entrate', 'annual', '31 October following FY (10M post-FY)', R_ANNUAL),
      exp('it_annual_accounts', 'Annual Financial Statements (Bilancio)', 'annual_accounts', 'xbrl', 'Registro Imprese Bilancio XBRL', 'InfoCamere', 'annual', '30 days after AGM approval', R_ANNUAL),
      exp('it_uniemens_f24', 'Payroll UniEmens & F24', 'payroll', 'xml', 'INPS UniEmens & F24 XML', 'INPS / AdE', 'monthly', '16th (F24) / end of following month (UniEmens)', R_FAST),
      exp('it_intrastat', 'Intrastat EU Summary', 'ec_sales', 'xml', 'ADM Intrastat Modello Intra-1/2 XML', 'ADM', 'monthly', '25th of following month', R_FAST),
    ],
    registers: [
      reg('it_registro_imprese', 'Registro Imprese (InfoCamere)', 'IT', false, 'manual_or_agent', 'https://www.registroimprese.it/ricerca-libera-e-acquisto?id={id}', 'Codice Fiscale / REA or Partita IVA.', ['legal_name', 'status', 'registered_address', 'annual_accounts', 'officers']),
    ],
  },
  GR: {
    countryCode: 'GR',
    countryName: 'Greece',
    currency: 'EUR',
    taxAuthority: 'AADE / IAPR (myDATA)',
    exports: [
      exp('gr_f2_vat', 'Periodic VAT Return (F2)', 'vat', 'xml', 'AADE myAADE F2 VAT XML', 'AADE', 'quarterly', 'Last business day of month after quarter'),
      exp('gr_mydata', 'myDATA Digital Books Transmission', 'einvoice', 'xml', 'AADE myDATA XML v2.0.2', 'AADE', 'real_time', 'Real-time invoice & classification upload', R_STD),
      exp('gr_cit_n', 'Corporate Tax Return (Form N)', 'cit', 'xml', 'AADE Form N XML', 'AADE', 'annual', '15 July following FY', R_ANNUAL),
      exp('gr_annual_accounts', 'GEMI Annual Financial Statements', 'annual_accounts', 'pdf', 'GEMI Statutory Accounts PDF/XML', 'GEMI', 'annual', '20 days after AGM approval', R_ANNUAL),
      exp('gr_apd_fmy', 'Social & Wage Tax (APD / FMY)', 'payroll', 'xml', 'e-EFKA APD & AADE FMY XML', 'e-EFKA / AADE', 'monthly', 'Last day of following month', R_FAST),
      exp('gr_f4_vies', 'VIES Listing (F4 / F5)', 'ec_sales', 'xml', 'AADE VIES Listing XML', 'AADE', 'monthly', '26th of following month', R_FAST),
    ],
    registers: [
      reg('gr_gemi', 'GEMI (General Commercial Registry)', 'GR', false, 'manual_or_agent', 'https://publicity.businessportal.gr/company/{id}', '12-digit GEMI number or 9-digit AFM.', SIG_STD),
    ],
  },
  CY: {
    countryCode: 'CY',
    countryName: 'Cyprus',
    currency: 'EUR',
    taxAuthority: 'Cyprus Tax Department (TFA)',
    exports: [
      exp('cy_vat', 'Quarterly VAT Return (TFA)', 'vat', 'xml', 'Cyprus TFA VAT XML', 'Cyprus Tax Department', 'quarterly', '10th of 2nd month after quarter end'),
      exp('cy_cit_td4', 'Corporate Tax Return (TD4)', 'cit', 'xml', 'Cyprus TFA TD4 XML', 'Cyprus Tax Department', 'annual', '15 months after FY end (31 Mar Y+2)', R_ANNUAL),
      exp('cy_annual_return', 'DRCOR Annual Return (HE32)', 'confirmation_statement', 'portal', 'DRCOR HE32 Portal Filing', 'DRCOR', 'annual', 'Within 28 days of Annual General Meeting', R_STD),
      exp('cy_annual_accounts', 'Audited Financial Statements', 'annual_accounts', 'pdf', 'DRCOR Financial Statements PDF', 'DRCOR', 'annual', 'Filed with HE32 Annual Return', R_ANNUAL),
      exp('cy_paye_td7', 'Annual Employer Return (TD7)', 'payroll_annual', 'xml', 'Cyprus TFA TD7 XML', 'Cyprus Tax Department', 'annual', '31 July following year', R_STD),
      exp('cy_si_monthly', 'Monthly Social Insurance', 'payroll', 'portal', 'SISNet Social Insurance Filing', 'Social Insurance Services', 'monthly', 'Last day of following month', R_FAST),
      exp('cy_vies', 'VIES EU Supply Statement', 'ec_sales', 'xml', 'Cyprus TFA VIES XML', 'Cyprus Tax Department', 'monthly', '15th of following month', R_FAST),
    ],
    registers: [
      reg('cy_drcor', 'Registrar of Companies (DRCOR)', 'CY', false, 'manual_or_agent', 'https://efiling.drcor.mcit.gov.cy/DrcorPublic/SearchResults.aspx?name=%25&number={id}', 'HE registration number (digits only, e.g. 123456).', SIG_STD),
    ],
  },
  MT: {
    countryCode: 'MT',
    countryName: 'Malta',
    currency: 'EUR',
    taxAuthority: 'MTCA',
    exports: [
      exp('mt_vat', 'Quarterly VAT Return', 'vat', 'xml', 'MTCA VAT XML', 'MTCA', 'quarterly', '15th of 2nd month after quarter (+7d online)'),
      exp('mt_cit', 'Corporate Income Tax Return', 'cit', 'xml', 'MTCA Income Tax Return XML', 'MTCA', 'annual', '9 months after FY end (or 31 Mar)', R_ANNUAL),
      exp('mt_annual_return', 'MBR Annual Return', 'confirmation_statement', 'portal', 'MBR Annual Return Filing', 'MBR', 'annual', '42 days after incorporation anniversary', R_STD),
      exp('mt_annual_accounts', 'Audited Financial Statements', 'annual_accounts', 'pdf', 'MBR Financial Statements PDF', 'MBR', 'annual', '10 months and 42 days after FY end', R_ANNUAL),
      exp('mt_fss_fs5', 'Monthly Payroll Return (FS5)', 'payroll', 'xml', 'MTCA FSS FS5 XML', 'MTCA', 'monthly', 'Last working day of following month', R_FAST),
      exp('mt_fss_fs7', 'Annual Payroll Reconciliation (FS7)', 'payroll_annual', 'xml', 'MTCA FSS FS7 XML', 'MTCA', 'annual', '15 February following year', R_STD),
      exp('mt_recap', 'EU Recapitulative Statement', 'ec_sales', 'xml', 'MTCA Recap Statement XML', 'MTCA', 'quarterly', '15th of month after quarter end', R_FAST),
    ],
    registers: [
      reg('mt_mbr', 'MBR (Malta Business Registry)', 'MT', false, 'manual_or_agent', 'https://registry.mbr.mt/ROC/index.jsp?companyId={id}', 'Company registration number (e.g. C 12345).', SIG_STD),
    ],
  },
  RO: {
    countryCode: 'RO',
    countryName: 'Romania',
    currency: 'RON',
    taxAuthority: 'ANAF',
    exports: [
      exp('ro_d300', 'VAT Return (D300)', 'vat', 'xml', 'ANAF D300 Decont TVA XML', 'ANAF', 'monthly', '25th of following month'),
      exp('ro_d406_saft', 'SAF-T Declaration (D406)', 'saft_export', 'xml', 'ANAF D406 SAF-T (RO) XML', 'ANAF', 'monthly', 'Last calendar day of following month', R_FAST),
      exp('ro_efactura', 'RO e-Factura Transmission', 'einvoice', 'xml', 'ANAF CIUS-RO UBL 2.1 XML', 'ANAF', 'real_time', 'Within 5 working days of invoice issue', R_STD),
      exp('ro_d101', 'Corporate Income Tax (D101)', 'cit', 'xml', 'ANAF D101 XML', 'ANAF', 'annual', '25 June following FY', R_ANNUAL),
      exp('ro_annual_accounts', 'Annual Financial Statements', 'annual_accounts', 'xml', 'ANAF / ONRC Situații Financiare XML', 'ANAF / ONRC', 'annual', '150 days after FY end (30 May)', R_ANNUAL),
      exp('ro_d112', 'Monthly Payroll & Social (D112)', 'payroll', 'xml', 'ANAF D112 XML', 'ANAF', 'monthly', '25th of following month', R_FAST),
      exp('ro_d390', 'VIES Declaration (D390)', 'ec_sales', 'xml', 'ANAF D390 VIES XML', 'ANAF', 'monthly', '25th of following month', R_FAST),
    ],
    registers: [
      reg('ro_onrc', 'ONRC (Trade Register)', 'RO', false, 'manual_or_agent', 'https://myportal.onrc.ro/company/{id}', 'CUI / CIF fiscal code (digits only).', SIG_STD),
    ],
  },
  BG: {
    countryCode: 'BG',
    countryName: 'Bulgaria',
    currency: 'EUR',
    taxAuthority: 'NRA (National Revenue Agency)',
    exports: [
      exp('bg_vat_deklar', 'VAT Return & Ledgers (DEKLAR)', 'vat', 'xml', 'NRA DEKLAR/PRODAGBI/POKUPKI XML/TXT', 'NRA', 'monthly', '14th of following month'),
      exp('bg_saft', 'SAF-T Bulgaria Declaration', 'saft_export', 'xml', 'NRA SAF-T Bulgaria XML', 'NRA', 'monthly', '14th of following month (phased 2026)', R_FAST),
      exp('bg_cit_zkpo', 'Corporate Tax Return (Art. 92)', 'cit', 'xml', 'NRA ZKPO Art. 92 XML', 'NRA', 'annual', '30 June following FY', R_ANNUAL),
      exp('bg_annual_accounts', 'Annual Financial Statements', 'annual_accounts', 'pdf', 'TRRYULNC Annual Accounts PDF', 'Registry Agency', 'annual', '30 September following FY', R_ANNUAL),
      exp('bg_payroll_d1_d6', 'Payroll Declarations 1 & 6', 'payroll', 'xml', 'NRA Declaration 1 & 6 XML', 'NRA', 'monthly', '25th of following month', R_FAST),
      exp('bg_vies', 'VIES Declaration', 'ec_sales', 'xml', 'NRA VIES Declaration XML', 'NRA', 'monthly', '14th of following month', R_FAST),
    ],
    registers: [
      reg('bg_trryulnc', 'TRRYULNC (Commercial Register)', 'BG', false, 'manual_or_agent', 'https://portal.registryagency.bg/CR/en/Reports/ActiveConditionTabResult?uic={id}', '9-digit UIC / EIK number.', SIG_STD),
    ],
  },
  HR: {
    countryCode: 'HR',
    countryName: 'Croatia',
    currency: 'EUR',
    taxAuthority: 'Porezna uprava / FINA',
    exports: [
      exp('hr_pdv', 'VAT Return (PDV)', 'vat', 'xml', 'ePorezna PDV XML', 'Porezna uprava', 'monthly', '20th of following month'),
      exp('hr_fiskalizacija2', 'Fiskalizacija 2.0 e-Invoicing', 'einvoice', 'xml', 'Fiskalizacija 2.0 HR-CIUS UBL 2.1 XML', 'Porezna uprava', 'real_time', 'Mandatory B2B e-invoicing from Jan 2026', R_STD),
      exp('hr_pd_cit', 'Corporate Tax Return (PD)', 'cit', 'xml', 'ePorezna PD XML', 'Porezna uprava', 'annual', '30 April following FY (4M post-FY)', R_ANNUAL),
      exp('hr_annual_accounts', 'Annual Accounts (GFI-POD)', 'annual_accounts', 'xml', 'FINA RGFI GFI-POD XML', 'FINA', 'annual', '30 April (stats) / 30 June (public)', R_ANNUAL),
      exp('hr_joppd', 'Payroll & Income Report (JOPPD)', 'payroll', 'xml', 'ePorezna JOPPD XML', 'Porezna uprava', 'monthly', 'On payday / by 15th of following month', R_FAST),
      exp('hr_zp', 'EU Summary Report (ZP)', 'ec_sales', 'xml', 'ePorezna ZP XML', 'Porezna uprava', 'monthly', '20th of following month', R_FAST),
    ],
    registers: [
      reg('hr_sudski_registar', 'Sudski registar', 'HR', false, 'manual_or_agent', 'https://sudreg.pravosudje.hr/registar/f?p=150:28:0::NO:28:P28_SBT_MBS:{id}', '9-digit MBS court register number.', SIG_STD),
    ],
  },
  SI: {
    countryCode: 'SI',
    countryName: 'Slovenia',
    currency: 'EUR',
    taxAuthority: 'FURS (eDavki)',
    exports: [
      exp('si_ddvo', 'VAT Return (DDV-O)', 'vat', 'xml', 'FURS eDavki DDV-O XML', 'FURS', 'monthly', 'Last business day of following month'),
      exp('si_kir_kpr', 'VAT Books Ledger (KIR / KPR)', 'vat_ledger', 'xml', 'FURS KIR/KPR Structured XML', 'FURS', 'monthly', 'Submitted with monthly DDV-O return', R_FAST),
      exp('si_eslog', 'e-SLOG 2.0 e-Invoicing', 'einvoice', 'xml', 'e-SLOG 2.0 / EN 16931 XML', 'FURS / UJP', 'real_time', 'Mandatory B2G & standard B2B e-invoice', R_STD),
      exp('si_ddpo', 'Corporate Tax Return (DDPO)', 'cit', 'xml', 'FURS eDavki DDPO XML', 'FURS', 'annual', '31 March following FY', R_ANNUAL),
      exp('si_annual_accounts', 'Annual Report (LP)', 'annual_accounts', 'xml', 'AJPES Annual Report XML', 'AJPES', 'annual', '31 March following FY', R_ANNUAL),
      exp('si_rek_o', 'Payroll Withholding (REK-O)', 'payroll', 'xml', 'FURS eDavki REK-O XML', 'FURS', 'monthly', 'On payday', R_FAST),
      exp('si_rp_o', 'EU Recap Statement (RP-O)', 'ec_sales', 'xml', 'FURS eDavki RP-O XML', 'FURS', 'monthly', '20th of following month', R_FAST),
    ],
    registers: [
      reg(
        'si_ajpes',
        'AJPES (PRS Business Register)',
        'SI',
        false,
        'manual_or_agent',
        'https://www.ajpes.si/prs/',
        '10-digit matična številka (registration number).',
        SIG_STD,
      ),
    ],
  },
}
