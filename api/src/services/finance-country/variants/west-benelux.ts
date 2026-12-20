import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler, escapeXml } from '../base-handler.js'
import type { CountryExportArtifact, CountryFinanceDeps } from '../types.js'

/** Belgium (BE) 2026 — ISoc 20%/25%, Mandatory B2B Peppol 1 Jan 2026, 10% CGT €10k exemption, VVPRbis 18%. */
export class BeCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'BE',
      countryName: 'Belgium',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'FPS Finance (FOD Financiën / SPF Finances)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 21,
        reducedRates: [12, 6, 0],
        registrationThreshold: 25_000,
        filingCadence: 'monthly (20th) / quarterly (25th)',
        euVatPrefix: 'BE',
      },
      cit: {
        standardRate: 25,
        smeRate: 20,
        smeProfitThreshold: 100_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026 (AY 2027)',
        personalAllowance: 11_550,
        brackets: [
          { from: 0, upTo: 16_720, ratePercent: 25, label: 'BE IPP 25%' },
          { from: 16_720, upTo: 29_510, ratePercent: 40, label: 'BE IPP 40%' },
          { from: 29_510, upTo: 51_070, ratePercent: 45, label: 'BE IPP 45%' },
          { from: 51_070, upTo: null, ratePercent: 50, label: 'BE IPP 50%' },
        ],
        municipalTaxRate: 7,
        dividendTaxRate: 30,
        dividendAllowance: 833,
        capitalGainsRate: 10,
        capitalGainsAllowance: 10_000,
        cryptoTaxRate: 10,
      },
      social: {
        employeeRatePercent: 13.07,
        employerRatePercent: 25,
        selfEmployedRatePercent: 20.5,
        contributionLabels: {
          employee: 'RSZ / ONSS Employee (13.07%)',
          employer: 'RSZ / ONSS Employer (25% private-sector white-collar base; employerCap €86,700/qtr = €346,800/yr)',
        },
      },
      retention: { accountingYears: 7, vatYears: 7, payrollYears: 7 },
      identifiers: {
        vatRegex: /^BE[01]\d{9}$/,
        companyRegRegex: /^[01]\d{3}\.?\d{3}\.?\d{3}$/,
        personalTinRegex: /^\d{11}$/,
        vatExample: 'BE0123456789',
      },
      primaryExportDialect: {
        id: 'be-peppol-ubl',
        filenamePrefix: 'be-peppol-intervat',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Peppol BIS 3.0 UBL 2.1 / Intervat XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Mandatory structured B2B e-invoicing via Peppol BIS 3.0 live from 1 January 2026.',
        '2026 Arizona coalition reforms: 10% CGT on financial assets & crypto (€10k exemption), VVPRbis 18% from 1 Jul 2026, retention reverted to 7 yrs.',
        'AY 2027 SME director minimum remuneration €51,000 (Law 15 Jul 2026); 25% private-sector white-collar employer base (employerCap €86,700/qtr = €346,800/yr).',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const digits = vatNumber.slice(2)
    const num = Number(digits.slice(0, 8))
    const check = Number(digits.slice(8, 10))
    return 97 - (num % 97) === check
  }
}

/** Netherlands (NL) 2026 — Vpb 19%/25.8%, Box 1/2/3, BTW 21% (incl. 2026 hotels), XAF XML Auditfile. */
export class NlCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'NL',
      countryName: 'Netherlands',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Belastingdienst',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 21,
        reducedRates: [9, 0],
        registrationThreshold: 20_000,
        filingCadence: 'quarterly/monthly (last day of following month)',
        euVatPrefix: 'NL',
      },
      cit: {
        standardRate: 25.8,
        smeRate: 19,
        smeProfitThreshold: 200_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        basicTaxCredit: 3_115,
        brackets: [
          { from: 0, upTo: 38_883, ratePercent: 35.75, label: 'NL Box 1 Band 1 (35.75%)' },
          { from: 38_883, upTo: 78_426, ratePercent: 37.56, label: 'NL Box 1 Band 2 (37.56%)' },
          { from: 78_426, upTo: null, ratePercent: 49.5, label: 'NL Box 1 Band 3 (49.50%)' },
        ],
        dividendTaxRate: 24.5,
        capitalGainsRate: 36,
        capitalGainsAllowance: 59_357,
        cryptoTaxRate: 36,
      },
      social: {
        employeeRatePercent: 0,
        employerRatePercent: 16.63,
        employerCap: 79_409,
        selfEmployedRatePercent: 4.85,
        contributionLabels: {
          employee: 'NL Volksverzekeringen (included in Box 1 Band 1)',
          employer: 'NL Werknemersverzekeringen (AWf + Aof + Whk + Zvw ~16.63%)',
        },
      },
      retention: { accountingYears: 7, vatYears: 7, payrollYears: 7 },
      identifiers: {
        vatRegex: /^NL\d{9}B\d{2}$/,
        companyRegRegex: /^\d{8}$/,
        personalTinRegex: /^\d{9}$/,
        vatExample: 'NL001234567B01',
      },
      primaryExportDialect: {
        id: 'nl-xaf-auditfile',
        filenamePrefix: 'nl-xaf-auditfile',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'XML Auditfile Financieel (XAF 3.2/4.0)',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Hotel/lodging VAT rose from 9% to 21% on 1 Jan 2026; camping remains 9%.',
        'Box 2 substantial interest dividends: 24.5% up to €68,843, 31% above (enacted 2027 cut: 23.5%/29%).',
      ],
    }, deps)
  }

  override calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution'] {
    const res = super.calculatePersonalAndDistribution(request, corporateTax)
    if (request.dividendDistribution && request.dividendDistribution.grossAmount > 68_843
      && request.dividendDistribution.recipientKind === 'resident_individual') {
      const gross = request.dividendDistribution.grossAmount
      const tax = this.round(68_843 * 0.245 + (gross - 68_843) * 0.31)
      return {
        ...res,
        dividendTaxWithheld: tax,
        dividendNetCash: this.round(gross - tax),
      }
    }
    return res
  }
}

