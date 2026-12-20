import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler } from '../base-handler.js'
import type { CountryExportArtifact, CountryFinanceDeps } from '../types.js'

/**
 * Denmark (DK) 2026 — Selskabsskat 22%, Moms 25%, 2026 Personal Tax Reform (mellemskat/topskat/toptopskat),
 * ATP, SAF-T DK.
 */
export class DkCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'DK',
      countryName: 'Denmark',
      currency: 'DKK',
      legislationVersion: '2026.v1',
      taxAuthority: 'Skattestyrelsen',
      fxRateSource: 'Danmarks Nationalbank / ECB daily rate',
      vat: {
        standardRate: 25,
        reducedRates: [0],
        registrationThreshold: 50_000,
        filingCadence: 'monthly (>DKK 50M) / quarterly / half-yearly',
        euVatPrefix: 'DK',
      },
      cit: { standardRate: 22, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 54_100,
        brackets: [
          { from: 0, upTo: 587_100, ratePercent: 12.01, label: 'DK Bundskat (12.01%)' },
          { from: 587_100, upTo: 723_800, ratePercent: 19.51, label: 'DK Bund + Mellemskat (+7.5%)' },
          { from: 723_800, upTo: 2_538_600, ratePercent: 27.01, label: 'DK + Topskat (+7.5%)' },
          { from: 2_538_600, upTo: null, ratePercent: 32.01, label: 'DK + Toptopskat (+5.0%)' },
        ],
        municipalTaxRate: 25.049,
        dividendTaxRate: 27,
        capitalGainsRate: 27,
        cryptoTaxRate: 37,
      },
      social: {
        employeeRatePercent: 8,
        employeeFixedAnnual: 1_188,
        employerRatePercent: 0,
        employerFixedAnnual: 7_745,
        selfEmployedRatePercent: 8,
        contributionLabels: {
          employee: 'AM-bidrag (8%) + ATP (DKK 1,188/yr)',
          employer: 'ATP Employer (DKK 2,376/yr) + Samlet Betaling (DKK 5,369/yr, less AUB 1st-employee deduction)',
        },
      },
      retention: { accountingYears: 5, vatYears: 5, payrollYears: 5 },
      identifiers: {
        vatRegex: /^DK\d{8}$/,
        companyRegRegex: /^\d{8}$/,
        personalTinRegex: /^\d{6}-?\d{4}$/,
        vatExample: 'DK12345678',
      },
      primaryExportDialect: {
        id: 'dk-saft-xml',
        filenamePrefix: 'dk-saft-bogforing',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Bogføringsloven SAF-T DK / NemHandel OIOUBL XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        '2026 Danish Personal Tax Reform live 1 Jan 2026: Mellemskat 7.5% >DKK 641,200, Topskat 7.5% >DKK 777,900, Toptopskat 5% >DKK 2,592,700.',
        'AUB 1st-employee deduction (DKK 2,821/yr) reduces fixed employer levies from DKK 7,745 to DKK 4,924 for the 1st employee (and every 50th).',
        'Aktieindkomst dividends: 27% up to DKK 79,400, 42% above; Bogføringsloven digital bookkeeping live for >DKK 300k businesses.',
      ],
    }, deps)
  }

  override calculatePayroll(request: CountryTaxCalculationRequest): CountryTaxCalculationResult['payroll'] {
    const base = super.calculatePayroll(request)
    const count = base.employees.length
    if (count === 0) return base
    const exemptedCount = 1 + Math.floor(count / 50)
    const deduction = Math.min(base.totalEmployerSocialContributions, exemptedCount * 2_821)
    const totalEmployerSocialContributions = this.round(base.totalEmployerSocialContributions - deduction)
    return {
      ...base,
      totalEmployerSocialContributions,
      totalEmployerCost: this.round(base.totalGrossPayroll + totalEmployerSocialContributions),
    }
  }

  override calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution'] {
    const res = super.calculatePersonalAndDistribution(request, corporateTax)
    if (request.dividendDistribution && request.dividendDistribution.grossAmount > 79_400
      && request.dividendDistribution.recipientKind === 'resident_individual') {
      const gross = request.dividendDistribution.grossAmount
      const tax = this.round(79_400 * 0.27 + (gross - 79_400) * 0.42)
      return { ...res, dividendTaxWithheld: tax, dividendNetCash: this.round(gross - tax) }
    }
    return res
  }
}

