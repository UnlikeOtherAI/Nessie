import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxLineItem,
} from '@nessie/schemas/finance-country-tax'
import type { EuUkCountryCode } from '@nessie/schemas/finance-entities'
import {
  buildStandardCountryExports,
  formatCountryDate,
  formatCountryDecimal,
  renderDelimitedCsv,
  renderStandardTaxXml,
} from './export-render.js'
import {
  calculatePayrollResult,
  calculatePersonalAndDistributionResult,
  calculatePersonalIncomeTaxResult,
  calculateSocialContribution,
} from './payroll-math.js'
import {
  calculateCorporateTaxResult,
  calculateVatTotals,
  computeProgressiveBrackets,
  defaultVatReturnBoxes,
  escapeXml,
  roundHalfUpMoney,
  type VatReturnBoxTotals,
} from './tax-math.js'
import type {
  CountryExportArtifact,
  CountryFinanceDeps,
  CountryFinanceHandler,
  CountryIdentifierCheck,
  CountryIdentifierInput,
  CountryJurisdictionSpec,
} from './types.js'

export { computeProgressiveBrackets, escapeXml, roundHalfUpMoney }

/**
 * Injectable base class for EU27 + UK country finance handlers.
 * Subclasses override any tax rule, identifier checksum, row transformer,
 * or export serializer for country-specific statutory requirements.
 */
export class BaseCountryFinanceHandler implements CountryFinanceHandler {
  readonly countryCode: EuUkCountryCode
  readonly spec: CountryJurisdictionSpec
  protected readonly deps: Required<CountryFinanceDeps>

  constructor(spec: CountryJurisdictionSpec, deps: CountryFinanceDeps = {}) {
    this.countryCode = spec.countryCode
    this.spec = spec
    this.deps = {
      now: deps.now ?? (() => new Date()),
      roundMoney: deps.roundMoney ?? roundHalfUpMoney,
    }
  }

  get handlerClassName(): string {
    return this.constructor.name
  }

  protected round(value: number, decimals = 2): number {
    return this.deps.roundMoney(value, decimals)
  }

  protected checkVatChecksum(_vatNumber: string): boolean {
    return true
  }

  validateIdentifiers(input: CountryIdentifierInput): CountryIdentifierCheck[] {
    const checks: CountryIdentifierCheck[] = []
    if (input.vatNumber) {
      const value = input.vatNumber.trim().toUpperCase()
      const matchesRegex = this.spec.identifiers.vatRegex.test(value)
      const checksumOk = matchesRegex && this.checkVatChecksum(value)
      checks.push({
        kind: 'vat_number',
        value,
        valid: checksumOk,
        ...(checksumOk ? {} : {
          reason: matchesRegex
            ? `Failed ${this.countryCode} VAT check-digit validation`
            : `Expected format matching ${this.spec.identifiers.vatExample}`,
        }),
      })
    }
    if (input.companyRegistrationNumber) {
      const value = input.companyRegistrationNumber.trim()
      const valid = this.spec.identifiers.companyRegRegex.test(value)
      checks.push({
        kind: 'company_registration',
        value,
        valid,
        ...(valid ? {} : { reason: `Does not match ${this.countryCode} company registration pattern` }),
      })
    }
    if (input.personalTin) {
      const value = input.personalTin.trim()
      const valid = this.spec.identifiers.personalTinRegex.test(value)
      checks.push({
        kind: 'personal_tin',
        value,
        valid,
        ...(valid ? {} : { reason: `Does not match ${this.countryCode} personal tax ID pattern` }),
      })
    }
    return checks
  }

  calculateVat(request: CountryTaxCalculationRequest): CountryTaxCalculationResult['vat'] {
    return calculateVatTotals(request, this.spec, (v, d) => this.round(v, d), t => this.buildVatReturnBoxes(t))
  }

  protected buildVatReturnBoxes(totals: VatReturnBoxTotals): Record<string, number> {
    return defaultVatReturnBoxes(totals)
  }

  calculateCorporateTax(
    request: CountryTaxCalculationRequest,
    employerPayrollCost: number,
  ): CountryTaxCalculationResult['corporateTax'] {
    return calculateCorporateTaxResult(request, employerPayrollCost, this.spec, (v, d) => this.round(v, d))
  }

  protected computeEmployeeSocial(grossSalary: number): number {
    const s = this.spec.social
    return calculateSocialContribution(
      grossSalary, s.employeeRatePercent, s.employeeThreshold, s.employeeCap,
      s.employeeFixedAnnual, (v, d) => this.round(v, d),
    )
  }

