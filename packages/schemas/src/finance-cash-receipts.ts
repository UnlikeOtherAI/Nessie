import { z } from 'zod'
import { FinanceMoneySchema, FinanceNonnegativeAmountSchema, FinancePercentageSchema, FinanceQuantitySchema,
  FinanceUnitPriceSchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const revision = z.number().int().positive().max(2147483647)
const receiptNumber = z.string().trim().max(120)

export const FINANCE_RECEIPT_MAX_BYTES = 5 * 1024 * 1024
export const FINANCE_CASH_RECEIPT_DETAIL_HEADER = 'x-nessie-finance-receipt-detail'
export const FINANCE_CASH_RECEIPT_DETAIL_VERSION = '2'
export const FinanceReceiptMimeSchema = z.enum(['application/pdf', 'image/jpeg', 'image/png'])
export const FinanceCashReceiptStatusSchema = z.enum(['unposted', 'posted', 'voided'])

const details = z.object({
  label,
  date,
  money: FinanceMoneySchema,
  supplierId: id.nullable(),
  receiptNumber: receiptNumber.optional(),
})

export const FINANCE_RECEIPT_LINE_LIMIT = 25
export const FinanceReceiptTaxTreatmentSchema = z.enum(['standard', 'zero', 'exempt', 'reverse', 'unknown'])
export const FinanceReceiptPriceBasisSchema = z.enum(['exclusive', 'inclusive'])
const legacyLineInput = z.object({
  description: label, quantity: FinanceQuantitySchema, unitPrice: FinanceUnitPriceSchema,
  treatment: FinanceReceiptTaxTreatmentSchema, rate: FinancePercentageSchema.nullable(),
}).strict()
const lineInput = legacyLineInput.extend({
  priceBasis: FinanceReceiptPriceBasisSchema.optional(),
})
export type FinanceCashReceiptLineInput = z.infer<typeof lineInput>
const linesInput = z.array(lineInput).max(FINANCE_RECEIPT_LINE_LIMIT).refine(lines => lines.every(line =>
  line.treatment === 'standard' ? Boolean(line.rate && /[1-9]/.test(line.rate))
    : line.rate === null && line.priceBasis !== 'inclusive'))
const calculatedLine = { netAmount: FinanceNonnegativeAmountSchema, grossAmount: FinanceNonnegativeAmountSchema }
const legacyLineEvidence = z.object({
  total: FinanceNonnegativeAmountSchema.nullable(),
  rows: z.array(legacyLineInput.extend(calculatedLine)).max(FINANCE_RECEIPT_LINE_LIMIT),
}).strict()
const lineEvidence = legacyLineEvidence.extend({
  rows: z.array(lineInput.extend({
    ...calculatedLine, taxAmount: FinanceNonnegativeAmountSchema.optional(),
  })).max(FINANCE_RECEIPT_LINE_LIMIT),
})
export const FinanceCashReceiptLineEvidenceSchema = lineEvidence
export const FinanceCashDuplicateReceiptSchema = z.object({ organizationId: id, teamId: id, receiptId: id }).strict()

export const cashReceiptCommands = [
  details.extend({ action: z.literal('receipt'), filename: label, mime: FinanceReceiptMimeSchema,
    original: z.string().min(4).max(4 * Math.ceil(FINANCE_RECEIPT_MAX_BYTES / 3)) }).strict(),
  details.extend({ action: z.literal('editReceipt'), receiptId: id, expectedRevision: revision }).strict(),
  z.object({ action: z.literal('postReceipt'), receiptId: id, expectedRevision: revision, accountId: id, date }).strict(),
  z.object({ action: z.literal('setReceiptLines'), receiptId: id, expectedRevision: revision, lines: linesInput }).strict(),
  z.object({ action: z.literal('matchReceipt'), receiptId: id, expectedRevision: revision, entryId: id }).strict(),
  z.object({ action: z.literal('detachReceipt'), receiptId: id, expectedRevision: revision, entryId: id,
    reason: z.string().trim().min(1).max(500) }).strict(),
  z.object({ action: z.literal('voidReceipt'), receiptId: id, expectedRevision: revision,
    reason: z.string().trim().min(1).max(500), date: date.optional() }).strict(),
] as const

const snapshot = details.extend({ receiptNumber, supplier: z.string().nullable() }).strict()
const link = z.object({ id, title: z.string(), account: z.string(), date }).strict()
export type FinanceCashReceiptLink = z.infer<typeof link>
export const FINANCE_RECEIPT_MATCH_PAGE_SIZE = 15
export const FinanceCashReceiptMatchPageSchema = z.object({
  organizationId: id, teamId: id, source: z.enum(['receipt', 'entry']), sourceId: id,
  page: z.number().int().positive(), hasNext: z.boolean(),
  candidates: z.array(link.extend({ supplier: z.string().nullable(), receiptRevision: revision }).strict())
    .max(FINANCE_RECEIPT_MATCH_PAGE_SIZE),
}).strict()
export type FinanceCashReceiptMatchPage = z.infer<typeof FinanceCashReceiptMatchPageSchema>
const movement = z.object({ id, account: z.string(), date, matched: z.boolean(),
  existing: z.boolean().optional(), locked: z.boolean().optional(),
  reversal: z.object({ id, date }).strict().nullable() }).strict()
const commonEvent = z.object({ revision, recordedAt: z.string().datetime() })
const receiptHistory = <Evidence extends z.ZodType>(evidence: Evidence) => z.array(z.discriminatedUnion('kind', [
  commonEvent.extend({ kind: z.literal('saved') }).strict(),
  commonEvent.extend({ kind: z.literal('edited'), previous: snapshot }).strict(),
  commonEvent.extend({ kind: z.literal('posted') }).strict(),
  commonEvent.extend({ kind: z.literal('lines'), previous: evidence }).strict(),
  commonEvent.extend({ kind: z.literal('matched'), movement: link }).strict(),
  commonEvent.extend({ kind: z.literal('detached'), movement: link, reason: z.string().min(1).max(500) }).strict(),
  commonEvent.extend({ kind: z.literal('voided'), reason: z.string().min(1).max(500) }).strict(),
])).max(25)

export const FinanceCashReceiptLegacyDetailSchema = z.object({
  organizationId: id, teamId: id, id, write: z.boolean(), revision,
  ...snapshot.shape,
  link: z.boolean().optional(),
  lines: legacyLineEvidence.optional(),
  filename: label,
  status: FinanceCashReceiptStatusSchema,
  movement: movement.nullable(),
  payableBill: z.object({ id, supplierId: id }).strict().optional(),
  historyPage: z.number().int().positive(),
  historyTotal: z.number().int().nonnegative(),
  history: receiptHistory(legacyLineEvidence),
}).strict()

export const FinanceCashReceiptDetailSchema = FinanceCashReceiptLegacyDetailSchema.extend({
  contractVersion: z.literal(2).optional(),
  originalMime: FinanceReceiptMimeSchema.optional(),
  lines: lineEvidence.optional(),
  history: receiptHistory(lineEvidence),
})
export type FinanceCashReceiptDetail = z.infer<typeof FinanceCashReceiptDetailSchema>
export type FinanceCashReceiptSnapshot = z.infer<typeof snapshot>
export const FINANCE_RECEIPT_HISTORY_PAGE_SIZE = 25
