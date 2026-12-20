import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler } from '../base-handler.js'
import type { CountryFinanceDeps } from '../types.js'

/**
 * Spain (ES) 2026 — Micro IS 19%/21% (general 25%), IVA 21%/10%/4%, IRPF General + Savings 19%–30%, SS
 * 6.50%/32.15%, SII/Facturae XML.
 */
export class EsCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'ES',
      countryName: 'Spain',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'AEAT (Agencia Tributaria)',
      fxRateSource: 'ECB daily reference rate at devengo',
      vat: {
        standardRate: 21,
        reducedRates: [10, 4],
        registrationThreshold: 0,
        filingCadence: 'quarterly Modelo 303 (20 Apr/Jul/Oct, 30 Jan) or monthly SII (>€6.01M)',
        euVatPrefix: 'ES',
      },
      cit: {
        standardRate: 25,
        smeRate: 19,
        smeProfitThreshold: 50_000,
        smeRevenueThreshold: 1_000_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 5_550,
        brackets: [
          { from: 0, upTo: 12_450, ratePercent: 18, label: 'ES IRPF Madrid Band 1 (18%)' },
          { from: 12_450, upTo: 20_200, ratePercent: 22.7, label: 'ES IRPF Band 2 (~22.7%)' },
          { from: 20_200, upTo: 35_200, ratePercent: 28.3, label: 'ES IRPF Band 3 (~28.3%)' },
          { from: 35_200, upTo: 60_000, ratePercent: 35.9, label: 'ES IRPF Band 4 (~35.9%)' },
          { from: 60_000, upTo: 300_000, ratePercent: 43, label: 'ES IRPF Band 5 (~43%)' },
          { from: 300_000, upTo: null, ratePercent: 45, label: 'ES IRPF Top Madrid (45%)' },
        ],
        dividendTaxRate: 21,
        capitalGainsRate: 21,
        cryptoTaxRate: 21,
        soleTraderFlatExpensePercent: 10,
      },
      social: {
        employeeRatePercent: 6.5,
        employeeCap: 61_214.4,
        employerRatePercent: 32.15,
        employerCap: 61_214.4,
        selfEmployedRatePercent: 31.5,
        contributionLabels: {
          employee: 'Seguridad Social Employee (6.50% incl. 0.15% MEI)',
          employer: 'Seguridad Social Employer (30.65% + 1.50% AT/EP = 32.15%)',
        },
      },
      retention: { accountingYears: 6, vatYears: 4, payrollYears: 4 },
      identifiers: {
        vatRegex: /^ES([A-Z]\d{7}[A-Z0-9]|\d{8}[A-Z]|[XYZ]\d{7}[A-Z])$/,
        companyRegRegex: /^[A-HJNP-SUVW]\d{7}[0-9A-J]$/,
        personalTinRegex: /^(\d{8}[A-Z]|[XYZ]\d{7}[A-Z])$/,
        vatExample: 'ESB12345674',
      },
      primaryExportDialect: {
        id: 'es-aeat-sii-xml',
        filenamePrefix: 'es-aeat-sii-303',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'AEAT SII / Facturae 3.2.2 / Veri*Factu XML',
        dateFormat: 'DD-MM-YYYY',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        '2026 Micro IS (<€1M INCN): 19% first €50k + 21% excess; ERD (€1M–€10M): 23%; General: 25%.',
        'Base del Ahorro (dividends/CGT/crypto): 19% (≤€6k) / 21% (€6k–€50k) / 23% (€50k–€200k) / 27% (€200k–€300k) / 30% (>€300k).',
      ],
    }, deps)
  }

  override calculateCorporateTax(
    request: CountryTaxCalculationRequest,
    employerPayrollCost: number,
  ): CountryTaxCalculationResult['corporateTax'] {
    const res = super.calculateCorporateTax(request, employerPayrollCost)
    const rev = request.annualTurnoverOverride ?? request.invoices.reduce((s, i) => s + i.netAmount, 0)
    if (request.entityKind === 'company' && request.isSme && rev < 1_000_000 && res.taxableProfit > 0) {
      const low = Math.min(res.taxableProfit, 50_000)
      const high = Math.max(0, res.taxableProfit - 50_000)
      const cit = this.round(low * 0.19 + high * 0.21)
      return {
        ...res,
        nationalCit: cit,
        totalCorporateTax: cit,
        effectiveRatePercent: this.round((cit / res.taxableProfit) * 100, 2),
        netProfitAfterTax: this.round(res.accountingProfitBeforeTax - cit),
        breakdown: [
          { code: 'es_is_micro_19', label: 'ES Micro IS 19% (≤€50k)', base: low, ratePercent: 19, amount: this.round(low * 0.19) },
          ...(high > 0 ? [{ code: 'es_is_micro_21', label: 'ES Micro IS 21% (>€50k)', base: high, ratePercent: 21, amount: this.round(high * 0.21) }] : []),
        ],
      }
    }
    return res
  }

  override calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution'] {
    const res = super.calculatePersonalAndDistribution(request, corporateTax)
    if (request.dividendDistribution && request.dividendDistribution.grossAmount > 0
      && request.dividendDistribution.recipientKind === 'resident_individual') {
      const g = request.dividendDistribution.grossAmount
      const tax = this.round(
        Math.min(g, 6_000) * 0.19
        + Math.max(0, Math.min(g, 50_000) - 6_000) * 0.21
        + Math.max(0, Math.min(g, 200_000) - 50_000) * 0.23
        + Math.max(0, Math.min(g, 300_000) - 200_000) * 0.27
        + Math.max(0, g - 300_000) * 0.3,
      )
      return { ...res, dividendTaxWithheld: tax, dividendNetCash: this.round(g - tax) }
    }
    return res
  }
}

