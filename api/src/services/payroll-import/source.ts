import { createHash } from 'node:crypto'
import { parseCsv } from '@nessie/spreadsheet/csv-parser'
import type { ImportSource } from '@nessie/schemas/payroll-import'
import { parseCustomerImportWorkbook } from '../comms/customer-import/parser.js'
import { invalid } from '../finance-payroll/records.js'

export async function readTable(source: ImportSource) {
  const bytes = Buffer.from(source.bytes, 'base64')
  if (!bytes.length || bytes.length > 262144 || bytes.toString('base64') !== source.bytes) return invalid()
  const hash = createHash('sha256').update(bytes).digest('hex')
  let table: string[][]
  try {
    if (/\.xlsx$/i.test(source.name)) {
      const sheets = await parseCustomerImportWorkbook(bytes, source.name, true)
      if (sheets.length !== 1 || sheets[0]!.rows.some(row => row.issues.length)) return invalid()
      table = sheets[0]!.rows.map(row => row.values.map(value => String(value ?? '')))
    } else {
      if (!/\.(csv|tsv)$/i.test(source.name)) return invalid()
      table = parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { strict: true })
    }
  } catch { return invalid() }
  const [columns, ...rows] = table
  if (!columns?.length || columns.length > 32 || !rows.length || rows.length > 200
    || columns.some(c => !c.trim() || c.length > 120 || /[\p{Cc}\p{Cf}]/u.test(c))
    || rows.some(r => r.length > columns.length || r.some(c => c.length > 250 || /\u0000/u.test(c)))) return invalid()
  return { hash, columns, rows: rows.map(r => columns.map((_, i) => r[i] ?? '')) }
}
export type Table = Awaited<ReturnType<typeof readTable>>
