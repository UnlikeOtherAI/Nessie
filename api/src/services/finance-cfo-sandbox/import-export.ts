import {
  CreateComplianceObligationInputSchema,
  type CreateComplianceObligationInput,
} from '@nessie/schemas/finance-compliance'
import {
  FINANCE_IMPORT_MAX_ROWS,
  type FinanceCsvDelimiter,
  type FinanceExportFormat,
  type FinanceExportKind,
  type FinanceImportKind,
  type FinanceImportRequest,
  type FinanceImportResult,
  type FinanceImportRowError,
} from '@nessie/schemas/finance-cfo-sandbox'
import {
  CountryTaxEmployeeInputSchema,
  CountryTaxInvoiceInputSchema,
  CountryTaxReceiptInputSchema,
  type CountryExportConformanceLevel,
  type CountryTaxCalculationRequest,
} from '@nessie/schemas/finance-country-tax'
import { z } from 'zod'
import type { CountryFinanceHandler, CountryIdentifierInput } from '../finance-country/index.js'
import { exportFinanceDataToCsv, neutralizeCsvCell, parseCsvMatrix } from './csv.js'

export { exportFinanceDataToCsv, neutralizeCsvCell, parseCsvMatrix }

const FinanceImportObligationRowSchema = CreateComplianceObligationInputSchema
  .omit({ entityId: true })
  .extend({ entityId: z.string().uuid().optional() })
  .strict()

type ImportObligationRow = Omit<CreateComplianceObligationInput, 'entityId'> & {
  entityId?: string
}

function coerceNumber(value: unknown): unknown {
  if (typeof value === 'number') return value
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  const parsed = Number(trimmed.replaceAll(' ', ''))
  return Number.isFinite(parsed) ? parsed : value
}

function coerceBoolean(value: unknown): unknown {
  if (typeof value === 'boolean') return value
  if (typeof value !== 'string') return value
  const lower = value.trim().toLowerCase()
  if (lower === 'true' || lower === '1' || lower === 'yes') return true
  if (lower === 'false' || lower === '0' || lower === 'no') return false
  return lower === '' ? undefined : value
}

function coerceNullableString(value: unknown): unknown {
  if (value === null || value === undefined) return value
  return typeof value === 'string' && value.trim() === '' ? null : value
}

function stripEmptyOptionals(record: Record<string, unknown>, keys: readonly string[]): void {
  for (const key of keys) {
    if (record[key] === undefined) delete record[key]
    else if (typeof record[key] === 'string' && record[key].trim() === '') delete record[key]
  }
}