/**
 * Portugal (PT) 2026 — IRC 19% / SME 15% + Derrama 1.5%, IVA 23%, IRS 9 bands (DL 212/2026), TSU 11%/23.75%,
 * SAF-T PT XML.
 */
export class PtCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'PT',
      countryName: 'Portugal',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Autoridade Tributária e Aduaneira (AT)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 23,
        reducedRates: [13, 6],
        registrationThreshold: 15_000,
        filingCadence: 'monthly (≥€650k) / quarterly DP IVA + SAF-T billing by 5th',
        euVatPrefix: 'PT',
      },
      cit: {
        standardRate: 19,
        smeRate: 15,
        smeProfitThreshold: 50_000,
        localTradeTaxLabel: 'Derrama Municipal (up to 1.5%)',
        localTradeTaxRate: 1.5,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026 (DL 212/2026 retroactive cut)',
        personalAllowance: 0,
        basicTaxCredit: 250,
        brackets: [
          { from: 0, upTo: 8_342, ratePercent: 12.2, label: 'PT IRS B1 (12.2%)' },
          { from: 8_342, upTo: 12_587, ratePercent: 15.2, label: 'PT IRS B2 (15.2%)' },
          { from: 12_587, upTo: 17_838, ratePercent: 20.7, label: 'PT IRS B3 (20.7%)' },
          { from: 17_838, upTo: 23_089, ratePercent: 23.6, label: 'PT IRS B4 (23.6%)' },
          { from: 23_089, upTo: 29_397, ratePercent: 30.6, label: 'PT IRS B5 (30.6%)' },
          { from: 29_397, upTo: 43_090, ratePercent: 34.6, label: 'PT IRS B6 (34.6%)' },
          { from: 43_090, upTo: 46_566, ratePercent: 43.1, label: 'PT IRS B7 (43.1%)' },
          { from: 46_566, upTo: 86_634, ratePercent: 44.6, label: 'PT IRS B8 (44.6%)' },
          { from: 86_634, upTo: null, ratePercent: 48, label: 'PT IRS B9 (48.0%)' },
        ],
        dividendTaxRate: 28,
        capitalGainsRate: 28,
        cryptoTaxRate: 28,
        cryptoExemptAfterMonths: 12,
        soleTraderFlatExpensePercent: 25,
      },
      social: {
        employeeRatePercent: 11,
        employerRatePercent: 23.75,
        selfEmployedRatePercent: 21.4,
        selfEmployedBaseFactor: 0.7,
        contributionLabels: {
          employee: 'TSU Employee (11.0%)',
          employer: 'TSU Employer (23.75%)',
        },
      },
      retention: { accountingYears: 10, vatYears: 10, payrollYears: 10 },
      identifiers: {
        vatRegex: /^PT\d{9}$/,
        companyRegRegex: /^\d{9}$/,
        personalTinRegex: /^\d{9}$/,
        vatExample: 'PT501964843',
      },
      primaryExportDialect: {
        id: 'pt-saft-xml',
        filenamePrefix: 'pt-saft-v1-04',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'AT SAF-T (PT) XML v1.04_01 + ATCUD/QR',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        '2026 Mainland IRC cut to 19% (15% SME on first €50k) + up to 1.5% Derrama; Madeira 13.3% / Azores 13.3%.',
        'DL 212/2026 cut IRS B1–B6 retroactively for 2026; crypto held ≥365 days tax-free for individuals.',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const d = vatNumber.slice(2).split('').map(Number)
    const sum = d.slice(0, 8).reduce((acc, digit, i) => acc + digit * (9 - i), 0)
    const rem = sum % 11
    const check = rem < 2 ? 0 : 11 - rem
    return check === d[8]
  }
}

