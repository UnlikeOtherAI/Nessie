import type { FinanceCsvDelimiter } from '@nessie/schemas/finance-cfo-sandbox'

const SIGNED_DECIMAL_RE = /^-\d+(?:[.,]\d+)?$/

/**
 * Neutralize spreadsheet formula injection in a CSV cell value.
 * Prefixes `'` when a string starts with `=`, `+`, `@`, `\t`, `\r`, or `-`
 * followed by non-numeric text (preserving pure signed numeric literals).
 */
function stringifyCsvValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map(item => {
        if (item === null || item === undefined) return ''
        return typeof item === 'object' ? JSON.stringify(item) : String(item)
      })
      .join('|')
  }
  return typeof value === 'string' ? value : JSON.stringify(value)
}

export function neutralizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : ''
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  const raw = stringifyCsvValue(value)
  if (raw.length === 0) return ''
  const first = raw[0]
  if (first === '\t' || first === '\r' || first === '=' || first === '+' || first === '@') {
    return `'${raw}`
  }
  if (first === '-' && !SIGNED_DECIMAL_RE.test(raw)) {
    return `'${raw}`
  }
  const trimmed = raw.trimStart()
  if (trimmed.length > 0 && trimmed !== raw) {
    const tf = trimmed[0]
    if (tf === '=' || tf === '+' || tf === '@') return `'${raw}`
    if (tf === '-' && !SIGNED_DECIMAL_RE.test(trimmed)) return `'${raw}`
  }
  return raw
}

function quoteCsvCell(cell: string, delimiter: FinanceCsvDelimiter): string {
  if (cell.includes(delimiter) || cell.includes('"') || cell.includes('\n') || cell.includes('\r')) {
    return `"${cell.replaceAll('"', '""')}"`
  }
  return cell
}

export function exportFinanceDataToCsv(
  columns: readonly string[],
  rows: readonly Record<string, unknown>[],
  delimiter: FinanceCsvDelimiter = ',',
): Buffer {
  const header = columns.map(col => quoteCsvCell(neutralizeCsvCell(col), delimiter)).join(delimiter)
  const lines = rows.map(row =>
    columns.map(col => quoteCsvCell(neutralizeCsvCell(row[col]), delimiter)).join(delimiter),
  )
  return Buffer.from([header, ...lines].join('\r\n') + '\r\n', 'utf8')
}

function detectDelimiter(content: string): FinanceCsvDelimiter {
  const firstLine = content.split(/\r?\n/, 1)[0] ?? ''
  const counts: Record<FinanceCsvDelimiter, number> = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i]
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i += 1
      else inQuotes = !inQuotes
    } else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) {
      counts[ch] += 1
    }
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';'
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t'
  return ','
}

/**
 * RFC-4180 compliant CSV parser handling quoted fields, `""` escapes,
 * embedded newlines, CRLF/LF/CR endings, and `,` / `;` / `\t` delimiters.
 */
export function parseCsvMatrix(content: string, delimiter?: FinanceCsvDelimiter): string[][] {
  const cleaned = content.startsWith('\ufeff') ? content.slice(1) : content
  if (cleaned.length === 0) return []
  const sep = delimiter ?? detectDelimiter(cleaned)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let i = 0

  while (i < cleaned.length) {
    const ch = cleaned[i]
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"'
          i += 2
        } else {
          inQuotes = false
          i += 1
        }
      } else {
        cell += ch
        i += 1
      }
      continue
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true
      i += 1
    } else if (ch === sep) {
      row.push(cell)
      cell = ''
      i += 1
    } else if (ch === '\r' || ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i += ch === '\r' && cleaned[i + 1] === '\n' ? 2 : 1
    } else {
      cell += ch
      i += 1
    }
  }
  if (inQuotes) throw new Error('Malformed CSV: unterminated quoted field')
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter(r => r.some(value => value.trim().length > 0))
}