  protected computeEmployerSocial(grossSalary: number): number {
    const s = this.spec.social
    return calculateSocialContribution(
      grossSalary, s.employerRatePercent, s.employerThreshold, s.employerCap,
      s.employerFixedAnnual, (v, d) => this.round(v, d),
    )
  }

  protected computePersonalIncomeTax(
    grossIncome: number,
    deductibleEmployeeSocial: number,
    options: { isEmployed: boolean; churchTaxOptIn?: boolean; regionCode?: string },
  ): { total: number; breakdown: CountryTaxLineItem[] } {
    return calculatePersonalIncomeTaxResult(
      grossIncome, deductibleEmployeeSocial, options, this.spec, (v, d) => this.round(v, d),
    )
  }

  calculatePayroll(request: CountryTaxCalculationRequest): CountryTaxCalculationResult['payroll'] {
    return calculatePayrollResult(request, this.spec, (v, d) => this.round(v, d), {
      computeEmployeeSocial: g => this.computeEmployeeSocial(g),
      computeEmployerSocial: g => this.computeEmployerSocial(g),
      isEmployeeSocialDeductibleForPit: () => this.isEmployeeSocialDeductibleForPit(),
      computePersonalIncomeTax: (g, d, opts) => this.computePersonalIncomeTax(g, d, opts),
    })
  }

  protected isEmployeeSocialDeductibleForPit(): boolean {
    return true
  }

  calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    _corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution'] {
    return calculatePersonalAndDistributionResult(request, this.spec, (v, d) => this.round(v, d), {
      supportsNonDomZeroDividendTax: () => this.supportsNonDomZeroDividendTax(),
      isEmployeeSocialDeductibleForPit: () => this.isEmployeeSocialDeductibleForPit(),
      computePersonalIncomeTax: (g, d, opts) => this.computePersonalIncomeTax(g, d, opts),
    })
  }

  protected supportsNonDomZeroDividendTax(): boolean {
    return false
  }

  transformExportRow(_source: string, row: Record<string, unknown>): Record<string, unknown> {
    return row
  }

  formatDate(isoDate: string): string {
    return formatCountryDate(isoDate, this.spec.primaryExportDialect.dateFormat)
  }

  formatDecimal(value: number, decimals = 2): string {
    return formatCountryDecimal(value, this.spec.primaryExportDialect, (v, d) => this.round(v, d), decimals)
  }

  renderCustomCsv(fields: readonly string[], rows: readonly Record<string, unknown>[]): Buffer {
    return renderDelimitedCsv(fields, rows, this.spec.primaryExportDialect, v => this.formatDecimal(v))
  }

  generateCountryExports(
    request: CountryTaxCalculationRequest,
    summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  ): CountryExportArtifact[] {
    return buildStandardCountryExports(request, summary, this.spec, (v, d) => this.round(v, d), {
      formatDate: d => this.formatDate(d),
      transformExportRow: (src, row) => this.transformExportRow(src, row),
      renderCustomCsv: (fields, rows) => this.renderCustomCsv(fields, rows),
      renderXml: () => this.renderStandardTaxXml(request, summary),
    })
  }

  protected renderStandardTaxXml(
    request: CountryTaxCalculationRequest,
    summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  ): string {
    return renderStandardTaxXml(
      request, summary, this.spec, this.deps.now, d => this.formatDate(d), v => this.formatDecimal(v),
    )
  }

  calculateTaxSuite(
    request: CountryTaxCalculationRequest,
    identifiers: CountryIdentifierInput = {},
  ): { result: CountryTaxCalculationResult; artifacts: CountryExportArtifact[] } {
    const vat = this.calculateVat(request)
    const payroll = this.calculatePayroll(request)
    const corporateTax = this.calculateCorporateTax(request, payroll.totalEmployerCost)
    const personalAndDistribution = this.calculatePersonalAndDistribution(request, corporateTax)
    const identifierChecks = this.validateIdentifiers(identifiers)

    const baseSummary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'> = {
      countryCode: this.countryCode,
      countryName: this.spec.countryName,
      taxYear: request.taxYear,
      currency: this.spec.currency,
      handlerClass: this.handlerClassName,
      legislationVersion: this.spec.legislationVersion,
      vat,
      corporateTax,
      payroll,
      personalAndDistribution,
      statutoryNotes: [...this.spec.statutoryNotes],
    }

    const artifacts = this.generateCountryExports(request, baseSummary)
    const result: CountryTaxCalculationResult = {
      ...baseSummary,
      exports: artifacts.map(a => ({
        id: a.id,
        filename: a.filename,
        format: a.format,
        mimeType: a.mimeType,
        dialect: a.dialect,
        byteLength: a.content.byteLength,
      })),
      identifierChecks,
    }
    return { result, artifacts }
  }
}
