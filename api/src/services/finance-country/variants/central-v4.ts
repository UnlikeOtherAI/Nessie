import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxLineItem,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler } from '../base-handler.js'
import { verifyPlNip, verifyPlPesel, verifyPlRegon } from '../tax-id-validators.js'
import type { CountryFinanceDeps } from '../types.js'

/** Slovakia (SK) 2026 — Cliff CIT 10%/21%/24% + min tax, DPH 23%, 4-tier PIT 19/25/30/35%, 5% EE/11% ER health. */
export class SkCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'SK',
      countryName: 'Slovakia',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Finančná správa SR',
      fxRateSource: 'ECB / NBS previous-day reference rate',
      vat: {
        standardRate: 23,
        reducedRates: [19, 5],
        registrationThreshold: 50_000,
        filingCadence: 'monthly/quarterly DPH + KV DPH XML (25th of M+1)',
        euVatPrefix: 'SK',
      },
      cit: {
        standardRate: 21,
        smeRate: 10,
        smeRevenueThreshold: 100_000,
        minimumTax: 340,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 5_966.73,
        brackets: [
          { from: 0, upTo: 43_983.32, ratePercent: 19, label: 'SK PIT 19%' },
          { from: 43_983.32, upTo: 60_349.21, ratePercent: 25, label: 'SK PIT 25%' },
          { from: 60_349.21, upTo: 75_010.32, ratePercent: 30, label: 'SK PIT 30%' },
          { from: 75_010.32, upTo: null, ratePercent: 35, label: 'SK PIT 35%' },
        ],
        dividendTaxRate: 7,
        capitalGainsRate: 19,
        cryptoTaxRate: 35,
        soleTraderFlatExpensePercent: 60,
      },
      social: {
        employeeRatePercent: 14.4,
        employeeCap: 201_168,
        employerRatePercent: 36.2,
        employerCap: 201_168,
        selfEmployedRatePercent: 49.15,
        selfEmployedMinAnnual: 5_100.36,
        contributionLabels: {
          employee: 'SK Social (9.4%) + Health (5.0% in 2026) = 14.4%',
          employer: 'SK Social (25.2%) + Health (11.0%) = 36.2%',
        },
      },
      retention: { accountingYears: 10, vatYears: 10, payrollYears: 20 },
      identifiers: {
        vatRegex: /^SK\d{10}$/,
        companyRegRegex: /^\d{8}$/,
        personalTinRegex: /^\d{10}$/,
        vatExample: 'SK2020123456',
      },
      primaryExportDialect: {
        id: 'sk-kv-dph-xml',
        filenamePrefix: 'sk-kv-dph',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Finančná správa SR KV DPH XML (A.1–D.2)',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        '2026 cliff CIT: 10% (rev ≤€100k), 21% (€100k–€5M), 24% (>€5M);'
          + ' 5-tier minimum tax €340–€11,520.',
        'Financial Transaction Tax 0.4% (cap €40) applies to corporates through 2027'
          + ' (repealed 1 Jan 2028; SZČO exempt from 2026).',
      ],
    }, deps)
  }

  override calculateCorporateTax(
    request: CountryTaxCalculationRequest,
    employerPayrollCost: number,
  ): CountryTaxCalculationResult['corporateTax'] {
    const res = super.calculateCorporateTax(request, employerPayrollCost)
    if (request.entityKind !== 'company') return res
    const { invoices } = this.getNormalizedTransactions(request)
    const rev = request.annualTurnoverOverride ?? invoices.reduce((s, i) => this.round(s + i.netAmount), 0)
    const citRate = rev <= 100_000 ? 10 : rev <= 5_000_000 ? 21 : 24
    const rawCit = res.taxableProfit > 0 ? this.round((res.taxableProfit * citRate) / 100) : 0
    const minTax = rev <= 50_000
      ? 340
      : rev <= 250_000
        ? 960
        : rev <= 500_000
          ? 1_920
          : request.taxYear >= 2026 && rev > 5_000_000
            ? 11_520
            : 3_840
    const tierCountLabel = request.taxYear >= 2026 ? '5-tier' : '4-tier'
    const breakdown: CountryTaxLineItem[] = [{
      code: 'sk_cit_tier',
      label: `SK Corporate Income Tax (${citRate}%, revenue tier)`,
      base: res.taxableProfit,
      ratePercent: citRate,
      amount: rawCit,
    }]
    let nationalCit = rawCit
    if (rawCit < minTax) {
      const topUp = this.round(minTax - rawCit)
      nationalCit = minTax
      breakdown.push({
        code: 'sk_cit_minimum_topup',
        label: `SK ${tierCountLabel} minimum corporate tax top-up (${request.taxYear}, €${minTax})`,
        base: minTax,
        ratePercent: null,
        amount: topUp,
      })
    }
    const effectiveRatePercent = res.taxableProfit > 0
      ? this.round((nationalCit / res.taxableProfit) * 100, 2)
      : 0
    return {
      ...res,
      nationalCit,
      surchargesAndLocalTradeTax: 0,
      totalCorporateTax: nationalCit,
      effectiveRatePercent,
      netProfitAfterTax: this.round(res.accountingProfitBeforeTax - nationalCit),
      breakdown,
    }
  }
}

