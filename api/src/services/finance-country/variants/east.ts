import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler } from '../base-handler.js'
import type { CountryFinanceDeps } from '../types.js'

/**
 * Romania (RO) 2026 — CIT 16% (Micro 1% ≤€100k), TVA 21%/11%, Dividend 16%, CAS 25%+CASS 10%+PIT 10%, CAM
 * 2.25%, D406 SAF-T + RO e-Factura.
 */
export class RoCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'RO',
      countryName: 'Romania',
      currency: 'RON',
      legislationVersion: '2026.v1',
      taxAuthority: 'ANAF',
      fxRateSource: 'BNR previous-day official FX rate (curs.bnr.ro)',
      vat: {
        standardRate: 21,
        reducedRates: [11, 0],
        registrationThreshold: 395_000,
        filingCadence: 'monthly/quarterly D300 + D394 + mandatory D406 SAF-T & RO e-Factura',
        euVatPrefix: 'RO',
      },
      cit: {
        standardRate: 16,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        brackets: [{ from: 0, upTo: null, ratePercent: 10, label: 'RO Impozit pe venit Flat 10%' }],
        dividendTaxRate: 16,
        capitalGainsRate: 16,
        cryptoTaxRate: 16,
      },
      social: {
        employeeRatePercent: 35,
        employerRatePercent: 2.25,
        selfEmployedRatePercent: 35,
        contributionLabels: {
          employee: 'CAS Pension (25%) + CASS Health (10%) = 35%',
          employer: 'CAM Work Insurance Contribution (2.25%)',
        },
      },
      retention: { accountingYears: 5, vatYears: 5, payrollYears: 5 },
      identifiers: {
        vatRegex: /^RO\d{2,10}$/,
        companyRegRegex: /^[JFC](\d{1,2}\/\d+\/\d{4}|\d{13})$/,
        personalTinRegex: /^[1-8]\d{12}$/,
        vatExample: 'RO18547290',
      },
      primaryExportDialect: {
        id: 'ro-d406-saft-xml',
        filenamePrefix: 'ro-anaf-d406-saft',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'ANAF D406 SAF-T (RO) & RO e-Factura CIUS-RO UBL 2.1 XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Law 141/2025 & 239/2025 (2026): TVA 21%/11% (RON 395k cap),'
          + ' Dividend WHT 16%, Crypto 16%, Micro capped at €100k @ 1%.',
        'Securities CGT: 3% (local intermediary, ≥12m), 6% (local intermediary, <12m), 16% (non-local/direct).',
        'RO e-Factura UBL 2.1 mandatory B2G/B2B/B2C within 5 working days; D406 SAF-T XML live for all taxpayers.',
      ],
    }, deps)
  }

  override calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution'] {
    const res = super.calculatePersonalAndDistribution(request, corporateTax)
    const gain = request.personalCapitalGain
    if (!gain) return res
    const isRealEstate = gain.assetClass === 'real_estate'
    const taxBase = isRealEstate ? (gain.grossProceeds ?? gain.amount) : gain.amount
    if (taxBase <= 0) return res
    const isCrypto = gain.assetClass === 'crypto'
    const holding = gain.holdingPeriodMonths ?? gain.holdingMonths
    const viaLocal = gain.localIntermediary === true
    const rate = isRealEstate
      ? (holding <= 36 ? 3 : 1)
      : isCrypto
        ? 16
        : viaLocal
          ? (holding >= 12 ? 3 : 6)
          : 16
    const tax = this.round((taxBase * rate) / 100)
    const oldCode = isCrypto ? 'crypto_cgt' : 'capital_gains_tax'
    const newCode = isRealEstate ? 'ro_real_estate_transfer_tax' : oldCode
    const reBaseNote = gain.grossProceeds !== undefined
      ? 'gross transfer proceeds'
      : 'grossProceeds omitted, defaulted to amount'
    const label = isRealEstate
      ? `RO Real Estate notary transfer tax (${rate}%, held ${holding <= 36 ? '≤36m' : '>36m'}, ${reBaseNote})`
      : isCrypto
        ? 'RO Crypto-asset tax (16%)'
        : viaLocal
          ? `RO Securities CGT (${rate}%, local intermediary, ${holding >= 12 ? '≥12m' : '<12m'})`
          : 'RO Securities CGT (16%, non-local/direct or unspecified intermediary)'
    const nextItem = {
      code: newCode,
      label,
      base: taxBase,
      ratePercent: rate,
      amount: tax,
      ...(isRealEstate ? { statutoryRef: 'Romanian Fiscal Code Art. 111' } : {}),
    }
    const hasExisting = res.breakdown.some(item => item.code === oldCode)
    const breakdown = hasExisting
      ? res.breakdown.map(item => (item.code === oldCode ? { ...item, ...nextItem } : item))
      : [...res.breakdown, nextItem]
    return { ...res, capitalGainTax: tax, breakdown }
  }
}

