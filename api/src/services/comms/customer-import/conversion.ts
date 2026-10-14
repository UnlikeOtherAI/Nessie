import { createHash } from 'node:crypto'
import { z } from 'zod'
import { importPropertyTakesSeveralColumns, type CommsCustomerImportMapping, type CommsCustomerImportProperty,
  type CommsCustomerImportRow } from '@nessie/schemas'
import { normaliseCrmPhone } from '../contacts/normalise.js'
import { CustomerImportError } from './errors.js'
import type { CustomerImportSourceRow } from './parser.js'

const empty = (value: unknown): boolean => value === null || value === undefined || value === ''
const blank = (value: unknown): boolean => empty(value) || (typeof value === 'string' && !value.trim())
const customProperty = (key: string, label: string): CommsCustomerImportProperty => ({
  key, label, type: 'text', providerType: 'text', writable: true, required: false, hasDefault: false,
  multi: false, identity: null, isName: false, maxLength: 4000, options: [],
})
export const importMappingHash = (mappings: CommsCustomerImportMapping[]): string =>
  createHash('sha256').update(JSON.stringify(mappings.slice().sort((a, b) => a.column - b.column))).digest('hex')

/** A name split over several columns is one value: its parts, joined in column order. */
const joinsColumns = (property: CommsCustomerImportProperty): boolean =>
  importPropertyTakesSeveralColumns(property) && !property.multi

/** Structural mapping validation never guesses a heading's meaning. */
export const checkImportMapping = (
  mappings: CommsCustomerImportMapping[], properties: CommsCustomerImportProperty[], columns: number,
  provider: 'deepcrm' | 'hubspot',
): void => {
  const seenColumns = new Set<number>(), seenProperties = new Set<string>()
  for (const mapping of mappings) {
    if (mapping.column >= columns || seenColumns.has(mapping.column)) {
      throw new CustomerImportError(400, 'INVALID_MAPPING', 'Each original source column must have one mapping.')
    }
    seenColumns.add(mapping.column)
    if (mapping.destination.kind === 'ignore') continue
    const { key } = mapping.destination
    const existing = properties.find((property) => property.key === key)
    if (seenProperties.has(key) && !(mapping.destination.kind === 'existing' && existing && joinsColumns(existing))) {
      throw new CustomerImportError(400, 'DUPLICATE_MAPPING', 'Map each CRM property only once.')
    }
    seenProperties.add(key)
    if (mapping.destination.kind === 'new') {
      if (existing) throw new CustomerImportError(400, 'PROPERTY_EXISTS', 'Choose the existing property rather than creating it again.')
      if (provider === 'deepcrm' && mapping.destination.label.length > 120) {
        throw new CustomerImportError(400, 'INVALID_PROPERTY_LABEL', 'DeepCRM property labels allow at most 120 characters.')
      }
    } else if (!existing || !existing.writable || existing.type === 'unsupported') {
      throw new CustomerImportError(400, 'PROPERTY_NOT_WRITABLE', 'Choose a supported writable CRM property.')
    }
  }
  if (seenColumns.size !== columns) throw new CustomerImportError(400, 'INVALID_MAPPING', 'Map or ignore every source column.')
  for (const property of properties) {
    if ((property.isName || (property.writable && property.required && !property.hasDefault))
      && !seenProperties.has(property.key)) {
      throw new CustomerImportError(400, 'REQUIRED_MAPPING', `Map the required property: ${property.label}.`)
    }
  }
}

class ConversionIssue extends Error {
  constructor(readonly code: string, readonly propertyKey: string, message: string) { super(message) }
}
const issue = (property: CommsCustomerImportProperty, code: string, message: string): never => {
  throw new ConversionIssue(code, property.key, message)
}
const realDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  return month! >= 1 && month! <= 12 && day! >= 1 && day! <= new Date(Date.UTC(year!, month!, 0)).getUTCDate()
}
const singleValue = (value: unknown, property: CommsCustomerImportProperty): unknown => {
  const text = typeof value === 'string' ? value.trim() : String(value)
  switch (property.type) {
    case 'text':
      if (text.length > (property.maxLength ?? 4000)) return issue(property, 'TEXT_TOO_LONG', 'The value exceeds this property’s length limit.')
      return text
    case 'personal_name':
      if (!text || text.length > 250) return issue(property, 'INVALID_NAME', 'Provide a nonempty name of at most 250 characters.')
      return { full: text }
    case 'email':
      if (!z.string().email().safeParse(text).success) return issue(property, 'INVALID_EMAIL', 'Provide a valid email address.')
      return text.toLowerCase()
    case 'phone': {
      const phone = normaliseCrmPhone(text)
      if (!phone) return issue(property, 'INVALID_PHONE', 'Provide an international phone number with its country code.')
      return phone
    }
    case 'number': {
      if (typeof value === 'boolean' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
        return issue(property, 'INVALID_NUMBER', 'Provide a finite number with a decimal point and no grouping separators.')
      }
      const number = Number(text)
      if (!Number.isFinite(number) || (property.min !== undefined && number < property.min)
        || (property.max !== undefined && number > property.max)) return issue(property, 'INVALID_NUMBER', 'The number is outside this property’s limits.')
      return number
    }
    case 'date': {
      const date = /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/.test(text) ? text.slice(0, 10) : text
      if (!realDate(date)) return issue(property, 'INVALID_DATE', 'Provide a real date in YYYY-MM-DD form.')
      return date
    }
    case 'datetime': {
      const millis = Date.parse(text)
      if (!realDate(text.slice(0, 10)) || !z.string().datetime({ offset: true }).safeParse(text).success
        || !Number.isFinite(millis)) {
        return issue(property, 'INVALID_DATETIME', 'Provide an ISO timestamp with Z or an explicit offset.')
      }
      return new Date(millis).toISOString()
    }
    case 'boolean':
      if (value === true || value === 1 || text === 'true' || text === '1') return true
      if (value === false || value === 0 || text === 'false' || text === '0') return false
      return issue(property, 'INVALID_BOOLEAN', 'Use true, false, 1 or 0 for a boolean property.')
    case 'enum': {
      const direct = property.options.find((option) => option.value === text)
      if (direct) return direct.value
      const labels = property.options.filter((option) => option.label === text)
      if (labels.length === 1) return labels[0]!.value
      return issue(property, 'INVALID_OPTION', 'Choose a current option value or its exact unique label.')
    }
    default: return issue(property, 'UNSUPPORTED_TYPE', 'This property type is unsupported by the importer.')
  }
}