/** Poland (PL) 2026 — CIT 9%/19%, VAT 23% (PLN 240k cap), KSeF 2.0 FA(3) live 2026, JPK_V7M XML, NIP mod-11. */
export class PlCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'PL',
      countryName: 'Poland',
      currency: 'PLN',
      legislationVersion: '2026.v1',
      taxAuthority: 'KAS / Ministerstwo Finansów',
      fxRateSource: 'NBP Table A previous business day rate',
      vat: {
        standardRate: 23,
        reducedRates: [8, 5, 0],
        registrationThreshold: 240_000,
        filingCadence: 'monthly JPK_V7M (3) XML due 25th',
        euVatPrefix: 'PL',
      },
      cit: {
        standardRate: 19,
        smeRate: 9,
        smeRevenueThreshold: 8_431_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 30_000,
        brackets: [
          { from: 0, upTo: 90_000, ratePercent: 12, label: 'PL Skala 12% (PLN 30k–120k)' },
          { from: 90_000, upTo: null, ratePercent: 32, label: 'PL Skala 32% (>PLN 120k)' },
        ],
        solidaritySurchargeLabel: 'Danina solidarnościowa (4% > PLN 1M)',
        solidarityThreshold: 1_000_000,
        solidarityRatePercent: 4,
        dividendTaxRate: 19,
        capitalGainsRate: 19,
        cryptoTaxRate: 19,
      },
      social: {
        employeeRatePercent: 21.48,
        employeeCap: 282_600,
        employerRatePercent: 20.48,
        employerCap: 282_600,
        selfEmployedRatePercent: 23.9,
        selfEmployedMinAnnual: 28_311.6,
        contributionLabels: {
          employee: 'ZUS Employee (13.71% social + 9% health on net-of-social)',
          employer: 'ZUS Employer (20.48% incl. FP/FGŚP/wypadkowe)',
        },
      },
      retention: { accountingYears: 5, vatYears: 5, payrollYears: 10 },
      identifiers: {
        vatRegex: /^PL\d{10}$/,
        companyRegRegex: /^\d{10}$/,
        personalTinRegex: /^\d{11}$/,
        vatExample: 'PL5261040828',
      },
      primaryExportDialect: {
        id: 'pl-jpk-v7m-xml',
        filenamePrefix: 'pl-jpk-v7m',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'KAS JPK_V7M (3) & KSeF 2.0 FA(3) XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Mandatory KSeF 2.0 FA(3) e-invoicing went live 1 Feb 2026 (>PLN 200M) / 1 Apr 2026 (all businesses).',
        'Monthly JPK_V7M(3) XML schema namespace: http://crd.gov.pl/wzor/2025/12/19/14090/.',
        'VAT exemption threshold increased from PLN 200,000 to PLN 240,000 effective 1 Jan 2026.',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    return verifyPlNip(vatNumber)
  }

  protected override checkCompanyRegChecksum(value: string): boolean | null {
    return /^\d{9}$|^\d{14}$/.test(value) ? verifyPlRegon(value) : null
  }

  protected override checkPersonalTinChecksum(value: string): boolean {
    return verifyPlPesel(value)
  }
}

/**
 * Hungary (HU) 2026 — TAO 9% + HIPA 2%, ÁFA 27% (HUF 20M threshold), SZJA 15%, TBJ 18.5% / SZOCHO 13%, Online
 * Számla 3.0.
 */