/** Bulgaria (BG) 2026 — EUR adopted 1 Jan 2026 (1.95583 BGN), CIT 10%, VAT 20%/9%, PIT 10%, Dividend 5%, SAF-T BG. */
export class BgCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'BG',
      countryName: 'Bulgaria',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'NRA (National Revenue Agency)',
      fxRateSource: 'ECB daily reference rate (1 EUR = 1.95583 BGN fixed legacy changeover)',
      vat: {
        standardRate: 20,
        reducedRates: [9, 0],
        registrationThreshold: 51_130,
        filingCadence: 'monthly VAT + DEKLAR/PRODAGBI/POKUPKI (14th) + SAF-T BG phased',
        euVatPrefix: 'BG',
      },
      cit: { standardRate: 10, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        brackets: [{ from: 0, upTo: null, ratePercent: 10, label: 'BG Flat PIT 10%' }],
        dividendTaxRate: 5,
        capitalGainsRate: 10,
        cryptoTaxRate: 9,
        soleTraderFlatExpensePercent: 25,
      },
      social: {
        employeeRatePercent: 13.78,
        employeeCap: 26_281.48,
        employerRatePercent: 18.92,
        employerCap: 26_281.48,
        selfEmployedRatePercent: 27.8,
        contributionLabels: {
          employee: 'NRA/NSSI/NHIF Employee (13.78%, 2026 split cap €2,111.64 / €2,300/mo)',
          employer: 'NRA/NSSI/NHIF Employer (18.92%–19.62%)',
        },
      },
      retention: { accountingYears: 10, vatYears: 5, payrollYears: 50 },
      identifiers: {
        vatRegex: /^BG\d{9,10}$/,
        companyRegRegex: /^\d{9}(\d{4})?$/,
        personalTinRegex: /^\d{10}$/,
        vatExample: 'BG123456789',
      },
      primaryExportDialect: {
        id: 'bg-saft-nra-xml',
        filenamePrefix: 'bg-nra-saft',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'NRA SAF-T Bulgaria XML & DEKLAR/PRODAGBI/POKUPKI Ledger',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Bulgaria adopted EUR on 1 Jan 2026 at irrevocable fixed rate 1 EUR = 1.95583 BGN.',
        'Flat 10% CIT + 5% dividend WHT (14.5% combined); SAF-T BG launched 1 Jan 2026 in 5 waves.',
      ],
    }, deps)
  }
}

/**
 * Croatia (HR) 2026 — CIT 10% (≤€1M) / 18%, PDV 25%/13%/5%, Fiskalizacija 2.0 live 1 Jan 2026, PIT Zagreb
 * 23%/33%, OIB ISO 7064.
 */
export class HrCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'HR',
      countryName: 'Croatia',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Porezna uprava / FINA',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 25,
        reducedRates: [13, 5, 0],
        registrationThreshold: 60_000,
        filingCadence: 'monthly/quarterly PDV (last day of M+1 from 2026) + Fiskalizacija 2.0',
        euVatPrefix: 'HR',
      },
      cit: {
        standardRate: 18,
        smeRate: 10,
        smeRevenueThreshold: 1_000_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 7_200,
        brackets: [
          { from: 0, upTo: 60_000, ratePercent: 23, label: 'HR Zagreb Lower PIT (23%)' },
          { from: 60_000, upTo: null, ratePercent: 33, label: 'HR Zagreb Higher PIT (33%)' },
        ],
        dividendTaxRate: 12,
        capitalGainsRate: 12,
        cryptoTaxRate: 12,
        cryptoExemptAfterMonths: 24,
      },
      social: {
        employeeRatePercent: 20,
        employeeCap: 143_496,
        employerRatePercent: 16.5,
        selfEmployedRatePercent: 36.5,
        contributionLabels: {
          employee: 'HZMO Pension Pillar I (15%) + Pillar II (5%) = 20%',
          employer: 'HZZO Employer Health Contribution (16.5%)',
        },
      },
      retention: { accountingYears: 11, vatYears: 10, payrollYears: 99 },
      identifiers: {
        vatRegex: /^HR\d{11}$/,
        companyRegRegex: /^\d{9}$/,
        personalTinRegex: /^\d{11}$/,
        vatExample: 'HR12345678903',
      },
      primaryExportDialect: {
        id: 'hr-fiskalizacija2-ubl',
        filenamePrefix: 'hr-fiskalizacija2-joppd',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Fiskalizacija 2.0 HR-CIUS UBL 2.1 & JOPPD XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Fiskalizacija 2.0 mandatory B2B e-invoicing live 1 Jan 2026 for VAT businesses'
          + ' (NN 89/2025); PDV deadline moved to month-end.',
        'CIT 10% ≤€1M revenue / 18% above; 12% dividends/CGT/crypto (>2 yr holding tax-free).',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const digits = vatNumber.slice(2).split('').map(Number)
    let rem = 10
    for (let i = 0; i < 10; i++) {
      rem = (rem + digits[i]!) % 10
      if (rem === 0) rem = 10
      rem = (rem * 2) % 11
    }
    const check = (11 - rem) % 10
    return check === digits[10]
  }
}

