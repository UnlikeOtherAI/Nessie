import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { FinanceMoneySchema, FinanceNonnegativeAmountSchema, FinancePercentageSchema, FinanceQuantitySchema,
  FinanceUnitPriceSchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const revision = z.number().int().positive().max(2147483647)
const receiptNumber = z.string().trim().max(120)

export const FINANCE_RECEIPT_MAX_BYTES = 5 * 1024 * 1024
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
const lineInput = z.object({
  description: label, quantity: FinanceQuantitySchema, unitPrice: FinanceUnitPriceSchema,
  treatment: FinanceReceiptTaxTreatmentSchema, rate: FinancePercentageSchema.nullable(),
}).strict()
export type FinanceCashReceiptLineInput = z.infer<typeof lineInput>
const linesInput = z.array(lineInput).max(FINANCE_RECEIPT_LINE_LIMIT).refine(lines => lines.every(line =>
  line.treatment === 'standard' ? Boolean(line.rate && /[1-9]/.test(line.rate)) : line.rate === null))
const lineEvidence = z.object({
  total: FinanceNonnegativeAmountSchema.nullable(),
  rows: z.array(lineInput.extend({
    netAmount: FinanceNonnegativeAmountSchema, grossAmount: FinanceNonnegativeAmountSchema,
  }).strict()).max(FINANCE_RECEIPT_LINE_LIMIT),
}).strict()
export const FinanceCashReceiptLineEvidenceSchema = lineEvidence
export const FinanceCashDuplicateReceiptSchema = z.object({ organizationId: id, teamId: id, receiptId: id }).strict()

export const FinanceCashPostReceiptSchema = z.object({ action: z.literal('postReceipt'), receiptId: id,
  expectedRevision: revision, accountId: id, date }).strict()

export const FinanceCashReceiptPostingReviewSchema = z.object({ receiptId: id, revision, label,
  money: FinanceMoneySchema, originalSha256: z.string().regex(/^[0-9a-f]{64}$/), accountId: id,
  accountName: label, date }).strict()

export const FinanceCashReceiptProposalSchema = z.object({ id, key: id, organizationId: id, teamId: id, approverId: id,
  operation: z.literal(APPROVAL_ACTIONS.financeCashPostReceipt),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
  expiresAt: z.string().datetime(), review: FinanceCashReceiptPostingReviewSchema,
  intentHash: z.string().regex(/^[0-9a-f]{64}$/),
  receipt: z.object({ key: id, resultId: id, entryId: id }).strict().nullable(),
}).strict()
export type FinanceCashReceiptProposal = z.infer<typeof FinanceCashReceiptProposalSchema>

export const cashReceiptCommands = [
  details.extend({ action: z.literal('receipt'), filename: label, mime: FinanceReceiptMimeSchema,
    original: z.string().min(4).max(4 * Math.ceil(FINANCE_RECEIPT_MAX_BYTES / 3)) }).strict(),
  details.extend({ action: z.literal('editReceipt'), receiptId: id, expectedRevision: revision }).strict(),
  FinanceCashPostReceiptSchema,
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
const commonEvent = z.object({ revision, recordedAt: z.string().datetime(),
  actorId: id.nullable().optional(), actorName: z.string().optional() })
export const FinanceCashReceiptDetailSchema = z.object({
  organizationId: id, teamId: id, id, write: z.boolean(), revision,
  post: z.boolean().optional(), void: z.boolean().optional(),
  ...snapshot.shape,
  link: z.boolean().optional(),
  lines: lineEvidence.optional(),
  filename: label,
  status: FinanceCashReceiptStatusSchema,
  movement: movement.nullable(),
  payableBill: z.object({ id, supplierId: id }).strict().optional(),
  historyPage: z.number().int().positive(),
  historyTotal: z.number().int().nonnegative(),
  history: z.array(z.discriminatedUnion('kind', [
    commonEvent.extend({ kind: z.literal('saved') }).strict(),
    commonEvent.extend({ kind: z.literal('edited'), previous: snapshot }).strict(),
    commonEvent.extend({ kind: z.literal('posted') }).strict(),
    commonEvent.extend({ kind: z.literal('lines'), previous: lineEvidence }).strict(),
    commonEvent.extend({ kind: z.literal('matched'), movement: link }).strict(),
    commonEvent.extend({ kind: z.literal('detached'), movement: link, reason: z.string().min(1).max(500) }).strict(),
    commonEvent.extend({ kind: z.literal('voided'), reason: z.string().min(1).max(500) }).strict(),
  ])).max(25),
}).strict()
export type FinanceCashReceiptDetail = z.infer<typeof FinanceCashReceiptDetailSchema>
export type FinanceCashReceiptSnapshot = z.infer<typeof snapshot>
export const FINANCE_RECEIPT_HISTORY_PAGE_SIZE = 25
