import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler, escapeXml } from '../base-handler.js'
import type { CountryExportArtifact, CountryFinanceDeps } from '../types.js'

/** Germany (DE) 2026 — KSt 15% + SolZ 5.5% + GewSt Hebesatz, §32a EStG, DATEV EXTF v700 CSV dialect. */
export class DeCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'DE',
      countryName: 'Germany',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'BMF / Finanzamt / BZSt',
      fxRateSource: 'BMF monthly average / ECB daily rate',
      vat: {
        standardRate: 19,
        reducedRates: [7, 0],
        registrationThreshold: 25_000,
        filingCadence: 'monthly (>€9,000 VAT) / quarterly UStVA via ELSTER',
        euVatPrefix: 'DE',
      },
      cit: {
        standardRate: 15,
        surtaxPercentOfCit: 5.5,
        localTradeTaxLabel: 'Gewerbesteuer (3.5% × Hebesatz, Berlin 410% = 14.35%)',
        localTradeTaxRate: 14.35,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 12_348,
        brackets: [
          { from: 0, upTo: 5_451, ratePercent: 19, label: 'DE §32a Zone 2 (14%–24%)' },
          { from: 5_451, upTo: 57_530, ratePercent: 33, label: 'DE §32a Zone 3 (24%–42%)' },
          { from: 57_530, upTo: 265_478, ratePercent: 42, label: 'DE §32a Zone 4 (42%)' },
          { from: 265_478, upTo: null, ratePercent: 45, label: 'DE §32a Reichensteuer (45%)' },
        ],
        dividendTaxRate: 26.375,
        dividendAllowance: 1_000,
        capitalGainsRate: 26.375,
        capitalGainsAllowance: 1_000,
        cryptoTaxRate: 42,
        cryptoExemptAfterMonths: 12,
      },
      social: {
        employeeRatePercent: 20.95,
        employeeCap: 101_400,
        employerRatePercent: 20.65,
        employerCap: 101_400,
        selfEmployedRatePercent: 18.6,
        contributionLabels: {
          employee: 'DE SV Employee (RV 9.3% + AV 1.3% + GKV 8.75% + PV 1.8%/2.4%)',
          employer: 'DE SV Employer (RV 9.3% + AV 1.3% + GKV 8.75% + PV 1.8% + Umlagen)',
        },
      },
      retention: { accountingYears: 10, vatYears: 8, payrollYears: 6 },
      identifiers: {
        vatRegex: /^DE\d{9}$/,
        companyRegRegex: /^(HRA|HRB|GsR)\s?\d{1,8}[A-Z]?$/i,
        personalTinRegex: /^\d{11}$/,
        vatExample: 'DE123456789',
      },
      primaryExportDialect: {
        id: 'de-datev-extf',
        filenamePrefix: 'EXTF_Buchungsstapel',
        extension: 'csv',
        format: 'csv',
        mimeType: 'text/csv; charset=utf-8',
        dialectName: 'DATEV EXTF v700 Buchungsstapel (semicolon, comma-decimal)',
        delimiter: ';',
        decimalSeparator: ',',
        dateFormat: 'DD.MM.YYYY',
        encoding: 'utf-8-bom',
      },
      statutoryNotes: [
        'Combined Berlin GmbH rate: 15.825% KSt+SolZ + 14.35% GewSt (410% Hebesatz) = 30.175% (Munich 490% = 32.975%).',
        'BEG IV reduced invoice/voucher retention to 8 years (books remain 10 years); mandatory B2B e-invoice receipt live since 2025.',
      ],
    }, deps)
  }

  override generateCountryExports(
    request: CountryTaxCalculationRequest,
    _summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  ): CountryExportArtifact[] {
    const extfHeader = `"EXTF";700;21;"Buchungsstapel";13;${request.taxYear}1231000000000;;"RE";"Nessie";"";10001;10001;${request.taxYear}0101;4;${request.taxYear}0101;${request.taxYear}1231;"Nessie Export";"";1;0;0;"EUR"`
    const colHeader = 'Umsatz (ohne Soll/Haben-Kz);Soll/Haben-Kennzeichen;WKZ Umsatz;Konto;Gegenkonto (ohne BU-Schlüssel);BU-Schlüssel;Belegdatum;Belegfeld 1;Buchungstext'
    const lines = request.invoices.map(inv => {
      const gross = this.formatDecimal(inv.netAmount * (1 + inv.vatRatePercent / 100))
      const ddmm = inv.date.slice(8, 10) + inv.date.slice(5, 7)
      const bu = inv.vatRatePercent === 19 ? '3' : inv.vatRatePercent === 7 ? '2' : ''
      return `${gross};"S";"${inv.currency ?? 'EUR'}";10000;8400;${bu};${ddmm};"${inv.number}";"${inv.customerName}"`
    })
    return [{
      id: this.spec.primaryExportDialect.id,
      filename: `EXTF_Buchungsstapel_${request.taxYear}.csv`,
      format: 'csv',
      mimeType: 'text/csv; charset=utf-8',
      dialect: this.spec.primaryExportDialect.dialectName,
      content: Buffer.from('\ufeff' + [extfHeader, colHeader, ...lines].join('\r\n') + '\r\n', 'utf8'),
    }]
  }
}