/**
 * Sweden (SE) 2026 — Bolagsskatt 20.6%, Moms 25%/12%/6% (temp 6% food Apr 2026), Arbetsgivaravgifter 31.42%,
 * 2026 3:12 reform, SIE4 (.se) export.
 */
export class SeCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'SE',
      countryName: 'Sweden',
      currency: 'SEK',
      legislationVersion: '2026.v1',
      taxAuthority: 'Skatteverket',
      fxRateSource: 'Sveriges Riksbank / ECB daily reference rate',
      vat: {
        standardRate: 25,
        reducedRates: [12, 6, 0],
        registrationThreshold: 120_000,
        filingCadence: 'monthly/quarterly/annual Momsdeklaration',
        euVatPrefix: 'SE',
      },
      cit: { standardRate: 20.6, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 17_400,
        basicTaxCredit: 38_000,
        brackets: [
          { from: 0, upTo: 643_000, ratePercent: 0, label: 'SE Statlig 0% (≤SEK 643,000)' },
          { from: 643_000, upTo: null, ratePercent: 20, label: 'SE Statlig inkomstskatt (20%)' },
        ],
        municipalTaxRate: 32.38,
        dividendTaxRate: 20,
        capitalGainsRate: 30,
        cryptoTaxRate: 30,
      },
      social: {
        employeeRatePercent: 0,
        employerRatePercent: 31.42,
        selfEmployedRatePercent: 28.97,
        contributionLabels: {
          employee: 'Allmän pensionsavgift 7% (100% offset by tax credit)',
          employer: 'Arbetsgivaravgifter (31.42% standard; 20.81% youth 19–23 Apr 2026–Sep 2027)',
        },
      },
      retention: { accountingYears: 7, vatYears: 7, payrollYears: 7 },
      identifiers: {
        vatRegex: /^SE\d{10}01$/,
        companyRegRegex: /^\d{6}-?\d{4}$/,
        personalTinRegex: /^\d{6,8}[-+]?\d{4}$/,
        vatExample: 'SE556012345601',
      },
      primaryExportDialect: {
        id: 'se-sie4-export',
        filenamePrefix: 'se-sie4-verifikationer',
        extension: 'se',
        format: 'sie4',
        mimeType: 'text/plain; charset=utf-8',
        dialectName: 'SIE4 Standard Swedish Accounting Exchange File (.se)',
        dateFormat: 'YYYYMMDD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        '2026 unified 3:12 reform (1 Jan 2026): 20% dividend tax up to SEK 322,400 grundbelopp (4× IBB 2025) + salary space.',
        'ISK tax-free floor raised to SEK 300,000 in 2026; temporary 6% grocery VAT runs 1 Apr 2026 – 31 Dec 2027.',
      ],
    }, deps)
  }

  override generateCountryExports(
    request: CountryTaxCalculationRequest,
    _summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  ): CountryExportArtifact[] {
    const lines = [
      '#FLAGGA 0',
      '#FORMAT PC8',
      '#SIETYP 4',
      '#PROGRAM "Nessie Finance" "2026.1"',
      `#GEN ${this.formatDate(this.deps.now().toISOString())}`,
      `#FNAMN "${request.entityName}"`,
      `#RAR 0 ${request.taxYear}0101 ${request.taxYear}1231`,
      '#KPTYP BAS2026',
      '#KONTO 1510 "Kundfordringar"',
      '#KONTO 2611 "Utgående moms 25%"',
      '#KONTO 3011 "Försäljning tjänster 25%"',
    ]
    request.invoices.forEach((inv, idx) => {
      const dt = this.formatDate(inv.date)
      const vat = this.round((inv.netAmount * inv.vatRatePercent) / 100)
      const gross = this.round(inv.netAmount + vat)
      lines.push(
        `#VER A ${idx + 1} ${dt} "Faktura ${inv.number}"`,
        '{',
        `   #TRANS 1510 {} ${gross.toFixed(2)} ${dt} "${inv.customerName}"`,
        `   #TRANS 3011 {} ${(-inv.netAmount).toFixed(2)} ${dt} "Netto"`,
        `   #TRANS 2611 {} ${(-vat).toFixed(2)} ${dt} "Moms ${inv.vatRatePercent}%"`,
        '}',
      )
    })
    return [{
      id: this.spec.primaryExportDialect.id,
      filename: `se-sie4-${request.taxYear}.se`,
      format: 'sie4',
      mimeType: 'text/plain; charset=utf-8',
      dialect: this.spec.primaryExportDialect.dialectName,
      content: Buffer.from(lines.join('\r\n') + '\r\n', 'utf8'),
    }]
  }
}

