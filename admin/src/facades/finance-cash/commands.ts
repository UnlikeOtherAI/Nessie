import { parseCsv } from '@nessie/spreadsheet/csv-parser'
import { FINANCE_RECEIPT_MAX_BYTES, FinanceCashCommandSchema, type FinanceCashCommand,
  type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashScheduleRecurrenceValues, type CashAction, type CashValues } from './form'

async function original(file?: File) {
  if (!file || !file.size || file.size > FINANCE_RECEIPT_MAX_BYTES) throw new Error('invalid')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const parts: string[] = []
  for (let start = 0; start < bytes.length; start += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(start, start + 8192)))
  }
  return { filename: file.name, mime: file.type, original: btoa(parts.join('')) }
}
export function statementRows(value: string) {
  const [header = [], ...rows] = parseCsv(value)
  if (header.map(h => h.trim().toLowerCase()).join('|') !== 'reference|date|description|amount'
    || !rows.length || rows.length > 1000) throw new Error('invalid')
  return rows.map(cells => {
    if (cells.length !== 4) throw new Error('invalid')
    return { externalId: cells[0], date: cells[1], description: cells[2], amount: cells[3] }
  })
}
export async function cashCommand(action: CashAction, v: CashValues, selection?: FinanceCashRow, file?: File)
  : Promise<FinanceCashCommand> {
  const { name, amount, description, currency, date, account: accountId } = v
  const entry = { accountId, amount, description, date }
  const scheduleFence = { scheduleId: selection?.id, expectedDate: selection?.nextDate,
    expectedRevision: selection?.schedule?.revision }
  const recurrence = cashScheduleRecurrenceValues(v)
  let command: unknown
  switch (action) {
    case 'account': command = { action, name, date, opening: { amount: v.opening, currency } }; break
    case 'entry': command = { action, ...entry, supplierId: v.supplier || null, receiptId: v.receipt || null }; break
    case 'transfer': command = { action, ...entry, destinationId: v.destination }; break
    case 'supplier': command = { action, name, reference: v.reference ?? '' }; break
    case 'receipt': command = { action, label: description, money: { amount, currency }, date,
      supplierId: v.supplier || null, ...await original(file) }; break
    case 'import': command = { action, accountId, lines: statementRows(v.statement ?? '') }; break
    case 'match': command = { action, lineId: selection?.id, expectedEntryId: selection?.entryId ?? null,
      entryId: selection?.entryId ? null : v.entry }; break
    case 'schedule': command = { action, ...entry, ...recurrence }; break
    case 'editSchedule': command = { action, ...scheduleFence, date, amount, description, ...recurrence }; break
    case 'postScheduled': command = { action, ...scheduleFence, correction: { amount, description } }; break
    case 'resumeSchedule': command = { action, ...scheduleFence, missed: v.missed }; break
    case 'pauseSchedule': case 'skipSchedule': case 'stopSchedule': command = { action, ...scheduleFence }; break
    case 'preferences': command = { action, currency: currency || null }; break
  }
  return FinanceCashCommandSchema.parse(command)
}