/** Luxembourg (LU) 2026 — IRC 14%/16% + 7% Sol + ICC 6.75% (23.87%), TVA 17%, CCSS 2026 8.5% pension, FAIA XML. */
export class LuCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'LU',
      countryName: 'Luxembourg',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'ACD / AED',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 17,
        reducedRates: [14, 8, 3],
        registrationThreshold: 50_000,
        filingCadence: 'monthly (>€620k) / quarterly (€112k–€620k) / annual',
        euVatPrefix: 'LU',
      },
      cit: {
        standardRate: 16,
        smeRate: 14,
        smeProfitThreshold: 175_000,
        surtaxPercentOfCit: 7,
        localTradeTaxLabel: 'ICC Municipal Business Tax (Lux City 6.75%)',
        localTradeTaxRate: 6.75,
        minimumTax: 535,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 13_230,
        brackets: [
          { from: 0, upTo: 20_000, ratePercent: 14, label: 'LU IRPP Lower bands avg' },
          { from: 20_000, upTo: 50_000, ratePercent: 30, label: 'LU IRPP Mid bands' },
          { from: 50_000, upTo: 221_640, ratePercent: 40, label: 'LU IRPP Upper bands' },
          { from: 221_640, upTo: null, ratePercent: 42, label: 'LU IRPP Top (42%)' },
        ],
        solidaritySurchargeLabel: 'Fonds pour l’emploi (7%/9%)',
        solidarityThreshold: 150_000,
        solidarityRatePercent: 9,
        dividendTaxRate: 15,
        capitalGainsRate: 42,
        cryptoTaxRate: 42,
        cryptoExemptAfterMonths: 6,
      },
      social: {
        employeeRatePercent: 12.95,
        employeeCap: 166_279.56,
        employerRatePercent: 13.8,
        employerCap: 166_279.56,
        selfEmployedRatePercent: 25,
        contributionLabels: {
          employee: 'CCSS Employee (8.5% pension + 3.05% health + 1.4% dependence)',
          employer: 'CCSS Employer (8.5% pension + health + Mutualité + AAA)',
        },
      },
      retention: { accountingYears: 10, vatYears: 10, payrollYears: 10 },
      identifiers: {
        vatRegex: /^LU\d{8}$/,
        companyRegRegex: /^B\d{1,7}$/,
        personalTinRegex: /^\d{13}$/,
        vatExample: 'LU26375245',
      },
      primaryExportDialect: {
        id: 'lu-faia-xml',
        filenamePrefix: 'lu-faia-saft',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'AED FAIA SAF-T LU v2.01 XML + PCN 2020',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        '2026 combined Lux City CIT: 16% IRC + 7% solidarity = 17.12% + 6.75% ICC = 23.87% (Bill 8800 cuts IRC 1pp in 2027).',
        '2026 CCSS pension rose to 8.50% EE / 8.50% ER; >6-month crypto/share gains tax-free in 2026 (extends to 12m in 2027).',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const body = Number(vatNumber.slice(2, 8))
    const check = Number(vatNumber.slice(8, 10))
    return body % 89 === check
  }

  override generateCountryExports(
    request: CountryTaxCalculationRequest,
    summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  ): CountryExportArtifact[] {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<AuditFile xmlns="urn:OECD:StandardAuditFile-Taxation/2.00" country="LU" version="FAIA-2.01">',
      '  <Header>',
      `    <CompanyName>${escapeXml(request.entityName)}</CompanyName>`,
      `    <FiscalYear>${request.taxYear}</FiscalYear>`,
      '    <DefaultCurrencyCode>EUR</DefaultCurrencyCode>',
      '    <TaxAccountingBasis>PCN-2020</TaxAccountingBasis>',
      '  </Header>',
      '  <SourceDocuments>',
      `    <SalesInvoices count="${request.invoices.length}" totalNet="${this.formatDecimal(summary.vat.totalTaxableSalesNet)}" totalVat="${this.formatDecimal(summary.vat.outputVat)}" />`,
      `    <PurchaseInvoices count="${request.receipts.length}" totalNet="${this.formatDecimal(summary.vat.totalPurchasesNet)}" totalVat="${this.formatDecimal(summary.vat.deductibleInputVat)}" />`,
      '  </SourceDocuments>',
      '</AuditFile>',
      '',
    ].join('\n')
    return [{
      id: this.spec.primaryExportDialect.id,
      filename: `lu-faia-${request.taxYear}.xml`,
      format: 'xml',
      mimeType: 'application/xml',
      dialect: this.spec.primaryExportDialect.dialectName,
      content: Buffer.from(xml, 'utf8'),
    }]
  }
}
