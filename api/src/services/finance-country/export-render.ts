import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import {
  computeInvoiceOutputVat,
  escapeXml,
  normalizeTransactionsToFunctional,
  roundHalfUpMoney,
  type MoneyRounder,
} from './tax-math.js'
import type {
  CountryExportArtifact,
  CountryExportDialect,
  CountryJurisdictionSpec,
} from './types.js'

export function formatCountryDate(
  isoDate: string,
  dateFormat: CountryExportDialect['dateFormat'] = 'YYYY-MM-DD',
): string {
  const [yyyy, mm, dd] = isoDate.slice(0, 10).split('-')
  if (!yyyy || !mm || !dd) return isoDate
  if (dateFormat === 'YYYYMMDD') return `${yyyy}${mm}${dd}`
  if (dateFormat === 'DD.MM.YYYY') return `${dd}.${mm}.${yyyy}`
  if (dateFormat === 'DD/MM/YYYY') return `${dd}/${mm}/${yyyy}`
  if (dateFormat === 'DD-MM-YYYY') return `${dd}-${mm}-${yyyy}`
  return `${yyyy}-${mm}-${dd}`
}

export function formatCountryDecimal(
  value: number,
  dialect: CountryExportDialect,
  round: MoneyRounder,
  decimals = 2,
): string {
  const rounded = round(value, decimals)
  const fixed = (Object.is(rounded, -0) ? 0 : rounded).toFixed(decimals)
  return dialect.decimalSeparator === ',' ? fixed.replace('.', ',') : fixed
}

export function renderDelimitedCsv(
  fields: readonly string[],
  rows: readonly Record<string, unknown>[],
  dialect: CountryExportDialect,
  formatDecimal: (value: number) => string,
): Buffer {
  const delimiter = dialect.delimiter ?? ','
  const escapeCell = (value: unknown): string => {
    if (value === null || value === undefined) return ''
    const str = typeof value === 'number' ? formatDecimal(value) : String(value)
    if (str.includes(delimiter) || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replaceAll('"', '""')}"`
    }
    return str
  }
  const header = fields.join(delimiter)
  const body = rows.map(row => fields.map(f => escapeCell(row[f])).join(delimiter))
  const prefix = dialect.encoding === 'utf-8-bom' ? '\ufeff' : ''
  return Buffer.from(prefix + [header, ...body].join('\r\n') + '\r\n', 'utf8')
}