export class HuCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'HU',
      countryName: 'Hungary',
      currency: 'HUF',
      legislationVersion: '2026.v1',
      taxAuthority: 'NAV (Nemzeti Adó- és Vámhivatal)',
      fxRateSource: 'MNB / ECB official daily FX rate',
      vat: {
        standardRate: 27,
        reducedRates: [18, 5],
        registrationThreshold: 20_000_000,
        filingCadence: 'monthly/quarterly 2665 / eÁFA (20th of M+1)',
        euVatPrefix: 'HU',
      },
      cit: {
        standardRate: 9,
        localTradeTaxLabel: 'HIPA Local Business Tax (adjusted revenue - COGS, max 2%)',
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        brackets: [{ from: 0, upTo: null, ratePercent: 15, label: 'HU SZJA Flat 15%' }],
        dividendTaxRate: 15,
        capitalGainsRate: 15,
        cryptoTaxRate: 15,
        soleTraderFlatExpensePercent: 45,
      },
      social: {
        employeeRatePercent: 18.5,
        employerRatePercent: 13,
        selfEmployedRatePercent: 31.5,
        contributionLabels: {
          employee: 'TBJ Social Security (18.5%)',
          employer: 'SZOCHO Social Contribution Tax (13%)',
        },
      },
      retention: { accountingYears: 8, vatYears: 5, payrollYears: 8 },
      identifiers: {
        vatRegex: /^HU\d{8}$/,
        companyRegRegex: /^\d{2}-\d{2}-\d{6}$/,
        personalTinRegex: /^8\d{9}$/,
        vatExample: 'HU12345676',
      },
      primaryExportDialect: {
        id: 'hu-nav-online-szamla',
        filenamePrefix: 'hu-nav-audit',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'NAV Online Számla 3.0 & NAV Audit XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'TAO 9% flat in 2026 (+ up to 2% HIPA); Act LXXIX/2026 enacts 15% tier for ≥€500M revenue from 2027.',
        'Online Számla 3.0 real-time XML reporting mandatory; ÁFA alanyi exemption raised to HUF 20M in 2026.',
      ],
    }, deps)
  }

  protected override isEmployeeSocialDeductibleForPit(): boolean {
    return false
  }

  override calculateCorporateTax(
    request: CountryTaxCalculationRequest,
    employerPayrollCost: number,
  ): CountryTaxCalculationResult['corporateTax'] {
    const res = super.calculateCorporateTax(request, employerPayrollCost)
    if (request.entityKind !== 'company') return res
    const { invoices, receipts } = this.getNormalizedTransactions(request)
    const revenue = request.annualTurnoverOverride ?? invoices.reduce((s, i) => this.round(s + i.netAmount), 0)
    const hipaDeductibleCategories = new Set(['cost_of_sales', 'professional_services', 'rd_qualifying'])
    const qualifyingDeductions = receipts
      .filter(r => hipaDeductibleCategories.has(r.category))
      .reduce((s, r) => this.round(s + r.netAmount), 0)
    const hipaBase = Math.max(0, this.round(revenue - qualifyingDeductions))
    const hipaRate = Math.min(2, Math.max(0, request.localMultiplier ?? 2))
    const hipaTax = this.round((hipaBase * hipaRate) / 100)
    const surchargesAndLocalTradeTax = this.round(res.surchargesAndLocalTradeTax + hipaTax)
    const totalCorporateTax = this.round(res.nationalCit + surchargesAndLocalTradeTax)
    const effectiveRatePercent = res.taxableProfit > 0
      ? this.round((totalCorporateTax / res.taxableProfit) * 100, 2)
      : 0
    return {
      ...res,
      surchargesAndLocalTradeTax,
      totalCorporateTax,
      effectiveRatePercent,
      netProfitAfterTax: this.round(res.accountingProfitBeforeTax - totalCorporateTax),
      breakdown: [
        ...res.breakdown,
        {
          code: 'hu_hipa',
          label: `HU HIPA Local Business Tax (${hipaRate}% of revenue − COGS/subcontractors/R&D)`,
          base: hipaBase,
          ratePercent: hipaRate,
          amount: hipaTax,
          statutoryRef: 'Act C of 1990 (Htv.) §39(1)',
        },
      ],
    }
  }
}
