import { BaseCountryFinanceHandler } from '../base-handler.js'
import type { CountryFinanceDeps } from '../types.js'

/**
 * Estonia (EE) 2026 — Distributed-profit CIT (0% retained / 22/78 distributed), VAT 24%, uniform €8,400 PIT
 * exemption, Sotsiaalmaks 33%.
 */
export class EeCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'EE',
      countryName: 'Estonia',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'EMTA (Maksu- ja Tolliamet)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 24,
        reducedRates: [13, 9, 0],
        registrationThreshold: 40_000,
        filingCadence: 'monthly KMD + KMD INF (20th of M+1)',
        euVatPrefix: 'EE',
      },
      cit: {
        standardRate: 22,
        distributionModel: 'distributed_profit',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 8_400,
        brackets: [{ from: 0, upTo: null, ratePercent: 22, label: 'EE Tulumaks Flat 22%' }],
        dividendTaxRate: 0,
        capitalGainsRate: 22,
        cryptoTaxRate: 22,
      },
      social: {
        employeeRatePercent: 3.6,
        employerRatePercent: 33.8,
        selfEmployedRatePercent: 33,
        selfEmployedMinAnnual: 3_508.56,
        contributionLabels: {
          employee: 'EE Unemployment (1.6%) + Pillar II Funded Pension (2%)',
          employer: 'Sotsiaalmaks (33%) + Employer Unemployment (0.8%)',
        },
      },
      retention: { accountingYears: 7, vatYears: 7, payrollYears: 10 },
      identifiers: {
        vatRegex: /^EE\d{9}$/,
        companyRegRegex: /^[1789]\d{7}$/,
        personalTinRegex: /^[1-6]\d{10}$/,
        vatExample: 'EE100000007',
      },
      primaryExportDialect: {
        id: 'ee-emta-kmd-inf',
        filenamePrefix: 'ee-emta-kmd-inf',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'EMTA KMD INF & data-based TSD XBRL GL XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Distributed-profit CIT: 0% retained, 22% of gross allocation (22/78 of net); net + CIT === gross.',
        '2% corporate security tax & 24% PIT hike were repealed;'
          + ' 24% VAT & uniform €700/mo (€8,400/yr) PIT exemption active in 2026.',
        'Data-based TSD XBRL GL XML reporting effective 1 Oct 2026;'
          + ' medium entity size band €25M balance sheet / €50M net turnover.',
      ],
    }, deps)
  }

  protected override checkVatChecksum(vatNumber: string): boolean {
    const d = vatNumber.slice(2).split('').map(Number)
    const w = [3, 7, 1, 3, 7, 1, 3, 7]
    const sum = w.reduce((acc, weight, i) => acc + weight * d[i]!, 0)
    const check = (10 - (sum % 10)) % 10
    return check === d[8]
  }
}

/**
 * Latvia (LV) 2026 — Distributed-profit UIN (0% retained / 20/80 distributed + 2026 15%+6% option), IIN
 * 25.5%/33% + €550/mo allowance, VSAOI 10.5%/23.59%.
 */