export type ConvertedImportRow = {
  values: Record<string, unknown>; identities: Array<{ kind: 'email' | 'phone'; value: string }>
}
/** Used verbatim by dry run and writes. Only shape/value syntax is deterministic. */
export const convertImportRow = (input: {
  row: CustomerImportSourceRow; mappings: CommsCustomerImportMapping[]; properties: CommsCustomerImportProperty[];
}): ConvertedImportRow | CommsCustomerImportRow => {
  const values: Record<string, unknown> = {}, identities: ConvertedImportRow['identities'] = []
  // The parts of each joined property, by column, whatever order the mappings arrive in.
  const joined = new Map<string, {
    property: CommsCustomerImportProperty; parts: Array<{ column: number; text: string }>
  }>()
  try {
    for (const mapping of input.mappings) {
      if (mapping.destination.kind === 'ignore') continue
      const destination = mapping.destination
      const property = destination.kind === 'new' ? customProperty(destination.key, destination.label)
        : input.properties.find((property) => property.key === destination.key)
      if (!property) throw new CustomerImportError(409, 'SCHEMA_CHANGED', 'The CRM property schema changed. Review the mapping again.')
      const cellIssue = input.row.issues.find((entry) => entry.column === mapping.column)
      if (cellIssue) issue(property, cellIssue.code, cellIssue.code === 'UNCACHED_FORMULA'
        ? 'The formula has no verifiable saved cached value; export plain values, save as XLSX, or ignore this column.'
        : 'The source cell contains a spreadsheet error.')
      const raw = input.row.values[mapping.column]
      if (destination.kind === 'existing' && joinsColumns(property)) {
        const entry = joined.get(property.key) ?? { property, parts: [] }
        if (!blank(raw)) entry.parts.push({ column: mapping.column, text: String(raw).trim() })
        joined.set(property.key, entry)
        // Keep the property's place among the values: the write arguments of a
        // one-column name stay byte-identical to what they were before joining.
        if (!(property.key in values)) values[property.key] = undefined
        continue
      }
      if (blank(raw)) {
        if (property.isName || (property.required && !property.hasDefault)) issue(property, 'REQUIRED_VALUE', 'The required property is empty.')
        continue
      }
      const parts = property.multi && typeof raw === 'string' ? raw.split(';').map((part) => part.trim()).filter(Boolean) : [raw]
      if (parts.length > 100 || !parts.length) issue(property, 'INVALID_MULTI_VALUE', 'Use at most 100 nonempty values separated by semicolons.')
      const converted = parts.map((part) => singleValue(part, property))
      values[property.key] = property.multi ? converted : converted[0]
      if (property.identity) {
        for (const value of converted) identities.push({ kind: property.identity, value: String(value) })
      }
    }
    for (const { property, parts } of joined.values()) {
      if (parts.length === 0) {
        if (property.isName || (property.required && !property.hasDefault)) issue(property, 'REQUIRED_VALUE', 'The required property is empty.')
        delete values[property.key]
        continue
      }
      const full = parts.sort((a, b) => a.column - b.column).map((part) => part.text).join(' ')
      values[property.key] = singleValue(full, property)
    }
    if (identities.length > 10) {
      const property = input.properties.find((property) => property.identity)
      if (property) issue(property, 'IDENTITY_LIMIT', 'Use at most 10 email and phone identity values per row.')
    }
    return { values, identities }
  } catch (error) {
    if (!(error instanceof ConversionIssue)) throw error
    return { ordinal: input.row.ordinal, outcome: 'invalid', code: error.code, reason: error.message,
      propertyKey: error.propertyKey, recordKey: null, retryEligible: false }
  }
}

/** Duplicate identities are determined in source order, independent of page boundaries. */
export const convertImportRows = (input: {
  rows: CustomerImportSourceRow[]; mappings: CommsCustomerImportMapping[]; properties: CommsCustomerImportProperty[];
}): Map<number, ConvertedImportRow | CommsCustomerImportRow> => {
  const seen = new Set<string>()
  type ConvertedEntry = [number, ConvertedImportRow | CommsCustomerImportRow]
  return new Map<number, ConvertedImportRow | CommsCustomerImportRow>(input.rows.map((row): ConvertedEntry => {
    const converted = convertImportRow({ ...input, row })
    if (!('values' in converted)) return [row.ordinal, converted]
    const keys = converted.identities.map((identity) => `${identity.kind}:${identity.value}`)
    if (keys.some((key) => seen.has(key))) return [row.ordinal, {
      ordinal: row.ordinal, outcome: 'skipped' as const, code: 'FILE_DUPLICATE', reason: 'An earlier row has the same identity.',
      propertyKey: null, recordKey: null, retryEligible: false,
    }]
    for (const key of keys) seen.add(key)
    return [row.ordinal, converted]
  }))
}
