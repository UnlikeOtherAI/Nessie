import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { FinanceMoneySchema, FinanceNonnegativeAmountSchema, FinancePercentageSchema, FinanceQuantitySchema,
  FinanceUnitPriceSchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'
import { FinanceCashReceiptCategoryRefSchema } from './finance-cash-receipt-category.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const revision = z.number().int().positive().max(2147483647)
const receiptNumber = z.string().trim().max(120)

export const FINANCE_RECEIPT_MAX_BYTES = 10 * 1024 * 1024
export const FINANCE_CASH_RECEIPT_DETAIL_HEADER = 'x-nessie-finance-receipt-detail'
export const FINANCE_CASH_RECEIPT_DETAIL_VERSION = '3'
export const FinanceReceiptMimeSchema = z.enum(['application/pdf', 'image/jpeg', 'image/png', 'application/xml', 'text/xml'])
export const isFinanceReceiptXml = (mime: string | undefined) => mime === 'application/xml' || mime === 'text/xml'

/** Inspect only the leading signature. XML is stored as opaque evidence and never parsed. */
export function financeReceiptFileMatches(bytes: Uint8Array, mime: z.infer<typeof FinanceReceiptMimeSchema>) {
  if (isFinanceReceiptXml(mime)) {
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe || bytes[1] === 0 ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff || bytes[0] === 0 ? 'utf-16be' : 'utf-8'
    const decoder = new TextDecoder(encoding)
    for (let start = 0; start < bytes.length; start += 1024) {
      const chunk = decoder.decode(bytes.subarray(start, start + 1024), { stream: true })
      const first = /[^\t\r\n ]/.exec(chunk)
      if (first) return first[0] === '<'
    }
    return false
  }
  const signature = mime === 'application/pdf' ? [37, 80, 68, 70, 45] : mime === 'image/png'
    ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]
  return signature.every((byte, index) => bytes[index] === byte)
}
export const FinanceCashReceiptStatusSchema = z.enum(['unposted', 'posted', 'voided'])