function normalizeRowForKind(
  kind: FinanceImportKind,
  raw: Record<string, unknown>,
  fromCsv: boolean,
): Record<string, unknown> {
  if (!fromCsv) return raw
  const row: Record<string, unknown> = { ...raw }
  if (kind === 'invoices') {
    row.netAmount = coerceNumber(row.netAmount)
    row.vatRatePercent = coerceNumber(row.vatRatePercent)
    row.fxRateToFunctional = coerceNumber(row.fxRateToFunctional)
    row.gbVatAmount = coerceNumber(row.gbVatAmount)
    row.gbGoodsDispatchedFromNiToEu = coerceBoolean(row.gbGoodsDispatchedFromNiToEu)
    row.customerVatNumber = coerceNullableString(row.customerVatNumber)
    stripEmptyOptionals(
      row,
      ['gbVatAmount', 'gbVatDate', 'gbGoodsDispatchedFromNiToEu', 'vatTreatment', 'currency', 'customerVatNumber', 'fxRateToFunctional', 'fxRateDate'],
    )
  } else if (kind === 'receipts') {
    row.netAmount = coerceNumber(row.netAmount)
    row.vatRatePercent = coerceNumber(row.vatRatePercent)
    row.vatDeductiblePercent = coerceNumber(row.vatDeductiblePercent)
    row.fxRateToFunctional = coerceNumber(row.fxRateToFunctional)
    row.gbVatAmount = coerceNumber(row.gbVatAmount)
    row.reverseCharge = coerceBoolean(row.reverseCharge)
    row.supplierVatNumber = coerceNullableString(row.supplierVatNumber)
    stripEmptyOptionals(
      row,
      [
        'category', 'currency', 'vatDeductiblePercent', 'reverseCharge', 'gbVatAmount', 'gbVatDate', 'gbPurchaseTreatment',
        'supplierVatNumber', 'fxRateToFunctional', 'fxRateDate',
      ],
    )
  } else if (kind === 'employees') {
    row.annualGrossSalary = coerceNumber(row.annualGrossSalary)
    row.annualPaymentsCount = coerceNumber(row.annualPaymentsCount)
    row.isDirector = coerceBoolean(row.isDirector)
    row.dependentsCount = coerceNumber(row.dependentsCount)
    row.churchTaxOptIn = coerceBoolean(row.churchTaxOptIn)
    stripEmptyOptionals(
      row,
      ['annualPaymentsCount', 'regionCode', 'isDirector', 'dependentsCount', 'churchTaxOptIn'],
    )
  } else if (kind === 'obligations') {
    if (typeof row.reminderDaysBefore === 'string') {
      const trimmed = row.reminderDaysBefore.trim()
      row.reminderDaysBefore = trimmed === '' ? [] : trimmed.split('|').map(s => coerceNumber(s))
    }
    stripEmptyOptionals(row, [
      'entityId', 'obligationCode', 'periodKey', 'category', 'exportFormat', 'exportDialect',
      'cadence', 'periodStart', 'periodEnd', 'statutoryDueDate', 'notes', 'source',
    ])
  }
  return row
}

function getSchemaForKind(kind: FinanceImportKind): z.ZodTypeAny {
  if (kind === 'invoices') return CountryTaxInvoiceInputSchema
  if (kind === 'receipts') return CountryTaxReceiptInputSchema
  if (kind === 'employees') return CountryTaxEmployeeInputSchema
  return FinanceImportObligationRowSchema
}

function extractJsonRows(kind: FinanceImportKind, content: string): unknown[] {
  const parsed: unknown = JSON.parse(content)
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (Array.isArray(obj.rows)) return obj.rows
    if (Array.isArray(obj[kind])) return obj[kind]
  }
  throw new Error('JSON import must be an array or an object containing a "rows" array')
}

const formatZodIssues = (error: z.ZodError): string =>
  error.issues
    .map(i => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message))
    .join('; ')