/** Austria (AT) 2026 — KöSt 23%, USt 20%/13%/10%/4.9%, ÖGK + DB + DZ + Kommunalsteuer 3%, SAF-T AT XML. */
export class AtCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'AT',
      countryName: 'Austria',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'BMF / FinanzOnline',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 20,
        reducedRates: [13, 10, 4.9],
        registrationThreshold: 55_000,
        filingCadence: 'monthly (>€100k) / quarterly UVA (15th of M+2)',
        euVatPrefix: 'ATU',
      },
      cit: {
        standardRate: 23,
        minimumTax: 500,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 13_539,
        brackets: [
          { from: 0, upTo: 8_453, ratePercent: 20, label: 'AT ESt 20%' },
          { from: 8_453, upTo: 22_919, ratePercent: 30, label: 'AT ESt 30%' },
          { from: 22_919, upTo: 56_826, ratePercent: 40, label: 'AT ESt 40%' },
          { from: 56_826, upTo: 91_320, ratePercent: 48, label: 'AT ESt 48%' },
          { from: 91_320, upTo: 986_461, ratePercent: 50, label: 'AT ESt 50%' },
          { from: 986_461, upTo: null, ratePercent: 55, label: 'AT ESt 55%' },
        ],
        dividendTaxRate: 27.5,
        capitalGainsRate: 27.5,
        cryptoTaxRate: 27.5,
        soleTraderFlatExpensePercent: 15,
      },
      social: {
        employeeRatePercent: 18.07,
        employeeCap: 97_020,
        employerRatePercent: 29.47,
        employerCap: 97_020,
        selfEmployedRatePercent: 26.83,
        contributionLabels: {
          employee: 'ÖGK Dienstnehmer (18.07%)',
          employer: 'ÖGK Dienstgeber (20.98%) + BV 1.53% + DB 3.7% + DZ 0.36% + Kommunalsteuer 3%',
        },
      },
      retention: { accountingYears: 7, vatYears: 7, payrollYears: 7 },
      identifiers: {
        vatRegex: /^ATU\d{8}$/,
        companyRegRegex: /^(FN\s?)?\d{1,6}[a-z]$/i,
        personalTinRegex: /^\d{10}$/,
        vatExample: 'ATU12345678',
      },
      primaryExportDialect: {
        id: 'at-saft-xml',
        filenamePrefix: 'at-saft-bmf',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'BMF SAF-T Austria XML / BMD Semicolon CSV',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: ',',
      },
      statutoryNotes: [
        'Permanent 4.9% basic foodstuffs VAT rate enacted effective 1 Jul 2026; Kleinunternehmer threshold €55,000 gross.',
        '13th/14th month Sonderzahlungen benefit from 6% preferential tax; employer pays 3% Kommunalsteuer + 3.7% DB.',
      ],
    }, deps)
  }
}

