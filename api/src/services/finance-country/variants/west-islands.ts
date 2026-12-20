import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxLineItem,
} from '@nessie/schemas/finance-country-tax'
import { BaseCountryFinanceHandler, computeProgressiveBrackets } from '../base-handler.js'
import type { CountryExportArtifact, CountryFinanceDeps } from '../types.js'

/**
 * United Kingdom (GB) 2026/27 — HMRC CT marginal relief, MTD 9-box VAT, rUK & Scottish PIT, Class 1 NICs +
 * £10.5k EA.
 */
export class GbCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'GB',
      countryName: 'United Kingdom',
      currency: 'GBP',
      legislationVersion: '2026-27.v1',
      taxAuthority: 'HMRC',
      fxRateSource: 'HMRC period / UK market selling rate',
      vat: {
        standardRate: 20,
        reducedRates: [5, 0],
        registrationThreshold: 90_000,
        filingCadence: 'quarterly (1 month + 7 days)',
        euVatPrefix: 'GB',
      },
      cit: {
        standardRate: 25,
        smeRate: 19,
        smeProfitThreshold: 50_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026/27 (6 Apr 2026 – 5 Apr 2027)',
        personalAllowance: 12_570,
        brackets: [
          { from: 0, upTo: 37_700, ratePercent: 20, label: 'rUK Basic rate (20%)' },
          { from: 37_700, upTo: 112_570, ratePercent: 40, label: 'rUK Higher rate (40%)' },
          { from: 112_570, upTo: null, ratePercent: 45, label: 'rUK Additional rate (45%)' },
        ],
        dividendTaxRate: 10.75,
        dividendAllowance: 500,
        capitalGainsRate: 24,
        capitalGainsAllowance: 3_000,
        cryptoTaxRate: 24,
      },
      social: {
        employeeRatePercent: 8,
        employeeThreshold: 12_570,
        employeeCap: 50_270,
        employerRatePercent: 15,
        employerThreshold: 5_000,
        employerAllowance: 10_500,
        selfEmployedRatePercent: 6,
        contributionLabels: {
          employee: 'UK Class 1 Employee NICs (8% / 2%)',
          employer: 'UK Class 1 Employer NICs (15% > £5,000, less Employment Allowance)',
        },
      },
      retention: { accountingYears: 6, vatYears: 6, payrollYears: 6 },
      identifiers: {
        vatRegex: /^(GB\d{9}(\d{3})?|GB(GD|HA)\d{3}|XI\d{9}(\d{3})?)$/,
        companyRegRegex: /^([0-9]{8}|(SC|NI|OC|SO|NC|LP|SL|NL)[0-9]{6})$/i,
        personalTinRegex: /^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/i,
        vatExample: 'GB123456789',
      },
      primaryExportDialect: {
        id: 'gb-mtd-vat-working',
        filenamePrefix: 'gb-mtd-9box-vat',
        extension: 'json',
        format: 'json',
        mimeType: 'application/json',
        dialectName: 'HMRC MTD 9-Box VAT Digital Link JSON',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'UK CT marginal relief 3/200 applies between £50,000 and £250,000 (26.5% effective marginal rate).',
        '2026/27 UK dividend rates rose +2pp from 6 Apr 2026: 10.75% basic / 35.75% higher / 39.35% additional (£500 allowance).',
        'Employer Class 1 NIC is 15% above £5,000 Secondary Threshold; £10,500 Employment Allowance applies when >1 employee/director.',
      ],
    }, deps)
  }

  protected override isEmployeeSocialDeductibleForPit(): boolean {
    return false
  }

  protected override computeEmployeeSocial(grossSalary: number): number {
    if (grossSalary <= 12_570) return 0
    const mainSlice = Math.min(grossSalary, 50_270) - 12_570
    const upperSlice = Math.max(0, grossSalary - 50_270)
    return this.round(mainSlice * 0.08 + upperSlice * 0.02)
  }

  protected override computePersonalIncomeTax(
    grossIncome: number,
    _deductibleEmployeeSocial: number,
    options: { isEmployed: boolean; churchTaxOptIn?: boolean; regionCode?: string },
  ): { total: number; breakdown: CountryTaxLineItem[] } {
    const paReduction = grossIncome > 100_000 ? Math.min(12_570, (grossIncome - 100_000) / 2) : 0
    const effectivePa = this.round(12_570 - paReduction)
    const taxable = Math.max(0, this.round(grossIncome - effectivePa))
    const isScotland = options.regionCode?.toUpperCase() === 'SCOTLAND' || options.regionCode?.toUpperCase() === 'GB-SCT'
    const brackets = isScotland
      ? [
          { from: 0, upTo: 3_967, ratePercent: 19, label: 'Scottish Starter (19%)' },
          { from: 3_967, upTo: 16_956, ratePercent: 20, label: 'Scottish Basic (20%)' },
          { from: 16_956, upTo: 31_092, ratePercent: 21, label: 'Scottish Intermediate (21%)' },
          { from: 31_092, upTo: 62_430, ratePercent: 42, label: 'Scottish Higher (42%)' },
          { from: 62_430, upTo: 112_570, ratePercent: 45, label: 'Scottish Advanced (45%)' },
          { from: 112_570, upTo: null, ratePercent: 48, label: 'Scottish Top (48%)' },
        ]
      : this.spec.pit.brackets
    const { total, slices } = computeProgressiveBrackets(taxable, brackets, n => this.round(n))
    return { total, breakdown: slices }
  }

  override calculateCorporateTax(
    request: CountryTaxCalculationRequest,
    employerPayrollCost: number,
  ): CountryTaxCalculationResult['corporateTax'] {
    const base = super.calculateCorporateTax(request, employerPayrollCost)
    if (request.entityKind !== 'company' || base.taxableProfit <= 0) return base
    const profit = base.taxableProfit
    let nationalCit: number
    const breakdown: CountryTaxLineItem[] = []
    if (profit <= 50_000) {
      nationalCit = this.round(profit * 0.19)
      breakdown.push({ code: 'uk_ct_small', label: 'UK Small Profits CT (19%)', base: profit, ratePercent: 19, amount: nationalCit })
    } else if (profit >= 250_000) {
      nationalCit = this.round(profit * 0.25)
      breakdown.push({ code: 'uk_ct_main', label: 'UK Main Rate CT (25%)', base: profit, ratePercent: 25, amount: nationalCit })
    } else {
      const mainTax = this.round(profit * 0.25)
      const marginalRelief = this.round((250_000 - profit) * (3 / 200))
      nationalCit = this.round(mainTax - marginalRelief)
      breakdown.push(
        { code: 'uk_ct_main', label: 'UK Main Rate CT (25%)', base: profit, ratePercent: 25, amount: mainTax },
        { code: 'uk_ct_marginal_relief', label: 'UK Marginal Relief (3/200)', base: 250_000 - profit, ratePercent: 1.5, amount: -marginalRelief },
      )
    }
    return {
      ...base,
      nationalCit,
      surchargesAndLocalTradeTax: 0,
      totalCorporateTax: nationalCit,
      effectiveRatePercent: this.round((nationalCit / profit) * 100, 3),
      netProfitAfterTax: this.round(base.accountingProfitBeforeTax - nationalCit),
      breakdown,
    }
  }

  protected override buildVatReturnBoxes(t: {
    outputVat: number; reverseChargeOutputVat: number; deductibleInputVat: number; netVatPayable: number
    totalTaxableSalesNet: number; totalPurchasesNet: number; intraEuSalesNet: number; exportsNet: number
  }): Record<string, number> {
    const box1 = this.round(t.outputVat + t.reverseChargeOutputVat)
    const box2 = 0
    const box3 = this.round(box1 + box2)
    const box4 = t.deductibleInputVat
    const box5 = this.round(box3 - box4)
    return {
      box1_vat_due_sales: box1,
      box2_vat_due_acquisitions: box2,
      box3_total_vat_due: box3,
      box4_vat_reclaimed: box4,
      box5_net_vat: box5,
      box6_total_sales_ex_vat: Math.trunc(t.totalTaxableSalesNet),
      box7_total_purchases_ex_vat: Math.trunc(t.totalPurchasesNet),
      box8_eu_supplies_xi: Math.trunc(t.intraEuSalesNet),
      box9_eu_acquisitions_xi: 0,
    }
  }
}

