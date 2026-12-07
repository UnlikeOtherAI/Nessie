import { parseCsv } from '@nessie/spreadsheet/csv-parser'
import { FINANCE_RECEIPT_MAX_BYTES, FinanceCashCommandSchema, FinanceReceiptMimeSchema, type FinanceCashCommand,
  type FinanceCashReceiptDetail, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashScheduleRecurrenceValues, type CashAction, type CashValues } from './form'

export type ReceiptFileError = 'chooseFile' | 'empty' | 'oversized' | 'unsupported'

function receiptMime(file: File) {
  const extension = file.name.split('.').pop()?.toLowerCase()
  const fromName = extension === 'pdf' ? 'application/pdf' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg'
    : extension === 'png' ? 'image/png' : undefined
  return FinanceReceiptMimeSchema.safeParse(file.type || fromName)
}

export function receiptFileError(file?: File): ReceiptFileError | undefined {
  if (!file) return 'chooseFile'
  if (!file.size) return 'empty'
  if (file.size > FINANCE_RECEIPT_MAX_BYTES) return 'oversized'
  if (!receiptMime(file).success) return 'unsupported'
}

export class InvalidReceiptFile extends Error {
  constructor(readonly reason: ReceiptFileError) {
    super('receiptFile')
  }
}

export async function receiptOriginal(file?: File) {
  const problem = receiptFileError(file)
  if (problem || !file) throw new InvalidReceiptFile(problem ?? 'chooseFile')
  const mime = FinanceReceiptMimeSchema.parse(receiptMime(file).data)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const signature = mime === 'application/pdf' ? [37, 80, 68, 70, 45] : mime === 'image/png'
    ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]
  if (!signature.every((byte, index) => bytes[index] === byte)) throw new InvalidReceiptFile('unsupported')
  const parts: string[] = []
  for (let start = 0; start < bytes.length; start += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(start, start + 8192)))
  }
  return { filename: file.name, mime, original: btoa(parts.join('')) }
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
export async function cashCommand(action: CashAction, v: CashValues, selection?: FinanceCashRow, file?: File,
  receipt?: FinanceCashReceiptDetail): Promise<FinanceCashCommand> {
  const { name, amount, description, currency, date, account: accountId } = v
  const entry = { accountId, amount, description, date }
  const receiptId = receipt?.id
  const expectedRevision = receipt?.revision
  const receiptFacts = { label: description, money: { amount, currency }, date,
    ...(v.merchant !== undefined && { merchant: v.merchant.trim() || null }),
    ...(v.vatAmount !== undefined && { vatAmount: v.vatAmount.trim() || null }),
    supplierId: v.supplier || null, receiptNumber: v.receiptNumber ?? '' }
  const scheduleFence = { scheduleId: selection?.id, expectedDate: selection?.nextDate,
    expectedRevision: selection?.schedule?.revision }
  const recurrence = cashScheduleRecurrenceValues(v)
  const terms = { receivedAmount: v.receivedAmount || undefined, feeAmount: v.feeAmount || undefined }
  const template = { name, kind: v.templateKind, description, accountId, amount: amount || undefined,
    destinationId: v.templateKind === 'transfer' ? v.destination : undefined,
    supplierId: v.templateKind === 'transfer' ? undefined : v.supplier || undefined,
    categoryId: v.templateKind === 'transfer' ? undefined : v.category || undefined }
  const templateFence = { templateId: selection?.id, expectedRevision: selection?.template?.revision }
  let command: unknown
  switch (action) {
    case 'account': command = { action, name, date, opening: { amount: v.opening, currency } }; break
    case 'renameAccount': command = { action, accountId: selection?.id, name, expectedName: selection?.title }; break
    case 'archiveAccount': case 'reactivateAccount': command = { action, accountId: selection?.id }; break
    case 'reverseEntry': command = { action, entryId: selection?.id, date, description }; break
    case 'entry': command = { action, ...entry, supplierId: v.supplier || null, receiptId: v.receipt || null, categoryId: v.category || undefined }; break
    case 'transfer': command = { action, ...entry, destinationId: v.destination, ...terms }; break
    case 'createTemplate': command = { action, ...template }; break
    case 'editTemplate': command = { action, ...template, ...templateFence }; break
    case 'archiveTemplate': command = { action, ...templateFence }; break
    case 'supplier': command = { action, name, reference: v.reference ?? '' }; break
    case 'receipt': command = { action, ...receiptFacts, ...await receiptOriginal(file) }; break
    case 'editReceipt': command = { action, receiptId, expectedRevision, ...receiptFacts }; break
    case 'postReceipt': command = { action, receiptId, expectedRevision, date, accountId }; break
    case 'voidReceipt': command = { action, receiptId, expectedRevision, reason: v.reason, date: receipt?.movement ? date : undefined }; break
    case 'import': command = { action, accountId, lines: statementRows(v.statement ?? '') }; break
    case 'schedule':
      if (v.scheduleKind === 'transfer' && !v.destination) throw new Error('invalid')
      command = { action, ...entry, ...recurrence,
      ...(v.scheduleKind === 'transfer' && { destinationId: v.destination, ...terms }) }; break
    case 'editSchedule': command = { action, ...scheduleFence, date, amount, description, ...recurrence, ...(selection?.destinationId && terms) }; break
    case 'postScheduled': command = { action, ...scheduleFence, correction: { amount, description,
      ...(selection?.destinationId && { ...terms, feeAmount: v.feeAmount || null }) } }; break
    case 'resumeSchedule': command = { action, ...scheduleFence, missed: v.missed }; break
    case 'pauseSchedule': case 'skipSchedule': case 'stopSchedule': command = { action, ...scheduleFence }; break
    case 'preferences': command = { action, currency: currency || null }; break
  }
  return FinanceCashCommandSchema.parse(command)
}