export function renderStandardTaxXml(
  request: CountryTaxCalculationRequest,
  summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  spec: CountryJurisdictionSpec,
  now: () => Date,
  formatDate: (isoDate: string) => string,
  formatDecimal: (value: number) => string,
  round: MoneyRounder = roundHalfUpMoney,
): string {
  const { invoices } = normalizeTransactionsToFunctional(request, spec, round)
  const invXml = invoices.map(inv => {
    const vatAmount = computeInvoiceOutputVat(inv, request.vatRegistered, round)
    return [
      '      <Invoice>',
      `        <Number>${escapeXml(inv.number)}</Number>`,
      `        <Date>${escapeXml(formatDate(inv.date))}</Date>`,
      `        <Customer>${escapeXml(inv.customerName)}</Customer>`,
      `        <NetAmount>${formatDecimal(inv.netAmount)}</NetAmount>`,
      `        <VatRate>${formatDecimal(vatAmount > 0 ? inv.vatRatePercent : 0)}</VatRate>`,
      `        <VatAmount>${formatDecimal(vatAmount)}</VatAmount>`,
      '      </Invoice>',
    ].join('\n')
  }).join('\n')
  const dialectAttr = escapeXml(spec.primaryExportDialect.dialectName)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<NessieCountryTaxExport country="${spec.countryCode}" dialect="${dialectAttr}"`
      + ` taxYear="${request.taxYear}" conformanceLevel="working_paper">`,
    '  <Header>',
    `    <EntityName>${escapeXml(request.entityName)}</EntityName>`,
    `    <Currency>${spec.currency}</Currency>`,
    `    <TaxAuthority>${escapeXml(spec.taxAuthority)}</TaxAuthority>`,
    '    <ConformanceLevel>working_paper</ConformanceLevel>',
    '    <Notice>Accountant working paper only — not authority-validated for direct filing.</Notice>',
    `    <GeneratedAt>${now().toISOString()}</GeneratedAt>`,
    '  </Header>',
    '  <Summary>',
    `    <VatNetPayable>${formatDecimal(summary.vat.netVatPayable)}</VatNetPayable>`,
    `    <CorporateTaxTotal>${formatDecimal(summary.corporateTax.totalCorporateTax)}</CorporateTaxTotal>`,
    `    <EmployerSocialTotal>${formatDecimal(summary.payroll.totalEmployerSocialContributions)}</EmployerSocialTotal>`,
    '  </Summary>',
    '  <Invoices>',
    invXml,
    '  </Invoices>',
    '</NessieCountryTaxExport>',
    '',
  ].join('\n')
}

export function buildStandardCountryExports(
  request: CountryTaxCalculationRequest,
  summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
  hooks: {
    formatDate: (isoDate: string) => string
    transformExportRow: (source: string, row: Record<string, unknown>) => Record<string, unknown>
    renderCustomCsv: (fields: readonly string[], rows: readonly Record<string, unknown>[]) => Buffer
    renderXml: () => string
  },
): CountryExportArtifact[] {
  const dialect = spec.primaryExportDialect
  const filename = `${dialect.filenamePrefix}-${request.taxYear}.${dialect.extension}`
  if (dialect.format === 'xml') {
    return [{
      id: dialect.id,
      filename,
      format: 'xml',
      mimeType: dialect.mimeType,
      dialect: dialect.dialectName,
      conformanceLevel: 'working_paper',
      content: Buffer.from(hooks.renderXml(), 'utf8'),
    }]
  }
  if (dialect.format === 'csv' || dialect.format === 'txt') {
    const { invoices } = normalizeTransactionsToFunctional(request, spec, round)
    const rows = invoices.map(inv => {
      const vatAmount = computeInvoiceOutputVat(inv, request.vatRegistered, round)
      return hooks.transformExportRow('invoices', {
        DocumentDate: hooks.formatDate(inv.date),
        DocumentNumber: inv.number,
        Counterparty: inv.customerName,
        Country: inv.customerCountry,
        NetAmount: inv.netAmount,
        VatRate: vatAmount > 0 ? inv.vatRatePercent : 0,
        VatAmount: vatAmount,
        Currency: spec.currency,
      })
    })
    const fields = [
      'DocumentDate', 'DocumentNumber', 'Counterparty', 'Country',
      'NetAmount', 'VatRate', 'VatAmount', 'Currency',
    ]
    return [{
      id: dialect.id,
      filename,
      format: dialect.format,
      mimeType: dialect.mimeType,
      dialect: dialect.dialectName,
      conformanceLevel: 'working_paper',
      content: hooks.renderCustomCsv(fields, rows),
    }]
  }
  const jsonPayload = JSON.stringify({
    countryCode: spec.countryCode,
    dialect: dialect.dialectName,
    conformanceLevel: 'working_paper',
    notice: 'Accountant working paper only — not authority-validated for direct filing.',
    taxYear: request.taxYear,
    entityName: request.entityName,
    currency: spec.currency,
    vat: summary.vat,
    corporateTax: summary.corporateTax,
    payroll: {
      totalGrossPayroll: summary.payroll.totalGrossPayroll,
      totalEmployeeIncomeTax: summary.payroll.totalEmployeeIncomeTax,
      totalEmployeeSocialContributions: summary.payroll.totalEmployeeSocialContributions,
      totalEmployerSocialContributions: summary.payroll.totalEmployerSocialContributions,
    },
  }, null, 2) + '\n'
  return [{
    id: dialect.id,
    filename,
    format: 'json',
    mimeType: dialect.mimeType,
    dialect: dialect.dialectName,
    conformanceLevel: 'working_paper',
    content: Buffer.from(jsonPayload, 'utf8'),
  }]
}