export function importFinanceData(input: FinanceImportRequest): FinanceImportResult {
  const errors: FinanceImportRowError[] = []
  const extraColumnErrors = new Map<number, string>()
  let rawObjects: unknown[]
  const fromCsv = input.format === 'csv'

  try {
    if (fromCsv) {
      const matrix = parseCsvMatrix(input.content, input.delimiter)
      if (matrix.length === 0) {
        return { kind: input.kind, totalRows: 0, validCount: 0, errorCount: 0, rows: [], errors: [] }
      }
      const headers = matrix[0]!.map(h => h.trim())
      const seenHeaders = new Set<string>()
      const duplicateHeaders: string[] = []
      for (const header of headers) {
        if (!header) continue
        if (seenHeaders.has(header)) {
          if (!duplicateHeaders.includes(header)) duplicateHeaders.push(header)
        } else {
          seenHeaders.add(header)
        }
      }
      if (duplicateHeaders.length > 0) {
        return {
          kind: input.kind,
          totalRows: 0,
          validCount: 0,
          errorCount: 1,
          rows: [],
          errors: [{
            row: 1,
            message: `Duplicate CSV header(s): ${duplicateHeaders.join(', ')}`,
          }],
        }
      }
      rawObjects = matrix.slice(1).map((cells, idx) => {
        const rowNumber = idx + 1
        if (cells.length > headers.length) {
          extraColumnErrors.set(
            rowNumber,
            `Row has ${cells.length} columns but header defines ${headers.length}`,
          )
        }
        const record: Record<string, unknown> = {}
        for (let col = 0; col < headers.length; col += 1) {
          const key = headers[col]
          if (key) record[key] = cells[col] ?? ''
        }
        return record
      })
    } else {
      rawObjects = extractJsonRows(input.kind, input.content)
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to parse import payload'
    return {
      kind: input.kind,
      totalRows: 0,
      validCount: 0,
      errorCount: 1,
      rows: [],
      errors: [{ row: 1, message }],
    }
  }

  if (rawObjects.length > FINANCE_IMPORT_MAX_ROWS) {
    return {
      kind: input.kind,
      totalRows: rawObjects.length,
      validCount: 0,
      errorCount: 1,
      rows: [],
      errors: [{
        row: FINANCE_IMPORT_MAX_ROWS + 1,
        message: `Import exceeds maximum of ${FINANCE_IMPORT_MAX_ROWS} rows (received ${rawObjects.length})`,
      }],
    }
  }

  const schema = getSchemaForKind(input.kind)
  const validRows: (unknown | ImportObligationRow)[] = []

  for (let idx = 0; idx < rawObjects.length; idx += 1) {
    const rowNumber = idx + 1
    const extraColError = extraColumnErrors.get(rowNumber)
    if (extraColError) {
      errors.push({ row: rowNumber, message: extraColError })
      continue
    }
    const rawItem = rawObjects[idx]
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      errors.push({ row: rowNumber, message: 'Row must be an object' })
      continue
    }
    const parsed = schema.safeParse(
      normalizeRowForKind(input.kind, rawItem as Record<string, unknown>, fromCsv),
    )
    if (parsed.success) validRows.push(parsed.data)
    else errors.push({ row: rowNumber, message: formatZodIssues(parsed.error) })
  }

  return {
    kind: input.kind,
    totalRows: rawObjects.length,
    validCount: validRows.length,
    errorCount: errors.length,
    rows: validRows,
    errors,
  }
}

export type FinanceExportFile = {
  filename: string
  mimeType: string
  content: Buffer
  conformanceLevel?: CountryExportConformanceLevel
  dialectId?: string
  dialect?: string
}

export type ExportEntityDatasetOptions = {
  delimiter?: FinanceCsvDelimiter
  obligations?: readonly Record<string, unknown>[]
  identifiers?: CountryIdentifierInput
  dialectId?: string
}

const INVOICE_COLS = [
  'id', 'number', 'date', 'customerName', 'customerCountry', 'customerVatNumber',
  'netAmount', 'vatRatePercent', 'vatTreatment', 'currency', 'fxRateToFunctional', 'fxRateDate',
] as const

const RECEIPT_COLS = [
  'id', 'number', 'date', 'supplierName', 'supplierCountry', 'supplierVatNumber',
  'category', 'netAmount', 'vatRatePercent', 'vatDeductiblePercent', 'reverseCharge',
  'currency', 'fxRateToFunctional', 'fxRateDate',
] as const

const DEFAULT_OBLIGATION_COLS = [
  'obligationCode', 'periodKey', 'title', 'category', 'dueDate', 'authority', 'status',
] as const

const jsonFile = (filename: string, payload: unknown): FinanceExportFile => ({
  filename,
  mimeType: 'application/json; charset=utf-8',
  content: Buffer.from(JSON.stringify(payload, null, 2) + '\n', 'utf8'),
})

