import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler } from '../base-handler.js'
import type { CountryFinanceDeps } from '../types.js'

/**
 * Greece (GR) 2026 — CIT 22%, VAT 24% (EL prefix), Law 5246/2025 6-band PIT, e-EFKA 13.37%/21.79%, 5%
 * dividends, myDATA XML.
 */
export class GrCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'GR',
      countryName: 'Greece',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'AADE / IAPR (myDATA)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 24,
        reducedRates: [13, 6],
        registrationThreshold: 10_000,
        filingCadence: 'monthly/quarterly Form 050 + real-time myDATA XML',
        euVatPrefix: 'EL',
      },
      cit: { standardRate: 22, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026 (Law 5246/2025)',
        personalAllowance: 0,
        basicTaxCredit: 777,
        brackets: [
          { from: 0, upTo: 10_000, ratePercent: 9, label: 'GR PIT 9%' },
          { from: 10_000, upTo: 20_000, ratePercent: 20, label: 'GR PIT 20%' },
          { from: 20_000, upTo: 30_000, ratePercent: 26, label: 'GR PIT 26%' },
          { from: 30_000, upTo: 40_000, ratePercent: 34, label: 'GR PIT 34%' },
          { from: 40_000, upTo: 60_000, ratePercent: 39, label: 'GR PIT 39%' },
          { from: 60_000, upTo: null, ratePercent: 44, label: 'GR PIT 44%' },
        ],
        dividendTaxRate: 5,
        capitalGainsRate: 15,
        cryptoTaxRate: 10,
      },
      social: {
        employeeRatePercent: 13.37,
        employeeCap: 108_667.16,
        employerRatePercent: 21.79,
        employerCap: 108_667.16,
        selfEmployedRatePercent: 20,
        selfEmployedMinAnnual: 3_129.24,
        contributionLabels: {
          employee: 'e-EFKA KPK 101 Employee (13.37%)',
          employer: 'e-EFKA KPK 101 Employer (21.79%)',
        },
      },
      retention: { accountingYears: 10, vatYears: 5, payrollYears: 10 },
      identifiers: {
        vatRegex: /^EL\d{9}$/,
        companyRegRegex: /^\d{12}$/,
        personalTinRegex: /^\d{9}$/,
        vatExample: 'EL094014201',
      },
      primaryExportDialect: {
        id: 'gr-mydata-xml',
        filenamePrefix: 'gr-aade-mydata-v2',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'AADE myDATA XML v2.0.2',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Greek EU VAT prefix is EL (not GR); Mount Athos excluded;'
          + ' eligible Aegean islands get 30% reduced VAT (17%/9%/4%).',
        'myDATA v2.0.2 real-time e-Books + mandatory B2B e-invoicing Phases 1 & 2 live in 2026; 5% dividend WHT.',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const d = vatNumber.slice(2).split('').map(Number)
    let sum = 0
    for (let i = 0; i < 8; i++) sum += d[i]! * (2 ** (8 - i))
    return (sum % 11) % 10 === d[8]
  }
}

/**
 * Cyprus (CY) 2026 — Landmark 2026 Reform: CIT 15%, DDD abolished, SDC 5% (0% Non-Dom), PIT 0% ≤€22k, 8%
 * crypto, SI 8.8% + GeSY.
 */