/** Czechia (CZ) 2026 — DPPO 21%, DPH 21%/12%, ČSSZ+VZP 11.6%/33.8%, Kontrolní hlášení EPO2 XML. */
export class CzCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'CZ',
      countryName: 'Czechia',
      currency: 'CZK',
      legislationVersion: '2026.v1',
      taxAuthority: 'Finanční správa ČR',
      fxRateSource: 'ČNB daily FX rate',
      vat: {
        standardRate: 21,
        reducedRates: [12, 0],
        registrationThreshold: 2_000_000,
        filingCadence: 'monthly DPH + Kontrolní hlášení (25th of M+1)',
        euVatPrefix: 'CZ',
      },
      cit: { standardRate: 21, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        basicTaxCredit: 30_840,
        brackets: [
          { from: 0, upTo: 1_762_812, ratePercent: 15, label: 'CZ DPFO 15% (≤36× avg wage)' },
          { from: 1_762_812, upTo: null, ratePercent: 23, label: 'CZ DPFO 23% (>36× avg wage)' },
        ],
        dividendTaxRate: 15,
        capitalGainsRate: 15,
        cryptoTaxRate: 15,
        cryptoExemptAfterMonths: 36,
        soleTraderFlatExpensePercent: 60,
      },
      social: {
        employeeRatePercent: 11.6,
        employeeCap: 2_350_416,
        employerRatePercent: 33.8,
        employerCap: 2_350_416,
        selfEmployedRatePercent: 29.2,
        selfEmployedBaseFactor: 0.55,
        selfEmployedMinAnnual: 60_060,
        contributionLabels: {
          employee: 'ČSSZ (7.1% incl. 0.6% sickness) + VZP (4.5%) = 11.6%',
          employer: 'ČSSZ (24.8%) + VZP (9.0%) = 33.8%',
        },
      },
      retention: { accountingYears: 5, vatYears: 10, payrollYears: 45 },
      identifiers: {
        vatRegex: /^CZ\d{8,10}$/,
        companyRegRegex: /^\d{8}$/,
        personalTinRegex: /^\d{9,10}$/,
        vatExample: 'CZ12345678',
      },
      primaryExportDialect: {
        id: 'cz-epo2-kh-xml',
        filenamePrefix: 'cz-dphkh1-epo2',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Finanční správa EPO2 DPHKH1 Kontrolní hlášení XML',
        dateFormat: 'DD.MM.YYYY',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Act 90/2026 Sb. reverted OSVČ min social base to 35% avg wage (Band 1 paušální daň CZK 9,162/mo).',
        'Act 316/2025 Sb. abolished mandatory statutory audit for micro & small entities from 1 Jan 2026.',
      ],
    }, deps)
  }

  protected override isEmployeeSocialDeductibleForPit(): boolean {
    return false
  }

  override generateCountryExports(
    request: CountryTaxCalculationRequest,
    summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  ): CountryExportArtifact[] {
    const a4 = request.invoices.filter(i => i.netAmount * (1 + i.vatRatePercent / 100) > 10_000)
    const a5Net = request.invoices
      .filter(i => i.netAmount * (1 + i.vatRatePercent / 100) <= 10_000)
      .reduce((s, i) => this.round(s + i.netAmount), 0)
    const a4Xml = a4.map((inv, idx) =>
      `    <VetaA4 c_radku="${idx + 1}" dic_odb="${escapeXml(inv.customerVatNumber ?? '')}" c_evid_dd="${escapeXml(inv.number)}" dppd="${this.formatDate(inv.date)}" zakl_dane1="${this.formatDecimal(inv.netAmount)}" dan1="${this.formatDecimal((inv.netAmount * inv.vatRatePercent) / 100)}" />`,
    ).join('\n')
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Pisemnost nazevSW="NessieFinance" verzeSW="2026.1">',
      '  <DPHKH1 verzePis="01.02">',
      `    <VetaD rok="${request.taxYear}" khdph_forma="B" />`,
      a4Xml,
      `    <VetaA5 zakl_dane1="${this.formatDecimal(a5Net)}" dan1="${this.formatDecimal(a5Net * 0.21)}" />`,
      `    <VetaC obrat23="${this.formatDecimal(summary.vat.totalTaxableSalesNet)}" pln23="${this.formatDecimal(summary.vat.outputVat)}" />`,
      '  </DPHKH1>',
      '</Pisemnost>',
      '',
    ].join('\n')
    return [{
      id: this.spec.primaryExportDialect.id,
      filename: `cz-dphkh1-${request.taxYear}.xml`,
      format: 'xml',
      mimeType: 'application/xml',
      dialect: this.spec.primaryExportDialect.dialectName,
      content: Buffer.from(xml, 'utf8'),
    }]
  }
}