/** Ireland (IE) 2026 — 12.5% trading CT, VAT3 T1–T4, IT 20%/40% + USC + Oct 2026 PRSI + MyFutureFund. */
export class IeCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'IE',
      countryName: 'Ireland',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'Revenue Commissioners',
      fxRateSource: 'Central Bank of Ireland selling rate',
      vat: {
        standardRate: 23,
        reducedRates: [13.5, 9, 4.8, 0],
        registrationThreshold: 42_500,
        filingCadence: 'bi-monthly VAT3 (19th/23rd ROS) + annual RTD',
        euVatPrefix: 'IE',
      },
      cit: { standardRate: 12.5, distributionModel: 'accrual' },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        basicTaxCredit: 4_000,
        brackets: [
          { from: 0, upTo: 44_000, ratePercent: 20, label: 'IE Standard rate (20%)' },
          { from: 44_000, upTo: null, ratePercent: 40, label: 'IE Higher rate (40%)' },
        ],
        dividendTaxRate: 25,
        capitalGainsRate: 31,
        capitalGainsAllowance: 1_270,
        cryptoTaxRate: 31,
      },
      social: {
        employeeRatePercent: 4.2375,
        employerRatePercent: 12.7875,
        selfEmployedRatePercent: 4.2375,
        selfEmployedMinAnnual: 650,
        contributionLabels: {
          employee: 'IE Class A PRSI (4.20%/4.35%) + USC + MyFutureFund 1.5%',
          employer: 'IE Class A Employer PRSI (11.25%/11.40%) + MyFutureFund 1.5%',
        },
      },
      retention: { accountingYears: 6, vatYears: 6, payrollYears: 6 },
      identifiers: {
        vatRegex: /^IE(\d{7}[A-W]{1,2}|\d[A-Z+*]\d{5}[A-W])$/,
        companyRegRegex: /^\d{4,7}$/,
        personalTinRegex: /^\d{7}[A-W]{1,2}$/,
        vatExample: 'IE1234567FA',
      },
      primaryExportDialect: {
        id: 'ie-ros-vat3-rtd',
        filenamePrefix: 'ie-ros-vat3-rtd',
        extension: 'xml',
        format: 'xml',
        mimeType: 'application/xml',
        dialectName: 'Revenue ROS VAT3 / RTD XML',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      statutoryNotes: [
        'Ireland 12.5% trading CT; 35% R&D credit from 2026; CGT cut 33% → 31% from 7 Oct 2026.',
        'PRSI rose +0.15pp on 1 Oct 2026 (blended 4.2375% EE / 11.2875% ER); MyFutureFund 1.5% EE + 1.5% ER launched 1 Jan 2026.',
      ],
    }, deps)
  }

  protected override isEmployeeSocialDeductibleForPit(): boolean {
    return false
  }

  protected override computeEmployeeSocial(grossSalary: number): number {
    const prsi = this.round(grossSalary * 0.042375)
    const mff = grossSalary > 20_000 ? this.round(Math.min(grossSalary, 80_000) * 0.015) : 0
    let usc = 0
    if (grossSalary > 13_000) {
      const b1 = Math.min(grossSalary, 12_012) * 0.005
      const b2 = Math.max(0, Math.min(grossSalary, 28_700) - 12_012) * 0.02
      const b3 = Math.max(0, Math.min(grossSalary, 70_044) - 28_700) * 0.03
      const b4 = Math.max(0, grossSalary - 70_044) * 0.08
      usc = this.round(b1 + b2 + b3 + b4)
    }
    return this.round(prsi + usc + mff)
  }

  protected override buildVatReturnBoxes(t: {
    outputVat: number; reverseChargeOutputVat: number; deductibleInputVat: number; netVatPayable: number
    totalTaxableSalesNet: number; totalPurchasesNet: number; intraEuSalesNet: number; exportsNet: number
  }): Record<string, number> {
    const t1 = this.round(t.outputVat + t.reverseChargeOutputVat)
    const t2 = t.deductibleInputVat
    return {
      T1_vat_on_sales: t1,
      T2_vat_on_purchases: t2,
      T3_vat_payable: Math.max(0, this.round(t1 - t2)),
      T4_vat_repayable: Math.max(0, this.round(t2 - t1)),
      E1_intra_eu_goods_supplies: t.intraEuSalesNet,
      ES1_intra_eu_services: 0,
    }
  }
}