export class CyCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'CY',
      countryName: 'Cyprus',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Cyprus Tax Department (TFA)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 19,
        reducedRates: [9, 5, 3, 0],
        registrationThreshold: 15_600,
        filingCadence: 'quarterly TFA VAT return (10th of M+2) + monthly VIES (15th)',
        euVatPrefix: 'CY',
      },
      cit: { standardRate: 15, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026 (Law 244(I)/2025)',
        personalAllowance: 22_000,
        brackets: [
          { from: 0, upTo: 10_000, ratePercent: 20, label: 'CY PIT 20% (€22k–€32k)' },
          { from: 10_000, upTo: 20_000, ratePercent: 25, label: 'CY PIT 25% (€32k–€42k)' },
          { from: 20_000, upTo: 50_000, ratePercent: 30, label: 'CY PIT 30% (€42k–€72k)' },
          { from: 50_000, upTo: null, ratePercent: 35, label: 'CY PIT 35% (>€72k)' },
        ],
        dividendTaxRate: 7.65,
        capitalGainsRate: 0,
        cryptoTaxRate: 8,
      },
      social: {
        employeeRatePercent: 11.45,
        employerRatePercent: 15.4,
        selfEmployedRatePercent: 21.1,
        contributionLabels: {
          employee: 'Cyprus SI (8.8% cap €68,904) + GeSY (2.65% cap €180,000)',
          employer: 'Cyprus SI/Redund/HRDA (10.5% cap €68,904) + Cohesion (2% uncapped) + GeSY (2.9% cap €180k)',
        },
      },
      retention: { accountingYears: 6, vatYears: 6, payrollYears: 6 },
      identifiers: {
        vatRegex: /^CY\d{8}[A-Z]$/,
        companyRegRegex: /^HE\d{1,6}$/i,
        personalTinRegex: /^\d{8}[A-Z]$/,
        vatExample: 'CY10259033P',
      },
      primaryExportDialect: {
        id: 'cy-tfa-xml',
        filenamePrefix: 'cy-tfa-vat-td7',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Cyprus TFA VAT / VIES / TD7 XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        '2026 Cyprus Tax Reform (eff. 1 Jan 2026): CIT 12.5% → 15%, DDD abolished,'
          + ' actual dividend SDC 17% → 5% (0% Non-Dom) + 2.65% GeSY, Stamp Duty repealed.',
        '0% CGT on shares; 8% flat tax on MiCA crypto disposals (Art. 20E); €22,000 PIT tax-free threshold.',
      ],
    }, deps)
  }

  protected override supportsNonDomZeroDividendTax(): boolean {
    return true
  }

  protected override computeEmployeeSocial(grossSalary: number): number {
    const si = this.round(Math.min(grossSalary, 68_904) * 0.088)
    const gesy = this.round(Math.min(grossSalary, 180_000) * 0.0265)
    return this.round(si + gesy)
  }

  protected override computeEmployerSocial(grossSalary: number): number {
    const cappedFunds = this.round(Math.min(grossSalary, 68_904) * (0.088 + 0.012 + 0.005))
    const socialCohesion = this.round(grossSalary * 0.02)
    const gesy = this.round(Math.min(grossSalary, 180_000) * 0.029)
    return this.round(cappedFunds + socialCohesion + gesy)
  }

  override calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution'] {
    const res = super.calculatePersonalAndDistribution(request, corporateTax)
    if (request.dividendDistribution && request.dividendDistribution.grossAmount > 0
      && request.dividendDistribution.recipientKind === 'resident_individual') {
      const g = request.dividendDistribution.grossAmount
      const gesy = this.round(Math.min(g, 180_000) * 0.0265)
      const sdc = request.dividendDistribution.nonDom ? 0 : this.round(g * 0.05)
      const total = this.round(gesy + sdc)
      return { ...res, dividendTaxWithheld: total, dividendNetCash: this.round(g - total) }
    }
    return res
  }
}

/**
 * Malta (MT) 2026 — 35% Full Imputation (6/7ths refund = 5% effective; or 15% FITWI), VAT 18%, Class 1
 * 10%/10% capped €55.93/wk.
 */
export class MtCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'MT',
      countryName: 'Malta',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'MTCA (Malta Tax and Customs Administration)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 18,
        reducedRates: [12, 7, 5, 0],
        registrationThreshold: 35_000,
        filingCadence: 'quarterly VAT return (15th/22nd of M+2)',
        euVatPrefix: 'MT',
      },
      cit: {
        standardRate: 35,
        distributionModel: 'full_imputation',
        imputationRefundFraction: 6 / 7,
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 12_000,
        brackets: [
          { from: 0, upTo: 4_000, ratePercent: 15, label: 'MT Single 15% (€12k–€16k)' },
          { from: 4_000, upTo: 48_000, ratePercent: 25, label: 'MT Single 25% (€16k–€60k)' },
          { from: 48_000, upTo: null, ratePercent: 35, label: 'MT Single 35% (>€60k)' },
        ],
        dividendTaxRate: 0,
        capitalGainsRate: 0,
        cryptoTaxRate: 0,
      },
      social: {
        employeeRatePercent: 10,
        employeeCap: 29_083.6,
        employerRatePercent: 10.3,
        employerCap: 29_083.6,
        selfEmployedRatePercent: 15,
        contributionLabels: {
          employee: 'MT Class 1 SSC (10%, capped €55.93/wk × 52 = €2,908.36/yr)',
          employer: 'MT Class 1 SSC (10%) + Maternity Fund (0.3%)',
        },
      },
      retention: { accountingYears: 10, vatYears: 6, payrollYears: 10 },
      identifiers: {
        vatRegex: /^MT[1-9]\d{7}$/,
        companyRegRegex: /^C\d{1,6}$/i,
        personalTinRegex: /^\d{7}[A-Z]$/i,
        vatExample: 'MT12345634',
      },
      primaryExportDialect: {
        id: 'mt-mtca-fs7-xml',
        filenamePrefix: 'mt-mtca-vat-fs7',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'MTCA VAT / FSS FS5-FS7 XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Statutory Malta company CIT is 35% of taxable profit; 6/7ths shareholder refund is claimed'
          + ' separately by shareholders after dividend distribution and never reduces company CIT.',
        '0% outbound WHT on dividends/interest/royalties;'
          + ' €512.52/yr statutory bonuses are PIT-taxable and SSC-exempt.',
      ],
    }, deps)
  }

  protected override isEmployeeSocialDeductibleForPit(): boolean {
    return false
  }
}
