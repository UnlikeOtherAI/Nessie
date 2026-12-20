import type {
  CountryExportConformanceLevel,
  CountryExportFormat,
  CountryIdentifierVerificationLevel,
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxLineItem,
} from '@nessie/schemas/finance-country-tax'
import type { EuUkCountryCode } from '@nessie/schemas/finance-entities'

export type ProgressiveBracket = {
  /** Inclusive lower bound of the bracket in local currency (0 for first bracket). */
  from: number
  /** Exclusive/inclusive upper bound, or null for open-ended top bracket. */
  upTo: number | null
  /** Marginal tax rate as a percentage (e.g. 20 for 20%). */
  ratePercent: number
  /** Optional statutory label for audit breakdown. */
  label?: string
}

export type CountryExportDialect = {
  id: string
  filenamePrefix: string
  extension: 'csv' | 'json' | 'xml' | 'txt' | 'se'
  format: CountryExportFormat
  mimeType: string
  dialectName: string
  delimiter?: ',' | ';' | '|' | '\t'
  decimalSeparator?: '.' | ','
  dateFormat?: 'YYYY-MM-DD' | 'YYYYMMDD' | 'DD.MM.YYYY' | 'DD/MM/YYYY' | 'DD-MM-YYYY'
  encoding?: 'utf-8' | 'utf-8-bom' | 'latin1' | 'cp437'
  conformanceLevel?: CountryExportConformanceLevel
}

export type CountryJurisdictionSpec = {
  countryCode: EuUkCountryCode
  countryName: string
  currency: string
  legislationVersion: string
  taxAuthority: string
  fxRateSource: string
  vat: {
    standardRate: number
    reducedRates: readonly number[]
    registrationThreshold: number
    filingCadence: string
    euVatPrefix: string
  }
  cit: {
    standardRate: number
    smeRate?: number
    smeProfitThreshold?: number
    smeRevenueThreshold?: number
    surtaxPercentOfCit?: number
    localTradeTaxLabel?: string
    localTradeTaxRate?: number
    localTradeTaxDefaultMultiplier?: number
    distributionModel: 'accrual' | 'distributed_profit' | 'full_imputation'
    imputationRefundFraction?: number
    minimumTax?: number
  }
  pit: {
    taxYearLabel: string
    personalAllowance: number
    basicTaxCredit?: number
    brackets: readonly ProgressiveBracket[]
    municipalTaxRate?: number
    solidaritySurchargeLabel?: string
    solidarityThreshold?: number
    solidarityRatePercent?: number
    dividendTaxRate: number
    dividendAllowance?: number
    capitalGainsRate: number
    capitalGainsAllowance?: number
    cryptoTaxRate: number
    cryptoExemptAfterMonths?: number
    soleTraderFlatExpensePercent?: number
  }
  social: {
    employeeRatePercent: number
    employeeCap?: number
    employeeThreshold?: number
    employeeFixedAnnual?: number
    employerRatePercent: number
    employerCap?: number
    employerThreshold?: number
    employerFixedAnnual?: number
    employerAllowance?: number
    selfEmployedRatePercent: number
    selfEmployedMinAnnual?: number
    selfEmployedBaseFactor?: number
    contributionLabels: {
      employee: string
      employer: string
    }
  }
  retention: {
    accountingYears: number
    vatYears: number
    payrollYears: number
  }
  identifiers: {
    vatRegex: RegExp
    companyRegRegex: RegExp
    personalTinRegex: RegExp
    vatExample: string
  }
  primaryExportDialect: CountryExportDialect
  statutoryNotes: readonly string[]
}

export type CountryExportArtifact = {
  id: string
  filename: string
  format: CountryExportFormat
  mimeType: string
  dialect: string
  conformanceLevel: CountryExportConformanceLevel
  content: Buffer
}

export type CountryIdentifierInput = {
  vatNumber?: string | null
  companyRegistrationNumber?: string | null
  taxId?: string | null
  personalTin?: string | null
}

export type CountryIdentifierCheck = {
  kind: string
  value: string
  valid: boolean
  verificationLevel: CountryIdentifierVerificationLevel
  reason?: string
}

export type CountryFinanceDeps = {
  /** Clock provider for deterministic testing / injection. */
  now?: () => Date
  /** Optional currency rounder override (defaults to commercial half-up to 2 decimal places). */
  roundMoney?: (amount: number, decimals?: number) => number
}

export interface CountryFinanceHandler {
  readonly countryCode: EuUkCountryCode
  readonly spec: CountryJurisdictionSpec
  readonly handlerClassName: string
  validateIdentifiers(input: CountryIdentifierInput): CountryIdentifierCheck[]
  calculateVat(request: CountryTaxCalculationRequest): CountryTaxCalculationResult['vat']
  calculateCorporateTax(
    request: CountryTaxCalculationRequest,
    employerPayrollCost: number,
  ): CountryTaxCalculationResult['corporateTax']
  calculatePayroll(request: CountryTaxCalculationRequest): CountryTaxCalculationResult['payroll']
  calculatePersonalAndDistribution(
    request: CountryTaxCalculationRequest,
    corporateTax: CountryTaxCalculationResult['corporateTax'],
  ): CountryTaxCalculationResult['personalAndDistribution']
  transformExportRow(source: string, row: Record<string, unknown>): Record<string, unknown>
  formatDate(isoDate: string): string
  formatDecimal(value: number, decimals?: number): string
  renderCustomCsv(fields: readonly string[], rows: readonly Record<string, unknown>[]): Buffer
  generateCountryExports(
    request: CountryTaxCalculationRequest,
    summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
    identifiers?: CountryIdentifierInput,
  ): CountryExportArtifact[]
  calculateTaxSuite(
    request: CountryTaxCalculationRequest,
    identifiers?: CountryIdentifierInput,
  ): { result: CountryTaxCalculationResult; artifacts: CountryExportArtifact[] }
}

export type CountryTaxBreakdownBuilder = CountryTaxLineItem[]