const details = z.object({
  label,
  date,
  money: FinanceMoneySchema,
  merchant: label.nullable().optional(),
  vatAmount: FinanceNonnegativeAmountSchema.nullable().optional(),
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

export const FinanceCashPostReceiptSchema = z.object({ action: z.literal('postReceipt'), receiptId: id,
  expectedRevision: revision, accountId: id, date }).strict()
export const FinanceCashVoidReceiptSchema = z.object({ action: z.literal('voidReceipt'), receiptId: id,
  expectedRevision: revision, reason: z.string().trim().min(1).max(500), date: date.optional() }).strict()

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

export const FinanceReceiptOriginalSchema = z.object({ filename: label, mime: FinanceReceiptMimeSchema,
  original: z.string().min(4).max(4 * Math.ceil(FINANCE_RECEIPT_MAX_BYTES / 3)) }).strict()

export const EmployeeReceiptFactsSchema = details.pick({ label: true, date: true, money: true,
  merchant: true, vatAmount: true }).extend({ paidBy: z.enum(['company', 'employee']) }).strict()
export type EmployeeReceiptFacts = z.infer<typeof EmployeeReceiptFactsSchema>
export const EmployeeReceiptSubmitSchema = z.object({ key: id, facts: EmployeeReceiptFactsSchema,
  source: FinanceReceiptOriginalSchema }).strict()
export const EMPLOYEE_RECEIPT_HISTORY_HEADER = 'x-nessie-employee-receipt-history'
const returnedSubmission = z.object({ revision, facts: EmployeeReceiptFactsSchema,
  submittedAt: z.string().datetime(), reason: z.string(), reviewedAt: z.string().datetime().nullable() }).strict()
export const EmployeeReceiptRowSchema = z.object({ id, revision, facts: EmployeeReceiptFactsSchema,
  filename: label, submittedAt: z.string().datetime(), state: z.enum(['sent', 'accepted', 'returned']),
  returns: returnedSubmission.array().optional(), reason: z.string().nullable(),
  receiptId: id.nullable().optional(),
  /** Staff review only: the business whose books hold the receipt, null when the team keeps no businesses. */
  entityId: id.nullable().optional() }).strict()
export const EmployeeReceiptPageSchema = z.object({ organizationId: id, teamId: id,
  rows: EmployeeReceiptRowSchema.array(), more: z.boolean() }).strict()
export type EmployeeReceiptRow = z.infer<typeof EmployeeReceiptRowSchema>

export const FinanceReceiptScanSchema = z.object({
  organizationId: id, teamId: id,
  facts: z.object({ supplier: label.nullable(), date: date.nullable(),
    money: FinanceMoneySchema.nullable(), vatAmount: FinanceNonnegativeAmountSchema.nullable() }).strict().nullable(),
}).strict()

export const cashReceiptCommands = [
  details.extend({ action: z.literal('receipt'), ...FinanceReceiptOriginalSchema.shape }).strict(),
  details.extend({ action: z.literal('editReceipt'), receiptId: id, expectedRevision: revision }).strict(),
  FinanceCashPostReceiptSchema,
  z.object({ action: z.literal('setReceiptLines'), receiptId: id, expectedRevision: revision, lines: linesInput }).strict(),
  z.object({ action: z.literal('matchReceipt'), receiptId: id, expectedRevision: revision, entryId: id }).strict(),
  // `entryId` names the recorded expense this decision also classifies, or null while there is none,
  // so what a decision changes is known before it is admitted.
  z.object({ action: z.literal('categoriseReceipt'), receiptId: id, expectedRevision: revision,
    categoryId: id.nullable(), entryId: id.nullable() }).strict(),
  z.object({ action: z.literal('detachReceipt'), receiptId: id, expectedRevision: revision, entryId: id,
    reason: z.string().trim().min(1).max(500) }).strict(),
  FinanceCashVoidReceiptSchema,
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
const receiptEvents = <Evidence extends z.ZodType, Fields extends z.ZodRawShape>(
  evidence: Evidence, fields: Fields) => {
  const commonEvent = z.object({ ...fields, revision, recordedAt: z.string().datetime() })
  return [
    commonEvent.extend({ kind: z.literal('saved') }).strict(),
    commonEvent.extend({ kind: z.literal('edited'), previous: snapshot }).strict(),
    commonEvent.extend({ kind: z.literal('posted') }).strict(),
    commonEvent.extend({ kind: z.literal('lines'), previous: evidence }).strict(),
    commonEvent.extend({ kind: z.literal('matched'), movement: link }).strict(),
    commonEvent.extend({ kind: z.literal('detached'), movement: link, reason: z.string().min(1).max(500) }).strict(),
    commonEvent.extend({ kind: z.literal('voided'), reason: z.string().min(1).max(500) }).strict(),
  ] as const
}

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
  history: z.array(z.discriminatedUnion('kind', [...receiptEvents(legacyLineEvidence, {})])).max(25),
}).strict()

const actorFields = { actorId: id.nullable().optional(), actorName: z.string().optional() }
export const FinanceCashReceiptDetailSchema = FinanceCashReceiptLegacyDetailSchema.extend({
  contractVersion: z.union([z.literal(2), z.literal(3)]).optional(),
  post: z.boolean().optional(), void: z.boolean().optional(),
  originalMime: FinanceReceiptMimeSchema.optional(),
  lines: lineEvidence.optional(),
  history: z.array(z.discriminatedUnion('kind', [
    ...receiptEvents(lineEvidence, actorFields),
    z.object({ ...actorFields, recordedAt: z.string().datetime(), revision, kind: z.literal('categorised'),
      category: FinanceCashReceiptCategoryRefSchema.nullable(), suggested: z.boolean() }).strict(),
  ])).max(25),
})
export type FinanceCashReceiptDetail = z.infer<typeof FinanceCashReceiptDetailSchema>
export type FinanceCashReceiptSnapshot = z.infer<typeof snapshot>
export const FINANCE_RECEIPT_HISTORY_PAGE_SIZE = 25