export class LvCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'LV',
      countryName: 'Latvia',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'VID (Valsts ieņēmumu dienests / EDS)',
      fxRateSource: 'ECB reference rate at start of transaction day',
      vat: {
        standardRate: 21,
        reducedRates: [12, 5, 0],
        registrationThreshold: 50_000,
        filingCadence: 'monthly/quarterly PVN + PVN 1-I/II/III (20th, pay 23rd)',
        euVatPrefix: 'LV',
      },
      cit: {
        standardRate: 20,
        distributionModel: 'distributed_profit',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 6_600,
        brackets: [
          { from: 0, upTo: 105_300, ratePercent: 25.5, label: 'LV IIN 25.5% (≤€105,300)' },
          { from: 105_300, upTo: null, ratePercent: 33, label: 'LV IIN 33% (>€105,300)' },
        ],
        solidaritySurchargeLabel: 'LV +3% additional rate (>€200,000 total income)',
        solidarityThreshold: 200_000,
        solidarityRatePercent: 3,
        dividendTaxRate: 0,
        capitalGainsRate: 25.5,
        cryptoTaxRate: 25.5,
      },
      social: {
        employeeRatePercent: 10.5,
        employeeCap: 105_300,
        employerRatePercent: 23.59,
        employerCap: 105_300,
        employerFixedAnnual: 4.32,
        selfEmployedRatePercent: 31.07,
        contributionLabels: {
          employee: 'VSAOI Employee (10.50%, cap €105,300)',
          employer: 'VSAOI Employer (23.59% + €0.36/mo risk duty)',
        },
      },
      retention: { accountingYears: 10, vatYears: 5, payrollYears: 10 },
      identifiers: {
        vatRegex: /^LV\d{11}$/,
        companyRegRegex: /^\d{11}$/,
        personalTinRegex: /^(?:[0-3]\d[01]\d{3}|32\d{4})-?\d{5}$/,
        vatExample: 'LV40003000001',
      },
      primaryExportDialect: {
        id: 'lv-vid-eds-xml',
        filenamePrefix: 'lv-vid-pvn-eds',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'VID EDS PVN & UIN XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Distributed-profit UIN: 0% retained, 20% of gross allocation (20/80 of net); net + CIT === gross.',
        '2026 uniform non-taxable minimum raised to €550/mo (€6,600/yr); CGT/crypto 25.5%.',
      ],
    }, deps)
  }
}

/**
 * Lithuania (LT) 2026 — CIT 17% / SME 7%, PVM 21%/12%/5%, unified 2026 GPM 20%/25%/32% (36/60 VDU), Sodra
 * 19.50%/1.77%, i.SAF XML.
 */
export class LtCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'LT',
      countryName: 'Lithuania',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'VMI (Valstybinė mokesčių inspekcija / i.MAS)',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 21,
        reducedRates: [12, 5, 0],
        registrationThreshold: 45_000,
        filingCadence: 'monthly FR0600 (25th) + i.SAF XML (20th)',
        euVatPrefix: 'LT',
      },
      cit: {
        standardRate: 17,
        smeRate: 7,
        smeRevenueThreshold: 300_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        brackets: [
          { from: 0, upTo: 83_237.4, ratePercent: 20, label: 'LT GPM 20% (≤36 VDU)' },
          { from: 83_237.4, upTo: 138_729, ratePercent: 25, label: 'LT GPM 25% (36–60 VDU)' },
          { from: 138_729, upTo: null, ratePercent: 32, label: 'LT GPM 32% (>60 VDU)' },
        ],
        dividendTaxRate: 15,
        capitalGainsRate: 20,
        capitalGainsAllowance: 2_500,
        cryptoTaxRate: 20,
        soleTraderFlatExpensePercent: 30,
      },
      social: {
        employeeRatePercent: 19.5,
        employeeCap: 138_729,
        employerRatePercent: 1.77,
        employerCap: 138_729,
        selfEmployedRatePercent: 19.5,
        selfEmployedBaseFactor: 0.9,
        contributionLabels: {
          employee: 'Sodra Employee (12.52% VSD + 6.98% PSD = 19.50%)',
          employer: 'Sodra Employer (1.77% open-ended Gr. I; 60 VDU cap)',
        },
      },
      retention: { accountingYears: 10, vatYears: 10, payrollYears: 50 },
      identifiers: {
        vatRegex: /^LT(\d{9}|\d{12})$/,
        companyRegRegex: /^\d{9}$/,
        personalTinRegex: /^[1-69]\d{10}$/,
        vatExample: 'LT100001919017',
      },
      primaryExportDialect: {
        id: 'lt-isaf-xml',
        filenamePrefix: 'lt-isaf-1-2',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'VMI i.MAS iSAF 1.2 & i.SAF-T LT v2.01 XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'June 2025 reform eff. 1 Jan 2026: CIT 17% (SME 7% ≤€300k), reduced VAT 9% → 12% (+5% books),'
          + ' unified GPM 20%/25%/32% at 36/60 VDU.',
        'Employee Sodra is 19.50% (not deductible for GPM);'
          + ' 60 VDU cap (€138,729) applies to both EE & ER VSD; dividends remain 15% flat GPM.',
      ],
    }, deps)
  }

  protected override isEmployeeSocialDeductibleForPit(): boolean {
    return false
  }
}