export function exportEntityDataset(
  handler: CountryFinanceHandler,
  request: CountryTaxCalculationRequest,
  kind: FinanceExportKind,
  format: FinanceExportFormat,
  options: ExportEntityDatasetOptions = {},
): FinanceExportFile {
  const delimiter = options.delimiter ?? ','
  const prefix = `${handler.countryCode.toLowerCase()}-${request.taxYear}`

  if (kind === 'statutory_dialect' || format === 'statutory') {
    const { artifacts } = handler.calculateTaxSuite(request, options.identifiers)
    const selected = options.dialectId
      ? artifacts.find(a => a.id === options.dialectId)
      : artifacts[0]
    if (!selected) {
      const detail = options.dialectId
        ? `Statutory export artifact "${options.dialectId}" was not produced for ${handler.countryCode}`
        : `No statutory export artifact was produced for ${handler.countryCode}`
      throw new Error(detail)
    }
    return {
      filename: selected.filename,
      mimeType: selected.mimeType,
      content: selected.content,
      conformanceLevel: selected.conformanceLevel,
      dialectId: selected.id,
      dialect: selected.dialect,
    }
  }

  if (kind === 'invoices') {
    const rows = request.invoices.map(inv => ({ ...inv }))
    if (format === 'json') return jsonFile(`${prefix}-invoices.json`, rows)
    return {
      filename: `${prefix}-invoices.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: exportFinanceDataToCsv(handler.countryCode === 'GB'
        ? [...INVOICE_COLS, 'gbVatAmount', 'gbVatDate', 'gbGoodsDispatchedFromNiToEu'] : INVOICE_COLS, rows, delimiter),
    }
  }

  if (kind === 'receipts') {
    const rows = request.receipts.map(rec => ({ ...rec }))
    if (format === 'json') return jsonFile(`${prefix}-receipts.json`, rows)
    return {
      filename: `${prefix}-receipts.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: exportFinanceDataToCsv(handler.countryCode === 'GB'
        ? [...RECEIPT_COLS, 'gbVatAmount', 'gbVatDate', 'gbPurchaseTreatment'] : RECEIPT_COLS, rows, delimiter),
    }
  }

  if (kind === 'obligations') {
    const rows = options.obligations ?? []
    if (format === 'json') return jsonFile(`${prefix}-obligations.json`, rows)
    const colSet = new Set<string>()
    for (const row of rows) for (const key of Object.keys(row)) colSet.add(key)
    const cols = colSet.size > 0 ? [...colSet] : DEFAULT_OBLIGATION_COLS
    return {
      filename: `${prefix}-obligations.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: exportFinanceDataToCsv(cols, rows, delimiter),
    }
  }

  const { result } = handler.calculateTaxSuite(request, options.identifiers)
  if (format === 'json') return jsonFile(`${prefix}-tax-summary.json`, result)
  const summaryRows: Record<string, unknown>[] = [
    { metric: 'outputVat', value: result.vat.outputVat, currency: result.currency },
    {
      metric: 'reverseChargeOutputVat',
      value: result.vat.reverseChargeOutputVat,
      currency: result.currency,
    },
    { metric: 'deductibleInputVat', value: result.vat.deductibleInputVat, currency: result.currency },
    { metric: 'netVatPayable', value: result.vat.netVatPayable, currency: result.currency },
    {
      metric: 'totalCorporateTax',
      value: result.corporateTax.totalCorporateTax,
      currency: result.currency,
    },
    { metric: 'totalGrossPayroll', value: result.payroll.totalGrossPayroll, currency: result.currency },
    {
      metric: 'totalEmployeeIncomeTax',
      value: result.payroll.totalEmployeeIncomeTax,
      currency: result.currency,
    },
    {
      metric: 'totalEmployeeNetPay',
      value: result.payroll.totalEmployeeNetPay,
      currency: result.currency,
    },
    { metric: 'totalEmployerCost', value: result.payroll.totalEmployerCost, currency: result.currency },
    {
      metric: 'dividendTaxWithheld',
      value: result.personalAndDistribution.dividendTaxWithheld,
      currency: result.currency,
    },
  ]
  return {
    filename: `${prefix}-tax-summary.csv`,
    mimeType: 'text/csv; charset=utf-8',
    content: exportFinanceDataToCsv(['metric', 'value', 'currency'], summaryRows, delimiter),
  }
}
