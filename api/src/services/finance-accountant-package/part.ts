import { cashCsvText } from '../finance-cash-reports/csv-text.js'

const numeric = new Set(['amount', 'periodOpening', 'opening', 'balance', 'closingAmount', 'net', 'tax', 'gross',
  'outstanding', 'credits', 'payments', 'reportAmount', 'rate',
  'periodDebit', 'periodCredit', 'closingDebit', 'closingCredit'])
const cell = (key: string, value: unknown) => {
  const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value)
  const safe = numeric.has(key) && /^-?\d+(\.\d+)?$/.test(text) ? text : cashCsvText(text)
  return '"' + safe.replace(/"/g, '""') + '"'
}

export function renderAccountantPart(part: { fields: readonly string[]; format: 'json' | 'csv' },
  rows: Record<string, unknown>[]) {
  const records = rows.map(row => Object.fromEntries(part.fields.map(key => [key, row[key] ?? null])))
  if (part.format === 'json') return Buffer.from(JSON.stringify(records, null, 2) + '\n')
  const lines = records.map(row => part.fields.map(key => cell(key, row[key])).join(','))
  return Buffer.from('\ufeff' + [part.fields.join(','), ...lines].join('\r\n') + '\r\n')
}
