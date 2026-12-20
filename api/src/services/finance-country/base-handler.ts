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
  assertSupportedTaxPeriod,
  calculateCorporateTaxResult,
  calculateVatTotals,
  computeProgressiveBrackets,
  defaultVatReturnBoxes,
  escapeXml,
  normalizeTransactionsToFunctional,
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

export { computeProgressiveBrackets, escapeXml, normalizeTransactionsToFunctional, roundHalfUpMoney }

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

  protected checkVatChecksum(_vatNumber: string): boolean | null {
    return null
  }

  protected checkCompanyRegChecksum(_value: string): boolean | null {
    return null
  }

  protected checkPersonalTinChecksum(_value: string): boolean | null {
    return null
  }

  protected checkTaxIdChecksum(_value: string): boolean | null {
    return null
  }

  private buildCheckEntry(
    kind: string,
    value: string,
    matchesRegex: boolean,
    checksum: boolean | null,
    regexFailReason: string,
    checksumFailReason: string,
  ): CountryIdentifierCheck {
    if (checksum === null) {
      return {
        kind,
        value,
        valid: matchesRegex,
        verificationLevel: 'format_only',
        ...(matchesRegex ? {} : { reason: regexFailReason }),
      }
    }
    const valid = matchesRegex && checksum
    return {
      kind,
      value,
      valid,
      verificationLevel: 'checksum_verified',
      ...(valid ? {} : { reason: matchesRegex ? checksumFailReason : regexFailReason }),
    }
  }

  validateIdentifiers(input: CountryIdentifierInput): CountryIdentifierCheck[] {
    const checks: CountryIdentifierCheck[] = []
    if (input.vatNumber) {
      const value = input.vatNumber.trim().toUpperCase()
      const matchesRegex = this.spec.identifiers.vatRegex.test(value)
      const checksum = matchesRegex ? this.checkVatChecksum(value) : null
      checks.push(this.buildCheckEntry(
        'vat_number',
        value,
        matchesRegex,
        checksum,
        `Expected format matching ${this.spec.identifiers.vatExample}`,
        `Failed ${this.countryCode} VAT check-digit validation`,
      ))
    }
    if (input.companyRegistrationNumber) {
      const value = input.companyRegistrationNumber.trim()
      const matchesRegex = this.spec.identifiers.companyRegRegex.test(value)
      const checksum = matchesRegex ? this.checkCompanyRegChecksum(value) : null
      checks.push(this.buildCheckEntry(
        'company_registration',
        value,
        matchesRegex,
        checksum,
        `Does not match ${this.countryCode} company registration pattern`,
        `Failed ${this.countryCode} company registration check-digit validation`,
      ))
    }
    if (input.personalTin) {
      const value = input.personalTin.trim()
      const matchesRegex = this.spec.identifiers.personalTinRegex.test(value)
      const checksum = matchesRegex ? this.checkPersonalTinChecksum(value) : null
      checks.push(this.buildCheckEntry(
        'personal_tin',
        value,
        matchesRegex,
        checksum,
        `Does not match ${this.countryCode} personal tax ID pattern`,
        `Failed ${this.countryCode} personal tax ID check-digit validation`,
      ))
    }
    if (input.taxId) {
      const value = input.taxId.trim().toUpperCase()
      const alnumCount = value.replace(/[^A-Z0-9]/g, '').length
      const matchesFormat = value.length >= 4 && alnumCount >= 4 && /^[A-Z0-9.\-/\s]+$/.test(value)
      const checksum = matchesFormat ? this.checkTaxIdChecksum(value) : null
      checks.push(this.buildCheckEntry(
        'tax_id',
        value,
        matchesFormat,
        checksum,
        `Does not match valid ${this.countryCode} tax identifier format`,
        `Failed ${this.countryCode} tax identifier check-digit validation`,
      ))
    }
    return checks
  }

  protected getNormalizedTransactions(request: CountryTaxCalculationRequest) {
    return normalizeTransactionsToFunctional(request, this.spec, (v, d) => this.round(v, d))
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
    assertSupportedTaxPeriod(request)
    return calculatePersonalAndDistributionResult(request, this.spec, (v, d) => this.round(v, d), {
      supportsNonDomZeroDividendTax: () => this.supportsNonDomZeroDividendTax(),
      isEmployeeSocialDeductibleForPit: () => this.isEmployeeSocialDeductibleForPit(),
      computePersonalIncomeTax: (g, d, opts) => this.computePersonalIncomeTax(g, d, opts),
    })
  }

  protected supportsNonDomZeroDividendTax(): boolean {
    return false
  }

  protected collectCalculationNotes(
    request: CountryTaxCalculationRequest,
    _corporateTax: CountryTaxCalculationResult['corporateTax'],
    _payroll: CountryTaxCalculationResult['payroll'],
  ): string[] {
    const notes: string[] = []
    if (request.receipts.some(r => r.category === 'entertainment_non_deductible')) {
      notes.push(
        'Input VAT on entertainment_non_deductible receipts was statutorily forced to 0% deductible.',
      )
    }
    return notes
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
    _identifiers?: CountryIdentifierInput,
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
      request,
      summary,
      this.spec,
      this.deps.now,
      d => this.formatDate(d),
      v => this.formatDecimal(v),
      (v, d) => this.round(v, d),
    )
  }

  calculateTaxSuite(
    request: CountryTaxCalculationRequest,
    identifiers: CountryIdentifierInput = {},
  ): { result: CountryTaxCalculationResult; artifacts: CountryExportArtifact[] } {
    assertSupportedTaxPeriod(request)
    const vat = this.calculateVat(request)
    const payroll = this.calculatePayroll(request)
    const corporateTax = this.calculateCorporateTax(request, payroll.totalEmployerCost)
    const personalAndDistribution = this.calculatePersonalAndDistribution(request, corporateTax)
    const identifierChecks = this.validateIdentifiers(identifiers)
    const dynamicNotes = this.collectCalculationNotes(request, corporateTax, payroll)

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
      statutoryNotes: [...this.spec.statutoryNotes, ...dynamicNotes],
    }

    const artifacts = this.generateCountryExports(request, baseSummary, identifiers)
    const result: CountryTaxCalculationResult = {
      ...baseSummary,
      exports: artifacts.map(a => ({
        id: a.id,
        filename: a.filename,
        format: a.format,
        mimeType: a.mimeType,
        dialect: a.dialect,
        conformanceLevel: a.conformanceLevel,
        byteLength: a.content.byteLength,
      })),
      identifierChecks,
    }
    return { result, artifacts }
  }
}