/** France (FR) 2026 — IS 15%/25%, PFU 31.4% (LFSS 2026), URSSAF/RGDU, mandatory 18-column pipe-delimited FEC export. */
export class FrCountryFinanceHandler extends BaseCountryFinanceHandler {
  constructor(deps: CountryFinanceDeps = {}) {
    super({
      countryCode: 'FR',
      countryName: 'France',
      currency: 'EUR',
      legislationVersion: '2026.v1',
      taxAuthority: 'DGFiP',
      fxRateSource: 'ECB daily reference rate',
      vat: {
        standardRate: 20,
        reducedRates: [10, 5.5, 2.1],
        registrationThreshold: 37_500,
        filingCadence: 'monthly/quarterly CA3 (RSI/CA12 repealed 1 Jan 2027)',
        euVatPrefix: 'FR',
      },
      cit: {
        standardRate: 25,
        smeRate: 15,
        smeProfitThreshold: 42_500,
        smeRevenueThreshold: 10_000_000,
        distributionModel: 'accrual',
      },
      pit: {
        taxYearLabel: '2026',
        personalAllowance: 0,
        brackets: [
          { from: 0, upTo: 11_600, ratePercent: 0, label: 'FR IR 0%' },
          { from: 11_600, upTo: 29_579, ratePercent: 11, label: 'FR IR 11%' },
          { from: 29_579, upTo: 84_577, ratePercent: 30, label: 'FR IR 30%' },
          { from: 84_577, upTo: 181_917, ratePercent: 41, label: 'FR IR 41%' },
          { from: 181_917, upTo: null, ratePercent: 45, label: 'FR IR 45%' },
        ],
        solidaritySurchargeLabel: 'CEHR (3%/4%)',
        solidarityThreshold: 250_000,
        solidarityRatePercent: 3,
        dividendTaxRate: 31.4,
        capitalGainsRate: 31.4,
        cryptoTaxRate: 31.4,
      },
      social: {
        employeeRatePercent: 21.5,
        employerRatePercent: 38.25,
        selfEmployedRatePercent: 24.6,
        contributionLabels: {
          employee: 'URSSAF + AGIRC-ARRCO + CSG/CRDS (21.5%)',
          employer: 'URSSAF Employer + AGIRC-ARRCO net of RGDU (~38.25%)',
        },
      },
      retention: { accountingYears: 10, vatYears: 6, payrollYears: 5 },
      identifiers: {
        vatRegex: /^FR[0-9A-HJ-NP-Z]{2}\d{9}$/,
        companyRegRegex: /^\d{9}(\d{5})?$/,
        personalTinRegex: /^[0-3]\d{12}$/,
        vatExample: 'FR40123456789',
      },
      primaryExportDialect: {
        id: 'fr-fec-18col',
        filenamePrefix: 'fr-fec',
        extension: 'txt',
        format: 'txt',
        mimeType: 'text/plain; charset=utf-8',
        dialectName: 'DGFiP FEC 18-Column Pipe-Delimited (Art. A. 47 A-1 LPF)',
        delimiter: '|',
        decimalSeparator: ',',
        dateFormat: 'YYYYMMDD',
        encoding: 'utf-8',
      },
      statutoryNotes: [
        'LFSS 2026 raised PFU on dividends/shares/crypto from 30% to 31.4% (12.8% IR + 18.6% social levies); real estate stays 17.2%.',
        'Mandatory B2B e-invoice receipt via Plateforme Agréée (PA) live 1 Sept 2026; SME issuance 1 Sept 2027.',
        'FEC export conforms to Art. A. 47 A-1 LPF: 18 columns, pipe delimiter, YYYYMMDD dates, comma decimals.',
      ],
    }, deps)
  }