/**
 * Slovenia (SI) 2026 — DDPO 22%, DDV 22%/9.5%/5% + mandatory KIR/KPR ledgers, Dohodnina 16%–50%, SS
 * 23.10%/17.10% (incl. 1% LTC) + OZP.
 */
export class SiCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'SI',
      countryName: 'Slovenia',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'FURS (eDavki)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 22,
        reducedRates: [9.5, 5],
        registrationThreshold: 60_000,
        filingCadence: 'monthly/quarterly DDV-O + mandatory KIR/KPR ledgers',
        euVatPrefix: 'SI',
      },
      cit: { standardRate: 22, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 5_551.93,
        brackets: [
          { from: 0, upTo: 9_721.43, ratePercent: 16, label: 'SI Dohodnina 16%' },
          { from: 9_721.43, upTo: 28_592.44, ratePercent: 26, label: 'SI Dohodnina 26%' },
          { from: 28_592.44, upTo: 57_184.88, ratePercent: 33, label: 'SI Dohodnina 33%' },
          { from: 57_184.88, upTo: 82_346.23, ratePercent: 39, label: 'SI Dohodnina 39%' },
          { from: 82_346.23, upTo: null, ratePercent: 50, label: 'SI Dohodnina 50%' },
        ],
        dividendTaxRate: 25,
        capitalGainsRate: 25,
        cryptoTaxRate: 0,
      },
      social: {
        employeeRatePercent: 23.1,
        employeeFixedAnnual: 467.94,
        employerRatePercent: 17.1,
        selfEmployedRatePercent: 40.2,
        selfEmployedMinAnnual: 7_812.48,
        contributionLabels: {
          employee: 'SI Social (22.1%) + Long-Term Care (1%) + OZP (€39.36/mo from Mar 2026)',
          employer: 'SI Social (16.1%) + Long-Term Care (1%) = 17.1%',
        },
      },
      retention: { accountingYears: 10, vatYears: 10, payrollYears: 99 },
      identifiers: {
        vatRegex: /^SI\d{8}$/,
        companyRegRegex: /^\d{10}$/,
        personalTinRegex: /^\d{8}$/,
        vatExample: 'SI50223054',
      },
      primaryExportDialect: {
        id: 'si-furs-kir-kpr-xml',
        filenamePrefix: 'si-furs-kir-kpr',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'FURS KIR/KPR VAT Ledgers & e-SLOG 2.0 XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'DDPO temporarily 22% (2024–2028), payment due 30 April;'
          + ' ZDDPO-2U repealed 4:1 thin cap (ATAD 30% EBITDA / €3M rule applies).',
        'Mandatory monthly KIR & KPR electronic VAT ledgers live since July 2025; B2B e-invoicing 1 Jan 2028.',
        '2026 payroll adds 1% Long-Term Care (EE 23.1% + OZP / ER 17.1%) and mandatory Zimski regres'
          + ' (€740.94); Normiranci ZPZR governs after Dec 2026 referendum.',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const d = vatNumber.slice(2).split('').map(Number)
    const sum = d.slice(0, 7).reduce((acc, digit, i) => acc + digit * (8 - i), 0)
    const check = 11 - (sum % 11)
    if (check === 10) return d[7] === 0
    if (check === 11) return false
    return check === d[7]
  }
}
