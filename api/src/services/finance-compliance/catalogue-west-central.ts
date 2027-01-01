import type {
  ComplianceCadence,
  ComplianceExportFormat,
  ComplianceObligationCategory,
  CountryCatalogueEntry,
  CountryExportObligationSpec,
  CountryNationalRegisterSpec,
} from '@nessie/schemas/finance-compliance'

export type WestCentralCountryCode =
  | 'GB' | 'IE' | 'FR' | 'BE' | 'NL' | 'LU'
  | 'DE' | 'AT' | 'CZ' | 'SK' | 'PL' | 'HU'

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
  countryCode: WestCentralCountryCode,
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

export const WEST_CENTRAL_CATALOGUE: Record<WestCentralCountryCode, CountryCatalogueEntry> = {
  GB: {
    countryCode: 'GB',
    countryName: 'United Kingdom',
    currency: 'GBP',
    taxAuthority: 'HMRC',
    exports: [
      exp('gb_vat_mtd', 'UK VAT return (estimated)', 'vat', 'json', 'UK VAT working paper', 'HMRC', 'quarterly', 'Check your period and due date with HMRC. Weekend deadlines still apply.'),
      exp('gb_cit_ct600', 'Corporation Tax Return (CT600)', 'cit', 'xml', 'HMRC CT600 iXBRL XML', 'HMRC', 'annual', '12 months after accounting period end (tax due at 9M+1d)', R_ANNUAL),
      exp('gb_annual_accounts', 'Statutory Annual Accounts', 'annual_accounts', 'xbrl', 'Companies House iXBRL Accounts', 'Companies House', 'annual', '9 months after accounting reference date', R_ANNUAL),
      exp('gb_confirmation_stmt', 'Confirmation Statement (CS01)', 'confirmation_statement', 'portal', 'Companies House CS01 Filing', 'Companies House', 'annual', 'Within 14 days after annual review period', R_STD),
      exp(
        'gb_payroll_fps',
        'RTI Full Payment Submission (FPS)',
        'payroll',
        'xml',
        'HMRC RTI FPS XML',
        'HMRC',
        'event_triggered',
        'On or before employee payday',
        R_FAST,
      ),
      exp('gb_payroll_annual', 'RTI Final EPS / P60 / P11D', 'payroll_annual', 'xml', 'HMRC RTI Final EPS & P11D XML', 'HMRC', 'annual', '19 April (EPS) / 31 May (P60) / 6 July (P11D)', R_STD),
      exp('gb_ec_sales_ni', 'NI EC Sales List (Goods)', 'ec_sales', 'csv', 'HMRC Northern Ireland ESL CSV', 'HMRC', 'quarterly', '21 days after quarter end (NI goods only)', R_FAST),
    ],
    registers: [
      reg('gb_companies_house', 'Companies House', 'GB', true, 'keyed_api', 'https://find-and-update.company-information.service.gov.uk/company/{id}', '8-character Company Registration Number (CRN), e.g. 12345678.', ['legal_name', 'status', 'registered_address', 'accounts_next_due', 'confirmation_next_due', 'officers']),
    ],
  },
  IE: {
    countryCode: 'IE',
    countryName: 'Ireland',
    currency: 'EUR',
    taxAuthority: 'Revenue Commissioners',
    exports: [
      exp(
        'ie_vat3',
        'Periodic VAT3 Return',
        'vat',
        'xml',
        'Revenue ROS VAT3 XML',
        'Revenue Commissioners',
        'bi_monthly',
        '23rd of month following bi-monthly VAT period (ROS e-filing)',
      ),
      exp('ie_vat_rtd', 'Return of Trading Details (RTD)', 'vat_ledger', 'xml', 'Revenue ROS RTD XML', 'Revenue Commissioners', 'annual', '23rd of month after accounting period end', R_STD),
      exp('ie_cit_ct1', 'Corporation Tax Return (Form CT1)', 'cit', 'xml', 'Revenue ROS Form CT1 XML', 'Revenue Commissioners', 'annual', '23rd of 9th month after FY end (ROS)', R_ANNUAL),
      exp('ie_annual_return', 'CRO B1 Annual Return', 'confirmation_statement', 'xbrl', 'CRO B1 Annual Return Portal', 'CRO', 'annual', 'Within 56 days of Annual Return Date (ARD)', R_STD),
      exp('ie_annual_accounts', 'Statutory Financial Statements', 'annual_accounts', 'xbrl', 'CRO iXBRL Financial Statements', 'CRO', 'annual', 'Filed with Form B1 within 56 days of ARD', R_ANNUAL),
      exp('ie_payroll_modern', 'PAYE Modernisation Submission', 'payroll', 'xml', 'Revenue PAYE Modernisation XML', 'Revenue Commissioners', 'monthly', 'On or before each pay date', R_FAST),
      exp('ie_vies', 'VIES EU Supply Statement', 'ec_sales', 'xml', 'Revenue ROS VIES XML', 'Revenue Commissioners', 'quarterly', '23rd of month following quarter', R_FAST),
    ],
    registers: [
      reg('ie_cro', 'CRO (Companies Registration Office)', 'IE', false, 'manual_or_agent', 'https://core.cro.ie/e-commerce/company/{id}', 'CRO company number (digits only, e.g. 601234).', ['legal_name', 'status', 'registered_address', 'annual_return_due', 'accounts_filed']),
    ],
  },
  FR: {
    countryCode: 'FR',
    countryName: 'France',
    currency: 'EUR',
    taxAuthority: 'DGFiP',
    exports: [
      exp('fr_tva_ca3', 'VAT Return (TVA CA3)', 'vat', 'xml', 'DGFiP EDI-TVA CA3 XML', 'DGFiP', 'monthly', '15th to 24th of following month (by SIE/entity)'),
      exp('fr_fec_export', 'FEC Accounting Audit File', 'saft_export', 'txt', 'DGFiP FEC 18-Column Pipe-Delimited (Art. A.47 A-1 LPF)', 'DGFiP', 'annual', 'Ready at FY close; delivered within 15 days of audit notice', R_ANNUAL),
      exp('fr_einvoice_ppf', 'B2B e-Invoicing & e-Reporting', 'einvoice', 'xml', 'Factur-X / UBL 2.1 / CII (PPF & PDP)', 'DGFiP', 'real_time', 'Mandatory phased rollout from 1 Sep 2026', R_STD),
      exp('fr_is_liasse', 'Corporate Tax (Liasse Fiscale 2065)', 'cit', 'xml', 'DGFiP EDI-TDFC 2065 XML', 'DGFiP', 'annual', '3rd working day after 1 May (extended +15d EDI)', R_ANNUAL),
      exp('fr_annual_accounts', 'INPI Annual Financial Accounts', 'annual_accounts', 'xbrl', 'INPI Guichet Unique Accounts', 'INPI / RNE', 'annual', '1 month after AGM (max 7 months after FY end)', R_ANNUAL),
      exp('fr_dsn', 'Monthly Social Declaration (DSN)', 'payroll', 'txt', 'Net-Entreprises DSN Mensuelle NEODeS', 'URSSAF / Net-Entreprises', 'monthly', '5th (large) or 15th of following month', R_FAST),
      exp('fr_deb_des', 'EU Recap Statement (EMEBI / DES)', 'ec_sales', 'xml', 'DGDDI État Récapitulatif TVA / DES XML', 'DGDDI', 'monthly', '10th working day after month end', R_FAST),
    ],
    registers: [
      reg('fr_annuaire_entreprises', 'Annuaire des Entreprises (INSEE / RNE)', 'FR', true, 'public_open_api', 'https://annuaire-entreprises.data.gouv.fr/entreprise/{id}', '9-digit SIREN number, e.g. 552081317.', ['legal_name', 'status', 'registered_address', 'officers', 'naf_code']),
    ],
  },
  BE: {
    countryCode: 'BE',
    countryName: 'Belgium',
    currency: 'EUR',
    taxAuthority: 'FPS Finance (FOD Financiën / SPF Finances)',
    exports: [
      exp('be_vat_intervat', 'Periodic VAT Return (Intervat)', 'vat', 'xml', 'FPS Finance Intervat VAT XML', 'FPS Finance', 'quarterly', '25th of month after quarter (monthly: 20th)'),
      exp('be_vat_listing', 'Annual Client Listing', 'vat_ledger', 'xml', 'FPS Finance Intervat Client Listing XML', 'FPS Finance', 'annual', '31 March following calendar year', R_STD),
      exp('be_einvoice_peppol', 'Structured B2B e-Invoicing (Peppol)', 'einvoice', 'xml', 'Peppol BIS 3.0 UBL 2.1', 'FPS Finance', 'real_time', 'Mandatory domestic B2B from 1 Jan 2026', R_STD),
      exp('be_cit_biztax', 'Corporate Tax Return (Biztax)', 'cit', 'xml', 'FPS Finance Biztax 275.1 XML', 'FPS Finance', 'annual', 'Last day of 7th month after FY end (30 Sep)', R_ANNUAL),
      exp('be_annual_accounts', 'Statutory Annual Accounts (NBB)', 'annual_accounts', 'xbrl', 'NBB CBSO XBRL Annual Accounts', 'NBB / BNB', 'annual', '30 days after AGM, max 7 months after FY end', R_ANNUAL),
      exp('be_payroll_dmfa', 'DmfA Social & Précompte 274', 'payroll', 'xml', 'ONSS/RSZ DmfA & FinProf 274 XML', 'ONSS / FPS Finance', 'quarterly', 'Last day of month following quarter', R_FAST),
      exp('be_ec_sales', 'Intra-Community Listing (IC)', 'ec_sales', 'xml', 'FPS Finance Intervat IC Listing XML', 'FPS Finance', 'quarterly', '25th of month following quarter', R_FAST),
    ],
    registers: [
      reg('be_kbo_bce', 'KBO / BCE (Crossroads Bank)', 'BE', false, 'manual_or_agent', 'https://kbopub.economie.fgov.be/kbopub/zoeknummerform.html?nummer={id}', '10-digit enterprise number, e.g. 0403170701.', ['legal_name', 'status', 'registered_address', 'vat_status', 'officers']),
    ],
  },
  NL: {
    countryCode: 'NL',
    countryName: 'Netherlands',
    currency: 'EUR',
    taxAuthority: 'Belastingdienst',
    exports: [
      exp('nl_btw', 'VAT Return (BTW Aangifte)', 'vat', 'xml', 'Belastingdienst SBR BTW XML', 'Belastingdienst', 'quarterly', 'Last day of month following quarter end'),
      exp('nl_xaf_auditfile', 'Auditfile Financieel (XAF)', 'saft_export', 'xml', 'XML Auditfile Financieel (XAF 3.2/4.0)', 'Belastingdienst', 'annual', 'Annual close archive; delivered on tax audit', R_ANNUAL),
      exp('nl_vpb', 'Corporate Income Tax (VPB)', 'cit', 'xml', 'Belastingdienst SBR VPB XML', 'Belastingdienst', 'annual', '1 June following FY (5 months post-FY)', R_ANNUAL),
      exp('nl_annual_accounts', 'Statutory Accounts (Jaarrekening)', 'annual_accounts', 'xbrl', 'KVK SBR Jaarrekening XBRL', 'KVK', 'annual', '8 days after adoption; max 12 months post-FY', R_ANNUAL),
      exp('nl_loonheffingen', 'Wage Tax Return (Loonaangifte)', 'payroll', 'xml', 'Belastingdienst Loonaangifte XML', 'Belastingdienst', 'monthly', 'Last day of following month', R_FAST),
      exp('nl_icp', 'Intra-EU Listing (ICP)', 'ec_sales', 'xml', 'Belastingdienst SBR ICP XML', 'Belastingdienst', 'quarterly', 'Last day of month following quarter end', R_FAST),
    ],
    registers: [
      reg('nl_kvk', 'KVK (Handelsregister)', 'NL', false, 'manual_or_agent', 'https://www.kvk.nl/bestellen/#/uitreksel/{id}', '8-digit KVK number, e.g. 34123456.', ['legal_name', 'status', 'registered_address', 'annual_accounts', 'officers']),
    ],
  },
  LU: {
    countryCode: 'LU',
    countryName: 'Luxembourg',
    currency: 'EUR',
    taxAuthority: 'ACD / AED',
    exports: [
      exp('lu_tva', 'Periodic VAT Return (eCDF)', 'vat', 'xml', 'AED eCDF Periodic VAT XML', 'AED', 'quarterly', '15th of month following quarter end'),
      exp('lu_faia_saft', 'FAIA SAF-T Audit File', 'saft_export', 'xml', 'AED FAIA SAF-T LU v2.01 XML + PCN 2020', 'AED', 'annual', 'Annual archive; mandatory on AED request', R_ANNUAL),
      exp('lu_cit_irc', 'Corporate Tax Return (Form 500)', 'cit', 'xml', 'ACD IRC / ICC / IF Form 500 XML', 'ACD', 'annual', '31 December of following calendar year', R_ANNUAL),
      exp('lu_annual_accounts', 'Annual Accounts (PCN / eCDF)', 'annual_accounts', 'xbrl', 'LBR eCDF PCN Balance Sheet & P&L', 'LBR / RCS', 'annual', '7 months after FY end (within 1M of AGM)', R_ANNUAL),
      exp('lu_payroll_rts', 'Wage Tax & Social Return (RTS)', 'payroll', 'xml', 'ACD RTS & CCSS Monthly Wage XML', 'ACD / CCSS', 'monthly', '10th of following month', R_FAST),
      exp('lu_ec_sales', 'EU Recapitulative Statement', 'ec_sales', 'xml', 'AED eCDF Recap Statement XML', 'AED', 'monthly', '25th of following month', R_FAST),
    ],
    registers: [
      reg(
        'lu_lbr_rcs',
        'LBR RCS (Registre de Commerce)',
        'LU',
        false,
        'manual_or_agent',
        'https://www.lbr.lu/',
        'RCS number (e.g. B123456).',
        SIG_STD,
      ),
    ],
  },
  DE: {
    countryCode: 'DE',
    countryName: 'Germany',
    currency: 'EUR',
    taxAuthority: 'BMF / Finanzamt / BZSt',
    exports: [
      exp('de_ustva', 'VAT Advance Return (UStVA)', 'vat', 'xml', 'ELSTER UStVA XML', 'Finanzamt (ELSTER)', 'monthly', '10th of following month (+1M w/ Dauerfrist)'),
      exp('de_datev_gobd', 'DATEV / GoBD Accounting Export', 'saft_export', 'csv', 'DATEV EXTF v700 Buchungsstapel CSV', 'BMF / Finanzamt', 'monthly', 'Monthly handoff; 10-year GoBD retention', R_FAST),
      exp('de_einvoice_en16931', 'B2B e-Invoicing (EN 16931)', 'einvoice', 'xml', 'XRechnung / ZUGFeRD 2.3 XML', 'BMF / Finanzamt', 'real_time', 'Receive mandatory 2025; send phased 2027+', R_STD),
      exp('de_kst_ebilanz', 'Corporate Tax (KSt 1) & E-Bilanz', 'cit', 'xbrl', 'ELSTER KSt 1 & E-Bilanz XBRL', 'Finanzamt (ELSTER)', 'annual', '31 July following year (extended w/ advisor)', R_ANNUAL),
      exp('de_annual_accounts', 'Statutory Accounts (Jahresabschluss)', 'annual_accounts', 'xbrl', 'Unternehmensregister XBRL Disclosure', 'Unternehmensregister', 'annual', '12 months after FY end', R_ANNUAL),
      exp('de_lohnsteuer', 'Wage Tax & Social (LSt / SV)', 'payroll', 'xml', 'ELSTER Lohnsteuer-Anmeldung XML', 'Finanzamt / Krankenkassen', 'monthly', '10th of following month (SV: 3rd last banking day)', R_FAST),
      exp('de_zm', 'EC Sales List (ZM)', 'ec_sales', 'xml', 'BZSt Zusammenfassende Meldung XML', 'BZSt', 'quarterly', '25th of month following quarter end', R_FAST),
    ],
    registers: [
      reg(
        'de_handelsregister',
        'Handelsregister / Unternehmensregister',
        'DE',
        false,
        'manual_or_agent',
        'https://www.unternehmensregister.de/ureg/',
        'HRB/HRA number and court (e.g. HRB 12345 B).',
        ['legal_name', 'status', 'registered_address', 'annual_accounts', 'officers'],
      ),
    ],
  },
  AT: {
    countryCode: 'AT',
    countryName: 'Austria',
    currency: 'EUR',
    taxAuthority: 'BMF / FinanzOnline',
    exports: [
      exp('at_uva', 'VAT Advance Return (UVA U30)', 'vat', 'xml', 'FinanzOnline U30 XML', 'BMF / FinanzOnline', 'monthly', '15th of 2nd following month'),
      exp('at_saft', 'SAF-T Austria / BMD Export', 'saft_export', 'xml', 'BMF SAF-T Austria XML / BMD CSV', 'BMF', 'annual', 'Annual close archive; delivered on audit', R_ANNUAL),
      exp('at_kst', 'Corporate Tax Return (K1)', 'cit', 'xml', 'FinanzOnline K1 Körperschaftsteuer XML', 'BMF / FinanzOnline', 'annual', '30 June following year (electronic filing)', R_ANNUAL),
      exp('at_annual_accounts', 'Statutory Accounts (Firmenbuch)', 'annual_accounts', 'xml', 'Firmenbuch e-Bilanz XML', 'Justiz / Firmenbuch', 'annual', '9 months after FY end', R_ANNUAL),
      exp('at_payroll_l16', 'Monthly Social & Wage Tax (mBGM)', 'payroll', 'xml', 'ELDA mBGM & LSt XML', 'ÖGK / BMF', 'monthly', '15th of following month', R_FAST),
      exp('at_zm', 'EC Sales List (ZM U13)', 'ec_sales', 'xml', 'FinanzOnline U13 ZM XML', 'BMF / FinanzOnline', 'monthly', 'Last day of following month', R_FAST),
    ],
    registers: [
      reg('at_firmenbuch', 'Firmenbuch (JustizOnline / USP)', 'AT', false, 'manual_or_agent', 'https://justizonline.gv.at/jop/web/firmenbuchabfrage?fn={id}', 'Firmenbuchnummer (FN), e.g. 123456a.', ['legal_name', 'status', 'registered_address', 'annual_accounts', 'officers']),
    ],
  },
  CZ: {
    countryCode: 'CZ',
    countryName: 'Czechia',
    currency: 'CZK',
    taxAuthority: 'Finanční správa ČR',
    exports: [
      exp('cz_dph', 'VAT Return (Přiznání k DPH)', 'vat', 'xml', 'EPO2 DPHDP3 XML', 'Finanční správa ČR', 'monthly', '25th of following month'),
      exp('cz_kh', 'VAT Control Statement (KH)', 'vat_ledger', 'xml', 'EPO2 DPHKH1 Kontrolní hlášení XML', 'Finanční správa ČR', 'monthly', '25th of following month', R_FAST),
      exp('cz_sh', 'EC Sales List (Souhrnné hlášení)', 'ec_sales', 'xml', 'EPO2 DPHSHV XML', 'Finanční správa ČR', 'monthly', '25th of following month', R_FAST),
      exp('cz_dppo', 'Corporate Income Tax (DPPO)', 'cit', 'xml', 'EPO2 DPPO XML', 'Finanční správa ČR', 'annual', '1 Apr / 1 May (electronic) / 1 Jul (tax advisor)', R_ANNUAL),
      exp('cz_annual_accounts', 'Statutory Accounts (Sbírka listin)', 'annual_accounts', 'pdf', 'Obchodní rejstřík Sbírka listin PDF/XML', 'MSp / Justice.cz', 'annual', '12 months after FY end', R_ANNUAL),
      exp('cz_payroll_jhmz', 'Single Monthly Employer Report (JMHZ)', 'payroll', 'xml', 'ČSSZ e-Podání JMHZ / PVPOJ XML', 'ČSSZ / MPSV', 'monthly', '20th of following month', R_FAST),
      exp('cz_payroll_annual', 'Annual Wage Tax Reconciliation', 'payroll_annual', 'xml', 'EPO2 Vyúčtování daně ze závislé činnosti', 'Finanční správa ČR', 'annual', '20 March following year (electronic)', R_STD),
    ],
    registers: [
      reg('cz_ares', 'ARES (Economic Subjects Register)', 'CZ', true, 'public_open_api', 'https://ares.gov.cz/ekonomicke-subjekty?ico={id}', '8-digit IČO number, e.g. 27082440.', ['legal_name', 'status', 'registered_address', 'vat_number', 'vat_status']),
    ],
  },
  SK: {
    countryCode: 'SK',
    countryName: 'Slovakia',
    currency: 'EUR',
    taxAuthority: 'Finančná správa SR',
    exports: [
      exp('sk_dph', 'VAT Return (DPH)', 'vat', 'xml', 'Finančná správa SR DPHDPv25 XML', 'Finančná správa SR', 'monthly', '25th of following month'),
      exp('sk_kv_dph', 'VAT Control Statement (KV DPH)', 'vat_ledger', 'xml', 'Finančná správa SR KV DPH XML (A.1–D.2)', 'Finančná správa SR', 'monthly', '25th of following month', R_FAST),
      exp('sk_sh', 'EU Summary Report (Súhrnný výkaz)', 'ec_sales', 'xml', 'Finančná správa SR Súhrnný výkaz XML', 'Finančná správa SR', 'monthly', '25th of following month', R_FAST),
      exp('sk_dppo', 'Corporate Income Tax (DPPO)', 'cit', 'xml', 'Finančná správa SR DPPO XML', 'Finančná správa SR', 'annual', '31 March following FY (ext. 30 Jun / 30 Sep)', R_ANNUAL),
      exp('sk_annual_accounts', 'Financial Statements (RÚZ)', 'annual_accounts', 'xml', 'RÚZ Účtovná závierka XML', 'RÚZ / MF SR', 'annual', '6 months after FY end', R_ANNUAL),
      exp('sk_payroll_sp', 'Monthly Payroll & Social Report', 'payroll', 'xml', 'SP/ZP & FS SR Mesačný prehľad XML', 'Sociálna poisťovňa / FS SR', 'monthly', 'Last day of following month', R_FAST),
    ],
    registers: [
      reg('sk_orsr', 'ORSR (Slovak Business Register)', 'SK', false, 'manual_or_agent', 'https://www.orsr.sk/vypis.asp?ID={id}', 'ORSR numeric ID or 8-digit IČO.', ['legal_name', 'status', 'registered_address', 'officers']),
    ],
  },
  PL: {
    countryCode: 'PL',
    countryName: 'Poland',
    currency: 'PLN',
    taxAuthority: 'KAS / Ministerstwo Finansów',
    exports: [
      exp('pl_jpk_v7m', 'JPK_V7M(3) VAT Return & Ledger', 'vat_ledger', 'xml', 'KAS JPK_V7M(3) XML', 'KAS', 'monthly', '25th of following month'),
      exp('pl_ksef', 'KSeF 2.0 Structured e-Invoicing', 'einvoice', 'xml', 'KSeF 2.0 FA(3) XML', 'KAS / MF', 'real_time', 'Mandatory rollout Feb/Apr 2026', R_STD),
      exp('pl_jpk_cit', 'JPK_KR_PD Accounting Ledger', 'saft_export', 'xml', 'KAS JPK_KR_PD SAF-T XML', 'KAS', 'annual', 'Filed with CIT-8 (3rd month after FY end)', R_ANNUAL),
      exp('pl_cit8', 'Corporate Income Tax (CIT-8)', 'cit', 'xml', 'KAS CIT-8 XML', 'KAS', 'annual', '31 March following FY (3 months post-FY)', R_ANNUAL),
      exp('pl_annual_accounts', 'Annual Financial Statements (e-KRS)', 'annual_accounts', 'xml', 'e-KRS RDF e-Sprawozdanie XML', 'KRS / MS', 'annual', 'Approved in 6M; filed within 15 days of approval', R_ANNUAL),
      exp('pl_zus_dra', 'ZUS Social & PIT-4R Payroll', 'payroll', 'xml', 'ZUS PUE DRA/RCA & PIT-4R XML', 'ZUS / KAS', 'monthly', '15th of following month (companies)', R_FAST),
      exp('pl_vat_ue', 'EU Summary Return (VAT-UE)', 'ec_sales', 'xml', 'KAS VAT-UE XML', 'KAS', 'monthly', '25th of following month', R_FAST),
    ],
    registers: [
      reg('pl_krs', 'KRS / CEIDG (e-KRS Portal)', 'PL', false, 'manual_or_agent', 'https://wyszukiwarka-krs.ms.gov.pl/dane-szczegolowe/{id}', '10-digit KRS number (leading zeros), e.g. 0000123456.', ['legal_name', 'status', 'registered_address', 'annual_accounts', 'officers']),
    ],
  },
  HU: {
    countryCode: 'HU',
    countryName: 'Hungary',
    currency: 'HUF',
    taxAuthority: 'NAV (Nemzeti Adó- és Vámhivatal)',
    exports: [
      exp('hu_afa_65', 'VAT Return (65 / eÁFA)', 'vat', 'xml', 'NAV 65 / eÁFA XML', 'NAV', 'monthly', '20th of following month'),
      exp('hu_online_szamla', 'Real-Time Invoice Reporting', 'einvoice', 'xml', 'NAV Online Számla 3.0 XML', 'NAV', 'real_time', 'Real-time transmission on invoice issue', R_STD),
      exp('hu_tao', 'Corporate Income Tax (29 / TAO)', 'cit', 'xml', 'NAV 29 TAO XML', 'NAV', 'annual', '31 May following FY (5 months post-FY)', R_ANNUAL),
      exp('hu_annual_accounts', 'Statutory Accounts (e-Beszámoló)', 'annual_accounts', 'xml', 'e-Beszámoló Financial Statements', 'IM / Céginformációs Szolgálat', 'annual', '31 May following FY', R_ANNUAL),
      exp('hu_payroll_08', 'Monthly Payroll & Social (08)', 'payroll', 'xml', 'NAV 08 Payroll Declaration XML', 'NAV', 'monthly', '12th of following month', R_FAST),
      exp('hu_a60', 'EU Recap Statement (A60)', 'ec_sales', 'xml', 'NAV A60 Recapitulative XML', 'NAV', 'monthly', '20th of following month', R_FAST),
    ],
    registers: [
      reg('hu_ecegjegyzek', 'e-Cégjegyzék (Company Register)', 'HU', false, 'manual_or_agent', 'https://www.e-cegjegyzek.hu/?cegadatlap/{id}', '10-digit cégjegyzékszám (e.g. 01-09-123456).', SIG_STD),
    ],
  },
}
