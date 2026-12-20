import type { FinanceInvoicingJurisdictionSpec, FinanceInvoicingLegalForm } from './types.js'

const EU_LEGAL_FORMS: readonly FinanceInvoicingLegalForm[] = [
  'eu_private_limited', 'eu_public_limited', 'eu_partnership', 'eu_sole_trader', 'eu_branch',
]
const EU_CORP_FORMS: readonly FinanceInvoicingLegalForm[] = ['eu_private_limited', 'eu_public_limited', 'eu_branch']

export const SOUTHERN_INVOICING_JURISDICTIONS: readonly FinanceInvoicingJurisdictionSpec[] = Object.freeze([
  {
    countryCode: 'ES', countryName: 'Spain', isEuMember: true, currency: 'EUR',
    defaultLocale: 'es-ES', supportedLocales: ['es-ES', 'en-GB'],
    defaultTerritory: 'eu_mainland', allowedTerritories: ['eu_mainland'],
    legalForms: EU_LEGAL_FORMS, corporateLegalForms: EU_CORP_FORMS,
    vat: {
      euVatPrefix: 'ES', vatScheme: 'ES_NIF_IVA', domesticTaxIdScheme: 'ES_NIF',
      standardRatePercent: '21', reducedRatePercents: ['10', '4'], zeroRatePermitted: true,
      vatPattern: '^ES([A-Z]\\d{7}[A-Z0-9]|\\d{8}[A-Z]|[XYZ]\\d{7}[A-Z])$', vatExample: 'ESB12345678',
      fxMethod: 'ecb', fxSourceLabel: 'ECB / Banco de España rate (Art. 79.Eleven LIVA)',
      requireLocalCurrencyVatOnForeignInvoice: true,
    },
    companyRegister: {
      registrationScheme: 'ES_NIF', registrationLabel: 'NIF / Registro Mercantil',
      registrationPattern: '^([A-HJNP-SUVW]\\d{7}[0-9A-J]|\\d{8}[A-Z]|[XYZ]\\d{7}[A-Z])$', registrationExample: 'B12345678',
      registrationRequiredForCorporate: true,
      requiredCorporateStatutoryFields: ['register_entry'],
      recommendedStatutoryFields: ['share_capital'],
    },
    issueDeadline: {
      domesticB2bMaxDays: null, intraEuFollowMonthDay: 15,
      ruleSummary: 'RD 1619/2012 Art. 11: B2B invoice before the 16th day of the month following the accrual date.',
    },
    retention: { accountingYears: 6, vatYears: 4, statutoryBasis: 'Código de Comercio Art. 30 (6 years commercial) & LGT Art. 66 (4 years tax).' },
    eInvoicing2026: {
      domesticB2bStatus: 'real_time_reporting_mandatory', systemName: 'SII / TicketBAI (Basque) / upcoming Verifactu & Ley Crea y Crece',
      effectiveNote: 'SII real-time reporting applies to large/REDEME taxpayers (Basque provinces use TicketBAI); Verifactu & Ley Crea y Crece B2B phases roll out 2027–2028. Canary Islands/Ceuta/Melilla excluded from mainland IVA.',
      statutoryNotice: 'Spanish SII/TicketBAI taxpayers must report invoice records to AEAT/Foral authorities; Canary Islands, Ceuta & Melilla are outside mainland IVA.',
    },
    mandatoryMentions: {
      reverseChargeEuB2b: 'Inversión del sujeto pasivo — Reverse charge (Art. 196 Directive 2006/112/EC)',
      intraEuGoodsExempt: 'Entrega intracomunitaria exenta (Art. 25 Ley 37/1992 LIVA / Art. 138 Directive 2006/112/EC)',
      nonVatRegistered: 'Operación exenta / no sujeta a IVA',
      outsideScopeExport: 'Operación no sujeta por reglas de localización (Art. 69 Ley 37/1992 LIVA)',
      creditNoteTitle: 'Factura rectificativa',
    },
    statutorySources: [
      { id: 'ES-RD-1619', url: 'https://www.boe.es/buscar/act.php?id=BOE-A-2012-14696', citation: 'RD 1619/2012 (Reglamento de facturación) Art. 6, 11; Ley 37/1992 LIVA; Código de Comercio Art. 24, 30', effectiveFrom: '2026-01-01' },
    ],
  },
  {
    countryCode: 'PT', countryName: 'Portugal', isEuMember: true, currency: 'EUR',
    defaultLocale: 'pt-PT', supportedLocales: ['pt-PT', 'en-GB'],
    defaultTerritory: 'eu_mainland', allowedTerritories: ['eu_mainland'],
    legalForms: EU_LEGAL_FORMS, corporateLegalForms: EU_CORP_FORMS,
    vat: {
      euVatPrefix: 'PT', vatScheme: 'PT_NIF_IVA', domesticTaxIdScheme: 'PT_NIF',
      standardRatePercent: '23', reducedRatePercents: ['13', '6'], zeroRatePermitted: false,
      vatPattern: '^PT\\d{9}$', vatExample: 'PT501234567',
      fxMethod: 'ecb', fxSourceLabel: 'ECB / Banco de Portugal rate',
      requireLocalCurrencyVatOnForeignInvoice: true,
    },
    companyRegister: {
      registrationScheme: 'PT_NIPC', registrationLabel: 'NIPC / NIF',
      registrationPattern: '^\\d{9}$', registrationExample: '501234567',
      registrationRequiredForCorporate: true,
      requiredCorporateStatutoryFields: ['register_entry', 'share_capital'],
      recommendedStatutoryFields: [],
    },
    issueDeadline: {
      domesticB2bMaxDays: 5, intraEuFollowMonthDay: 15,
      ruleSummary: 'Art. 36(1) CIVA: within 5 working days of supply; intra-EU by 15th of following month.',
    },
    retention: { accountingYears: 10, vatYears: 10, statutoryBasis: 'Art. 52 CIVA & DL 28/2019 Art. 19 (10 years).' },
    eInvoicing2026: {
      domesticB2bStatus: 'mandatory_clearance_gateway', systemName: 'AT-Certified Invoicing Software + ATCUD + QR Code (DL 28/2019)',
      effectiveNote: 'Portugal requires AT-certified invoicing software, pre-registered series ATCUD code, and QR code on every fiscal invoice (QES requirement deferred to 2027).',
      statutoryNotice: 'Portuguese fiscal invoices require AT-certified software with ATCUD & QR code under DL 28/2019; Nessie PDF output is not AT-certified software.',
    },
    mandatoryMentions: {
      reverseChargeEuB2b: 'IVA — autoliquidação / Reverse charge (Art. 6.º CIVA / Art. 196 Directive 2006/112/EC)',
      intraEuGoodsExempt: 'Isento de IVA — transmissão intracomunitária (Art. 14.º RITI / Art. 138 Directive 2006/112/EC)',
      nonVatRegistered: 'IVA — regime de isenção (Art. 53.º CIVA)',
      outsideScopeExport: 'IVA — não sujeito / prestação de serviços fora da UE (Art. 6.º CIVA)',
      creditNoteTitle: 'Nota de crédito',
    },
    statutorySources: [
      { id: 'PT-CIVA-36', url: 'https://info.portaldasfinancas.gov.pt/', citation: 'CIVA Art. 36, 52; CSC Art. 171 (capital social, conservatória); DL 28/2019 (ATCUD, QR)', effectiveFrom: '2026-01-01' },
    ],
  },
  {
    countryCode: 'IT', countryName: 'Italy', isEuMember: true, currency: 'EUR',
    defaultLocale: 'it-IT', supportedLocales: ['it-IT', 'en-GB'],
    defaultTerritory: 'eu_mainland', allowedTerritories: ['eu_mainland'],
    legalForms: EU_LEGAL_FORMS, corporateLegalForms: EU_CORP_FORMS,
    vat: {
      euVatPrefix: 'IT', vatScheme: 'IT_PIVA', domesticTaxIdScheme: 'IT_CF',
      standardRatePercent: '22', reducedRatePercents: ['10', '5', '4'], zeroRatePermitted: false,
      vatPattern: '^IT\\d{11}$', vatExample: 'IT12345678901',
      fxMethod: 'ecb', fxSourceLabel: 'ECB reference exchange rate',
      requireLocalCurrencyVatOnForeignInvoice: true,
    },
    companyRegister: {
      registrationScheme: 'IT_REA', registrationLabel: 'Numero REA / Registro Imprese',
      registrationPattern: '^([A-Z]{2}-?\\d{1,7}|\\d{11})$', registrationExample: 'MI-1234567',
      registrationRequiredForCorporate: true,
      requiredCorporateStatutoryFields: ['register_entry', 'share_capital'],
      recommendedStatutoryFields: ['sole_shareholder_notice'],
    },
    issueDeadline: {
      domesticB2bMaxDays: 12, intraEuFollowMonthDay: 15,
      ruleSummary: 'D.P.R. 633/1972 Art. 21(4): immediate invoice within 12 days of supply (deferred by 15th of following month).',
    },
    retention: { accountingYears: 10, vatYears: 10, statutoryBasis: 'Codice Civile Art. 2220 & D.P.R. 633/1972 Art. 39 (10 years conservazione sostitutiva).' },
    eInvoicing2026: {
      domesticB2bStatus: 'mandatory_clearance_gateway', systemName: 'Sistema di Interscambio (SdI — FatturaPA XML)',
      effectiveNote: 'Mandatory for all Italian domestic B2B and B2C invoices via SdI FatturaPA XML (plus esterometro/TD17-TD19 for cross-border).',
      statutoryNotice: 'Italy mandates XML FatturaPA clearance through SdI; a PDF is only a courtesy copy and does not replace the SdI e-invoice.',
    },
    mandatoryMentions: {
      reverseChargeEuB2b: 'Inversione contabile — Reverse charge (Art. 21(6-bis) D.P.R. 633/1972 / Art. 196 Directive 2006/112/EC)',
      intraEuGoodsExempt: 'Operazione non imponibile — cessione intracomunitaria (Art. 41 D.L. 331/1993)',
      nonVatRegistered: 'Operazione effettuata ai sensi dell’art. 1, commi 54–89, Legge n. 190/2014 (regime forfettario)',
      outsideScopeExport: 'Operazione non soggetta — Art. 7-ter D.P.R. 633/1972 (B2B extra-UE)',
      creditNoteTitle: 'Nota di credito',
    },
    statutorySources: [
      { id: 'IT-DPR-633', url: 'https://www.agenziaentrate.gov.it/', citation: 'D.P.R. 633/1972 Art. 21, 39; Codice Civile Art. 2220, 2250; D.Lgs. 127/2015 (SdI FatturaPA)', effectiveFrom: '2026-01-01' },
    ],
  },
  {
    countryCode: 'GR', countryName: 'Greece', isEuMember: true, currency: 'EUR',
    defaultLocale: 'el-GR', supportedLocales: ['el-GR', 'en-GB'],
    defaultTerritory: 'eu_mainland', allowedTerritories: ['eu_mainland'],
    legalForms: EU_LEGAL_FORMS, corporateLegalForms: EU_CORP_FORMS,
    vat: {
      euVatPrefix: 'EL', vatScheme: 'GR_EL_VAT', domesticTaxIdScheme: 'GR_AFM',
      standardRatePercent: '24', reducedRatePercents: ['13', '6'], zeroRatePermitted: false,
      vatPattern: '^EL\\d{9}$', vatExample: 'EL123456789',
      fxMethod: 'ecb', fxSourceLabel: 'ECB reference exchange rate',
      requireLocalCurrencyVatOnForeignInvoice: true,
    },
    companyRegister: {
      registrationScheme: 'GR_GEMI', registrationLabel: 'Αριθμός Γ.Ε.ΜΗ. (GEMI)',
      registrationPattern: '^\\d{12}$', registrationExample: '123456789000',
      registrationRequiredForCorporate: true,
      requiredCorporateStatutoryFields: ['tax_office'],
      recommendedStatutoryFields: ['register_entry'],
    },
    issueDeadline: {
      domesticB2bMaxDays: null, intraEuFollowMonthDay: 15,
      ruleSummary: 'Law 4308/2014 Art. 11: by the 15th day of the month following the supply.',
    },
    retention: { accountingYears: 5, vatYears: 5, statutoryBasis: 'Law 4308/2014 Art. 7 & Law 5104/2024 Art. 13 (5 years; longer if tax audit/dispute open).' },
    eInvoicing2026: {
      domesticB2bStatus: 'real_time_reporting_mandatory', systemName: 'myDATA (AADE / IAPR) & Law 5222/2025 B2B rollout',
      effectiveNote: 'Real-time transmission of invoice data to AADE myDATA (with MARK identifier & QR code) is mandatory for Greek businesses.',
      statutoryNotice: 'Greece mandates real-time reporting to AADE myDATA (MARK/QR); a standalone PDF without myDATA transmission does not satisfy Greek fiscal reporting.',
    },
    mandatoryMentions: {
      reverseChargeEuB2b: 'Αντίστροφη επιβάρυνση — Reverse charge (Ν. 5144/2024 / Art. 196 Directive 2006/112/EC)',
      intraEuGoodsExempt: 'Απαλλαγή ΦΠΑ — Ενδοκοινοτική παράδοση (Ν. 5144/2024 / Art. 138 Directive 2006/112/EC)',
      nonVatRegistered: 'Απαλλαγή ΦΠΑ μικρών επιχειρήσεων (Ν. 5144/2024)',
      outsideScopeExport: 'Εκτός πεδίου ΦΠΑ Ελλάδας — παροχή υπηρεσιών B2B εκτός ΕΕ',
      creditNoteTitle: 'Πιστωτικό τιμολόγιο',
    },
    statutorySources: [
      { id: 'GR-L5144-2024', url: 'https://www.aade.gr/', citation: 'Law 5144/2024 (Greek VAT Code), Law 4308/2014 (Greek Accounting Standards Art. 8–11) & Law 4919/2022 (GEMI)', effectiveFrom: '2026-01-01' },
    ],
  },
  {
    countryCode: 'CY', countryName: 'Cyprus', isEuMember: true, currency: 'EUR',
    defaultLocale: 'en-CY', supportedLocales: ['en-CY', 'el-CY', 'en-GB'],
    defaultTerritory: 'eu_mainland', allowedTerritories: ['eu_mainland'],
    legalForms: EU_LEGAL_FORMS, corporateLegalForms: EU_CORP_FORMS,
    vat: {
      euVatPrefix: 'CY', vatScheme: 'CY_VAT', domesticTaxIdScheme: null,
      standardRatePercent: '19', reducedRatePercents: ['9', '5', '3'], zeroRatePermitted: true,
      vatPattern: '^CY\\d{8}[A-Z]$', vatExample: 'CY10123456L',
      fxMethod: 'ecb', fxSourceLabel: 'ECB / Central Bank of Cyprus rate',
      requireLocalCurrencyVatOnForeignInvoice: true,
    },
    companyRegister: {
      registrationScheme: 'CY_HE', registrationLabel: 'Registrar of Companies number (HE)',
      registrationPattern: '^HE\\d{1,6}$', registrationExample: 'HE123456',
      registrationRequiredForCorporate: true,
      requiredCorporateStatutoryFields: [],
      recommendedStatutoryFields: ['register_entry'],
    },
    issueDeadline: {
      domesticB2bMaxDays: 30, intraEuFollowMonthDay: 15,
      ruleSummary: 'Cyprus VAT Regulations Reg 13: within 30 days of supply; intra-EU by 15th of following month.',
    },
    retention: { accountingYears: 6, vatYears: 6, statutoryBasis: 'Assessment and Collection of Taxes Law & VAT Law 95(I)/2000 (6 years from end of tax year).' },
    eInvoicing2026: {
      domesticB2bStatus: 'pdf_permitted_with_consent', systemName: 'PDF / Peppol (B2G mandatory; B2B PDF permitted)',
      effectiveNote: 'PDF invoices permitted for domestic B2B with recipient acceptance.',
      statutoryNotice: 'Cyprus electronic invoices require recipient acceptance and integrity controls under VAT Law 95(I)/2000.',
    },
    mandatoryMentions: {
      reverseChargeEuB2b: 'Αντίστροφη επιβάρυνση — Reverse charge (Art. 196 Directive 2006/112/EC)',
      intraEuGoodsExempt: 'Zero-rated intra-Community supply of goods (Art. 138 Directive 2006/112/EC)',
      nonVatRegistered: 'Not VAT registered in Cyprus — no VAT charged',
      outsideScopeExport: 'Outside the scope of Cyprus VAT — B2B non-EU supply',
      creditNoteTitle: 'Credit note / Πιστωτικό σημείωμα',
    },
    statutorySources: [
      { id: 'CY-VAT-95', url: 'https://www.mof.gov.cy/mof/tax/taxdep.nsf/', citation: 'Cyprus VAT Law 95(I)/2000, VAT Regulations Reg 13 & Companies Law Cap. 113', effectiveFrom: '2026-01-01' },
    ],
  },
  {
    countryCode: 'MT', countryName: 'Malta', isEuMember: true, currency: 'EUR',
    defaultLocale: 'en-MT', supportedLocales: ['en-MT', 'mt-MT', 'en-GB'],
    defaultTerritory: 'eu_mainland', allowedTerritories: ['eu_mainland'],
    legalForms: EU_LEGAL_FORMS, corporateLegalForms: EU_CORP_FORMS,
    vat: {
      euVatPrefix: 'MT', vatScheme: 'MT_VAT', domesticTaxIdScheme: null,
      standardRatePercent: '18', reducedRatePercents: ['12', '7', '5'], zeroRatePermitted: true,
      vatPattern: '^MT[1-9]\\d{7}$', vatExample: 'MT12345678',
      fxMethod: 'ecb', fxSourceLabel: 'ECB reference exchange rate',
      requireLocalCurrencyVatOnForeignInvoice: true,
    },
    companyRegister: {
      registrationScheme: 'MT_REG', registrationLabel: 'MBR Company Registration Number',
      registrationPattern: '^C\\d{1,6}$', registrationExample: 'C12345',
      registrationRequiredForCorporate: true,
      requiredCorporateStatutoryFields: [],
      recommendedStatutoryFields: ['register_entry'],
    },
    issueDeadline: {
      domesticB2bMaxDays: null, intraEuFollowMonthDay: 15,
      ruleSummary: 'VAT Act Cap. 406 12th Schedule: by the 15th day of the month following the chargeable event.',
    },
    retention: { accountingYears: 10, vatYears: 6, statutoryBasis: 'Companies Act Cap. 386 Art. 163 (10 years) & VAT Act Cap. 406 Art. 48 (6 years).' },
    eInvoicing2026: {
      domesticB2bStatus: 'pdf_permitted_with_consent', systemName: 'PDF / Peppol (B2G mandatory; B2B PDF permitted)',
      effectiveNote: 'PDF invoices permitted for domestic B2B with recipient acceptance.',
      statutoryNotice: 'Electronic invoices in Malta require recipient acceptance under VAT Act Cap. 406 12th Schedule.',
    },
    mandatoryMentions: {
      reverseChargeEuB2b: 'Reverse charge — customer to account for VAT (Art. 196 Directive 2006/112/EC)',
      intraEuGoodsExempt: 'Exempt with credit — intra-Community supply of goods (Art. 138 Directive 2006/112/EC)',
      nonVatRegistered: 'Exempt under Article 11 of the Malta VAT Act (Small Undertaking)',
      outsideScopeExport: 'Outside the scope of Malta VAT — B2B supply outside EU',
      creditNoteTitle: 'Credit note',
    },
    statutorySources: [
      { id: 'MT-VAT-406', url: 'https://legislation.mt/eli/cap/406/eng', citation: 'VAT Act Cap. 406 Art. 48 & 12th Schedule; Companies Act Cap. 386 Art. 76, 163', effectiveFrom: '2026-01-01' },
    ],
  },
  {
    countryCode: 'SI', countryName: 'Slovenia', isEuMember: true, currency: 'EUR',
    defaultLocale: 'sl-SI', supportedLocales: ['sl-SI', 'en-GB'],
    defaultTerritory: 'eu_mainland', allowedTerritories: ['eu_mainland'],
    legalForms: EU_LEGAL_FORMS, corporateLegalForms: EU_CORP_FORMS,
    vat: {
      euVatPrefix: 'SI', vatScheme: 'SI_DDV', domesticTaxIdScheme: null,
      standardRatePercent: '22', reducedRatePercents: ['9.5', '5'], zeroRatePermitted: false,
      vatPattern: '^SI\\d{8}$', vatExample: 'SI12345678',
      fxMethod: 'ecb', fxSourceLabel: 'ECB reference exchange rate',
      requireLocalCurrencyVatOnForeignInvoice: true,
    },
    companyRegister: {
      registrationScheme: 'SI_MATICNA', registrationLabel: 'Matična številka',
      registrationPattern: '^\\d{10}$', registrationExample: '1234567000',
      registrationRequiredForCorporate: true,
      requiredCorporateStatutoryFields: ['register_entry', 'share_capital'],
      recommendedStatutoryFields: [],
    },
    issueDeadline: {
      domesticB2bMaxDays: null, intraEuFollowMonthDay: 15,
      ruleSummary: 'ZDDV-1 Art. 81: intra-EU goods & reverse-charge services by 15th of following month.',
    },
    retention: { accountingYears: 10, vatYears: 10, statutoryBasis: 'ZDDV-1 Art. 86 (10 years; 20 years for immovable property).' },
    eInvoicing2026: {
      domesticB2bStatus: 'pdf_permitted_with_consent', systemName: 'e-SLOG 2.0 / Peppol (B2G mandatory; B2B planned 2028)',
      effectiveNote: 'PDF permitted for domestic B2B with recipient consent; e-SLOG/Peppol mandatory for B2G (mandatory B2B e-invoicing scheduled for 2028).',
      statutoryNotice: 'Slovenian B2G invoices require e-SLOG 2.0/Peppol; domestic B2B e-invoicing mandate is scheduled for 2028.',
    },
    mandatoryMentions: {
      reverseChargeEuB2b: 'Obrnjena davčna obveznost — Reverse charge (ZDDV-1 / Art. 196 Directive 2006/112/EC)',
      intraEuGoodsExempt: 'Oproščeno DDV — dobava blaga znotraj Unije (46. čl. ZDDV-1 / Art. 138 Directive 2006/112/EC)',
      nonVatRegistered: 'DDV ni obračunan na podlagi 1. odstavka 94. člena ZDDV-1',
      outsideScopeExport: 'DDV ni obračunan — kraj opravljanja storitve izven EU (25. čl. ZDDV-1)',
      creditNoteTitle: 'Dobropis',
    },
    statutorySources: [
      { id: 'SI-ZDDV-82', url: 'https://pisrs.si/', citation: 'ZDDV-1 Art. 81, 82, 86, 94 & ZGD-1 Art. 45 (poslovni dokumenti)', effectiveFrom: '2026-01-01' },
    ],
  },
])