  override generateCountryExports(
    request: CountryTaxCalculationRequest,
    summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  ): CountryExportArtifact[] {
    const columns = [
      'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib',
      'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit',
      'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise',
    ]
    const rows: Record<string, unknown>[] = []
    let seq = 1
    for (const inv of request.invoices) {
      const dt = this.formatDate(inv.date)
      const vatAmt = this.round((inv.netAmount * inv.vatRatePercent) / 100)
      const gross = this.round(inv.netAmount + vatAmt)
      const num = `VT${request.taxYear}${String(seq++).padStart(5, '0')}`
      rows.push(
        {
          JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
          CompteNum: '411000', CompteLib: 'Clients', CompAuxNum: inv.id, CompAuxLib: inv.customerName,
          PieceRef: inv.number, PieceDate: dt, EcritureLib: `Facture ${inv.number}`,
          Debit: gross, Credit: 0, EcritureLet: '', DateLet: '', ValidDate: dt,
          Montantdevise: gross, Idevise: inv.currency ?? 'EUR',
        },
        {
          JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
          CompteNum: '706000', CompteLib: 'Prestations de services', CompAuxNum: '', CompAuxLib: '',
          PieceRef: inv.number, PieceDate: dt, EcritureLib: `Facture ${inv.number}`,
          Debit: 0, Credit: inv.netAmount, EcritureLet: '', DateLet: '', ValidDate: dt,
          Montantdevise: inv.netAmount, Idevise: inv.currency ?? 'EUR',
        },
        {
          JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
          CompteNum: '445710', CompteLib: 'TVA collectee', CompAuxNum: '', CompAuxLib: '',
          PieceRef: inv.number, PieceDate: dt, EcritureLib: `TVA ${inv.number}`,
          Debit: 0, Credit: vatAmt, EcritureLet: '', DateLet: '', ValidDate: dt,
          Montantdevise: vatAmt, Idevise: inv.currency ?? 'EUR',
        },
      )
    }
    const content = this.renderCustomCsv(columns, rows)
    return [{
      id: this.spec.primaryExportDialect.id,
      filename: `fr-fec-${request.taxYear}1231.txt`,
      format: 'txt',
      mimeType: 'text/plain; charset=utf-8',
      dialect: this.spec.primaryExportDialect.dialectName,
      content,
    }, ...super.generateCountryExports(request, summary).filter(a => a.id !== this.spec.primaryExportDialect.id)]
  }
}
