import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler } from '../base-handler.js'
import { renderLuFaiaExport } from '../custom-exports.js'
import { verifyBeMod97, verifyNlBtwMod97 } from '../tax-id-validators.js'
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
          employer: 'RSZ / ONSS Employer (25% white-collar base; cap €86,700/qtr = €346,800/yr)',
        },
      },
      retention: { accountingYears: 7, vatYears: 7, payrollYears: 7 },
      identifiers: {
        vatRegex: /^BE[01]\d{9}$/,
        companyRegRegex: /^[01]\d{3}\.?\d{3}\.?\d{3}$/,
        personalTinRegex: /^\d{11}$/,
        vatExample: 'BE0417497106',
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
        '2026 Arizona coalition reforms: 10% CGT on financial assets & crypto (€10k exemption),'
          + ' VVPRbis 18% from 1 Jul 2026, retention reverted to 7 yrs.',
        'AY 2027 SME director minimum remuneration €51,000 (Law 15 Jul 2026);'
          + ' 25% white-collar employer base (employerCap €86,700/qtr = €346,800/yr).',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    return verifyBeMod97(vatNumber)
  }

  protected override checkCompanyRegChecksum(value: string): boolean {
    return verifyBeMod97(value)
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
        dividendTaxRate: 15,
        capitalGainsRate: 0,
        cryptoTaxRate: 0,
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
        vatExample: 'NL850123458B01',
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
        'Dividendbelasting statutory withholding is 15% (credited against Box 2: 24.5% ≤€68,843 / 31% excess).',
        'Box 3 €59,357 is a net-wealth allowance, not a realized capital gains exemption.',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    return verifyNlBtwMod97(vatNumber)
  }

  override calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution'] {
    const res = super.calculatePersonalAndDistribution(request, corporateTax)
    let breakdown = [...res.breakdown]
    let capitalGainTax = res.capitalGainTax
    if (request.personalCapitalGain && request.personalCapitalGain.amount > 0) {
      capitalGainTax = 0
      breakdown = breakdown.filter(item => item.code !== 'capital_gains_tax' && item.code !== 'crypto_cgt')
      breakdown.push({
        code: 'nl_box3_wealth_return_required',
        label: 'NL Box 3 taxes deemed/actual return on 1 Jan net wealth (savings/investments/debts),'
          + ' not realised transaction CGT — requires 1 Jan asset/debt composition',
        base: request.personalCapitalGain.amount,
        ratePercent: null,
        amount: 0,
        statutoryRef: 'Wet IB 2001 Box 3 (2026)',
      })
    }
    if (request.dividendDistribution && request.dividendDistribution.grossAmount > 0
      && request.dividendDistribution.recipientKind === 'resident_individual') {
      const gross = request.dividendDistribution.grossAmount
      const box2Gross = this.round(
        Math.min(gross, 68_843) * 0.245 + Math.max(0, gross - 68_843) * 0.31,
      )
      const box2BalanceDue = Math.max(0, this.round(box2Gross - res.dividendTaxWithheld))
      breakdown.push({
        code: 'nl_box2_reference',
        label: `NL Box 2 reference liability €${box2Gross.toFixed(2)}`
          + ` (balance after 15% WHT credit: €${box2BalanceDue.toFixed(2)})`,
        base: gross,
        ratePercent: null,
        amount: 0,
      })
    }
    return { ...res, capitalGainTax, breakdown }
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
        '2026 combined Lux City CIT: 16% IRC + 7% solidarity = 17.12% + 6.75% ICC = 23.87%'
          + ' (Bill 8800 cuts IRC 1pp in 2027).',
        'Minimum Net Wealth Tax (NWT / €535–€4,815 by balance sheet) is separate from IRC+ICC income tax.',
        '2026 CCSS pension rose to 8.50% EE / 8.50% ER;'
          + ' >6-month crypto/share gains tax-free in 2026 (extends to 12m in 2027).',
      ],
    }, deps)
  }

  private computeNwtSummary(request: CountryTaxCalculationRequest): {
    ordinaryNwt: number
    rawMinimumNwt: number
    minimumReduction: number
    reducedMinimumNwt: number
    ordinaryReserveCredit: number
    netOrdinaryNwt: number
    netNwt: number
    appliedBasis: 'ordinary' | 'minimum'
  } {
    const bs = request.balanceSheetTotal
    const rawMinimumNwt = bs === undefined ? 0 : bs <= 350_000 ? 535 : bs <= 2_000_000 ? 1_605 : 4_815
    const unw = request.unitaryNetWorth
    const ordinaryNwt = unw === undefined
      ? 0
      : this.round(Math.min(unw, 500_000_000) * 0.005 + Math.max(0, unw - 500_000_000) * 0.0005)
    const priorCitCredit = request.priorYearCitForNwtCredit ?? 0
    // §8(2) VStG & ACD Circular I.Fort. n° 56 (12 May 2026, Example 7):
    // Minimum NWT is reduced directly by prior-year CIT (incl. solidarity surcharge) down to €0.
    const minimumReduction = this.round(Math.min(priorCitCredit, rawMinimumNwt))
    const reducedMinimumNwt = Math.max(0, this.round(rawMinimumNwt - minimumReduction))
    // §8a VStG & ACD Circular I.Fort. n° 56 (12 May 2026, pp. 16-17, Example 12):
    // Ordinary NWT relief requires electing a 5-year special reserve (5x reduction),
    // capped at prior-year CIT and never reducing NWT below the reduced minimum NWT floor (which can be €0).
    const maxOrdinaryReserveCredit = request.nwtFiveYearReserveElected === true
      ? Math.max(0, this.round(ordinaryNwt - reducedMinimumNwt))
      : 0
    const ordinaryReserveCredit = this.round(Math.min(priorCitCredit, maxOrdinaryReserveCredit))
    const netOrdinaryNwt = Math.max(0, this.round(ordinaryNwt - ordinaryReserveCredit))
    if (request.unitaryNetWorth !== undefined && netOrdinaryNwt >= reducedMinimumNwt) {
      return {
        ordinaryNwt,
        rawMinimumNwt,
        minimumReduction,
        reducedMinimumNwt,
        ordinaryReserveCredit,
        netOrdinaryNwt,
        netNwt: netOrdinaryNwt,
        appliedBasis: 'ordinary',
      }
    }
    return {
      ordinaryNwt,
      rawMinimumNwt,
      minimumReduction,
      reducedMinimumNwt,
      ordinaryReserveCredit: 0,
      netOrdinaryNwt: ordinaryNwt,
      netNwt: reducedMinimumNwt,
      appliedBasis: 'minimum',
    }
  }

  override calculateCorporateTax(
    request: CountryTaxCalculationRequest,
    employerPayrollCost: number,
  ): CountryTaxCalculationResult['corporateTax'] {
    const res = super.calculateCorporateTax(request, employerPayrollCost)
    if (
      request.entityKind !== 'company'
      || (request.balanceSheetTotal === undefined && request.unitaryNetWorth === undefined)
    ) {
      return res
    }
    const nwt = this.computeNwtSummary(request)
    const nwtLines: CountryTaxCalculationResult['corporateTax']['breakdown'] = []
    if (nwt.appliedBasis === 'ordinary' && request.unitaryNetWorth !== undefined) {
      const unw = request.unitaryNetWorth
      nwtLines.push({
        code: 'lu_ordinary_nwt',
        label: `LU Ordinary Net Wealth Tax (0.5% ≤€500M / 0.05% >€500M, unitary value €${unw.toFixed(2)})`,
        base: unw,
        ratePercent: unw <= 500_000_000 ? 0.5 : null,
        amount: nwt.ordinaryNwt,
        statutoryRef: '§8(1) VStG (Luxembourg Ordinary NWT)',
      })
      if (nwt.ordinaryReserveCredit > 0) {
        const requiredReserve = this.round(nwt.ordinaryReserveCredit * 5)
        nwtLines.push({
          code: 'lu_nwt_reserve_credit',
          label: `LU §8a VStG NWT Reserve Credit (5-yr reserve €${requiredReserve.toFixed(2)}, `
            + `reduced min floor €${nwt.reducedMinimumNwt.toFixed(2)})`,
          base: request.priorYearCitForNwtCredit ?? nwt.ordinaryReserveCredit,
          ratePercent: null,
          amount: -nwt.ordinaryReserveCredit,
          statutoryRef: '§8a VStG (Luxembourg 5-Year NWT Reduction Reserve)',
        })
      }
    } else if (request.balanceSheetTotal !== undefined) {
      const bs = request.balanceSheetTotal
      const detail = request.unitaryNetWorth !== undefined
        ? `, reduced min €${nwt.reducedMinimumNwt.toFixed(2)} vs ordinary €${nwt.ordinaryNwt.toFixed(2)}`
        : ''
      nwtLines.push({
        code: 'lu_minimum_nwt',
        label: `LU Minimum Net Wealth Tax (€${nwt.rawMinimumNwt}, balance sheet €${bs.toFixed(2)}${detail})`,
        base: bs,
        ratePercent: null,
        amount: nwt.rawMinimumNwt,
        statutoryRef: '§8(2) VStG (Luxembourg Minimum NWT)',
      })
      if (nwt.minimumReduction > 0) {
        nwtLines.push({
          code: 'lu_minimum_nwt_cit_credit',
          label: `LU Minimum NWT Prior-Year CIT Reduction (ACD Circular I.Fort. n° 56)`,
          base: request.priorYearCitForNwtCredit ?? nwt.minimumReduction,
          ratePercent: null,
          amount: -nwt.minimumReduction,
          statutoryRef: '§8(2) al. 2 VStG & ACD Circular I.Fort. n° 56 (12 May 2026)',
        })
      }
    }
    const surchargesAndLocalTradeTax = this.round(res.surchargesAndLocalTradeTax + nwt.netNwt)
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
      breakdown: [...res.breakdown, ...nwtLines],
    }
  }

  protected override collectCalculationNotes(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
    payroll: CountryTaxCalculationResult['payroll'],
  ): string[] {
    const notes = super.collectCalculationNotes(request, corporateTax, payroll)
    if (request.entityKind === 'company') {
      if (request.balanceSheetTotal !== undefined || request.unitaryNetWorth !== undefined) {
        const nwt = this.computeNwtSummary(request)
        notes.push(
          `LU NWT €${nwt.netNwt.toFixed(2)} (basis: ${nwt.appliedBasis}, ordinary €${nwt.ordinaryNwt.toFixed(2)},`
          + ` minimum €${nwt.rawMinimumNwt.toFixed(2)}, §8(2) min CIT reduction €${nwt.minimumReduction.toFixed(2)},`
          + ` §8a reserve credit €${nwt.ordinaryReserveCredit.toFixed(2)})`
          + ' added to surchargesAndLocalTradeTax.',
        )
      } else {
        notes.push(
          'Luxembourg NWT (ordinary 0.5%/0.05% vs minimum €535–€4,815) requires'
          + ' unitaryNetWorth and/or balanceSheetTotal and is assessed separately from IRC+ICC.',
        )
      }
    }
    return notes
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
    return [
      renderLuFaiaExport(request, summary, this.spec, v => this.formatDecimal(v), (v, d) => this.round(v, d)),
    ]
  }
}