/**
 * Italy (IT) 2026 — IRES 24% + IRAP 3.9%, IVA 22%, IRPEF 23%/33%/43% (L. 199/2025), INPS/TFR, Crypto 33%,
 * FatturaPA SdI XML.
 */
export class ItCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'IT',
      countryName: 'Italy',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Agenzia delle Entrate / INPS',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 22,
        reducedRates: [10, 5, 4],
        registrationThreshold: 85_000,
        filingCadence: 'monthly/quarterly LIPE + universal SdI FatturaPA',
        euVatPrefix: 'IT',
      },
      cit: {
        standardRate: 24,
        localTradeTaxLabel: 'IRAP Regional Production Tax (3.9% Lombardy)',
        localTradeTaxRate: 3.9,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026 (L. 199/2025)',
        personalAllowance: 0,
        brackets: [
          { from: 0, upTo: 28_000, ratePercent: 23, label: 'IT IRPEF 23% (≤€28k)' },
          { from: 28_000, upTo: 50_000, ratePercent: 33, label: 'IT IRPEF 33% (€28k–€50k)' },
          { from: 50_000, upTo: null, ratePercent: 43, label: 'IT IRPEF 43% (>€50k)' },
        ],
        municipalTaxRate: 2.03,
        dividendTaxRate: 26,
        capitalGainsRate: 26,
        cryptoTaxRate: 33,
      },
      social: {
        employeeRatePercent: 9.19,
        employerRatePercent: 30,
        selfEmployedRatePercent: 26.07,
        selfEmployedMinAnnual: 4_903.25,
        contributionLabels: {
          employee: 'INPS Employee FPLD (9.19%)',
          employer: 'INPS Employer (~30%) + TFR accrual (6.91%)',
        },
      },
      retention: { accountingYears: 10, vatYears: 10, payrollYears: 10 },
      identifiers: {
        vatRegex: /^IT\d{11}$/,
        companyRegRegex: /^\d{11}$/,
        personalTinRegex: /^[A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z]$/i,
        vatExample: 'IT01234567897',
      },
      primaryExportDialect: {
        id: 'it-fatturapa-sdi',
        filenamePrefix: 'it-fatturapa-sdi',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Agenzia delle Entrate FatturaPA v1.2.3 / SdI & LIPE XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'L. 199/2025 cut 2nd IRPEF bracket 35% → 33%, raised Crypto CGT 26% → 33% from 1 Jan 2026, and doubled Tobin Tax.',
        'Universal FatturaPA v1.2.3 XML (eff. 1 Apr 2025; v1.2.4 from 11 Jan 2027) via SdI mandatory for all B2G/B2B/B2C invoices; Neo-Residenti flat tax €300,000/yr from 2026.',
      ],
    }, deps)
  }
}