/**
 * Finland (FI) 2026 — Yhteisövero 20% (18% 2027), ALV 25.5%/13.5%/10%, unified TyEL 7.30%, unlisted Oy 7.5%
 * dividend.
 */
export class FiCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'FI',
      countryName: 'Finland',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Verohallinto (OmaVero / Tulorekisteri)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 25.5,
        reducedRates: [13.5, 10, 0],
        registrationThreshold: 20_000,
        filingCadence: 'monthly/quarterly/annual OmaVero (12th of M+2)',
        euVatPrefix: 'FI',
      },
      cit: { standardRate: 20, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        basicTaxCredit: 3_119,
        brackets: [
          { from: 0, upTo: 21_200, ratePercent: 12.64, label: 'FI State 12.64%' },
          { from: 21_200, upTo: 31_500, ratePercent: 19, label: 'FI State 19.00%' },
          { from: 31_500, upTo: 52_100, ratePercent: 30.25, label: 'FI State 30.25%' },
          { from: 52_100, upTo: null, ratePercent: 37.5, label: 'FI State 37.50%' },
        ],
        municipalTaxRate: 7.57,
        dividendTaxRate: 7.5,
        capitalGainsRate: 30,
        cryptoTaxRate: 30,
        soleTraderFlatExpensePercent: 5,
      },
      social: {
        employeeRatePercent: 10.17,
        employerRatePercent: 19.85,
        selfEmployedRatePercent: 24.4,
        selfEmployedMinAnnual: 2_299.23,
        contributionLabels: {
          employee: 'TyEL unified 7.30% + UI 0.89% + Health/DA 1.98%',
          employer: 'TyEL 17.10% + Health 1.91% + UI/Accident ~0.84%',
        },
      },
      retention: { accountingYears: 10, vatYears: 6, payrollYears: 10 },
      identifiers: {
        vatRegex: /^FI\d{8}$/,
        companyRegRegex: /^\d{7}-\d$/,
        personalTinRegex: /^\d{6}[-+ABCDEFYXWVU]\d{3}[\dA-Z]$/,
        vatExample: 'FI20774740',
      },
      primaryExportDialect: {
        id: 'fi-finvoice-omavero',
        filenamePrefix: 'fi-omavero-alv',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Verohallinto OmaVero / Finvoice 3.0 XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'ALV reduced rate cut 14% → 13.5% effective 1 Jan 2026; standard rate is 25.5%; Åland is outside EU VAT territory.',
        'HE 151/2026 cuts Finnish CIT 20% → 18% from 1 Jan 2027; loss carryforward extended 10 → 25 years from 2026 losses.',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const d = vatNumber.slice(2).split('').map(Number)
    const w = [7, 9, 10, 5, 8, 4, 2]
    const rem = w.reduce((acc, weight, i) => acc + weight * d[i]!, 0) % 11
    const check = rem === 0 ? 0 : 11 - rem
    return check < 10 && check === d[7]
  }
}
