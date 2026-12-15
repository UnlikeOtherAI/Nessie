import { z } from 'zod'
import { FinanceDraftContentSchema, FinanceDraftPreviewSchema } from './finance-drafts.js'
import { FinanceClientRefSchema } from './finance-clients.js'
import { FinanceIssuerConfigurationSchema, FinanceIssuerReferenceSchema,
  FinancePolicyReferenceSchema } from './finance-issuer.js'
import { FinanceMoneySchema, FinanceNonnegativeAmountSchema, FINANCE_CURRENCY_PRECISION } from './finance-money.js'
import { FinanceNativeCommandBaseSchema, FinanceNativeIdSchema, FinanceNativeHashSchema,
  FinanceNativeVersionSchema, FinanceNativeSequenceSchema, FinanceNativeDateSchema,
  FinanceNativeAuthoritySchema, FinanceNativeTextSchema, FinanceNativeAssociationSchema } from './finance-native-ledger.js'

const units = (value: string): bigint => {
  if (!/^-?(0|[1-9][0-9]*)(\.[0-9]{1,3})?$/.test(value)) return 0n
  const [whole = '', fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(3, '0'))
}
/** Reuses accepted exact-money output, with currency, uniqueness and conservation checked on read. */
export const FinanceNativeCalculationSchema = FinanceDraftPreviewSchema.superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message })
  let net = 0n; let tax = 0n; let gross = 0n
  const lineIds = new Set<string>()
  const amount = (text: string): bigint => {
    if (!FinanceMoneySchema.safeParse({ currency: value.currency, amount: text }).success || text.startsWith('-')) {
      fail('Invalid accepted currency amount'); return 0n
    }
    return units(text)
  }
  if (!value.lines.length) fail('Issued evidence requires accepted lines')
  for (const line of value.lines) {
    if (lineIds.has(line.lineId)) fail('Duplicate accepted line')
    lineIds.add(line.lineId)
    const componentIds = line.taxComponents.map(component => component.componentId)
    if (new Set(componentIds).size !== componentIds.length) fail('Duplicate accepted tax component')
    const lineNet = amount(line.netAmount)
    const lineTax = line.taxComponents.reduce((sum, component) => sum + amount(component.amount), 0n)
    const lineGross = amount(line.grossAmount)
    if (lineNet + lineTax !== lineGross) fail('Line components do not conserve gross')
    net += lineNet; tax += lineTax; gross += lineGross
  }
  if (net !== amount(value.netAmount) || tax !== amount(value.taxAmount) || gross !== amount(value.grossAmount))
    fail('Document components do not conserve totals')
  if (gross <= 0n) fail('Issued gross must be positive')
  const precision = FINANCE_CURRENCY_PRECISION[value.currency]
  if (value.precision !== precision) fail('Currency precision mismatch')
})
/** Accepted policy references are evidence from the rules service, never an authority flag. */
export const FinanceNativeAcceptedPoliciesSchema = z.object({ ruleset: FinancePolicyReferenceSchema,
  tax: FinancePolicyReferenceSchema, rounding: FinancePolicyReferenceSchema, numbering: FinancePolicyReferenceSchema,
  correction: FinancePolicyReferenceSchema, retention: FinancePolicyReferenceSchema,
}).strict().readonly()
export const FinanceNativeInvoiceIssueSchema = FinanceNativeCommandBaseSchema.extend({
  draftId: FinanceNativeIdSchema, expectedDraftRevision: FinanceNativeVersionSchema,
  expectedDraftHash: FinanceNativeHashSchema, issuer: FinanceIssuerReferenceSchema, seriesId: FinanceNativeIdSchema,
}).strict()
export const FinanceNativeCreditIssueSchema = FinanceNativeCommandBaseSchema.extend({
  originalInvoiceId: FinanceNativeIdSchema, expectedCorrectionSequence: z.union([z.literal('0'), FinanceNativeSequenceSchema]),
  issuer: FinanceIssuerReferenceSchema, seriesId: FinanceNativeIdSchema, issueDate: FinanceNativeDateSchema,
  reason: FinanceNativeTextSchema,
  lines: z.array(z.object({ lineId: z.string().min(1).max(100),
    netAmount: FinanceNonnegativeAmountSchema.refine(value => /[1-9]/.test(value), 'Positive correction required'),
  }).strict()).min(1).max(1000),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.lines.map(line => line.lineId)).size !== value.lines.length)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Duplicate corrected line' })
})
const Document = z.object({ id: FinanceNativeIdSchema, authority: FinanceNativeAuthoritySchema,
  issuerConfiguration: FinanceIssuerConfigurationSchema, economicDebtor: FinanceClientRefSchema,
  seriesId: FinanceNativeIdSchema, seriesNumber: FinanceNativeSequenceSchema, number: z.string().min(1).max(51),
  issueDate: FinanceNativeDateSchema, content: FinanceDraftContentSchema, calculation: FinanceNativeCalculationSchema,
  policies: FinanceNativeAcceptedPoliciesSchema, evidenceHash: FinanceNativeHashSchema,
  operationId: FinanceNativeIdSchema, association: FinanceNativeAssociationSchema,
}).strict()
export const FinanceNativeDocumentSchema = z.discriminatedUnion('kind', [
  Document.extend({ kind: z.literal('invoice'), sourceDraftId: FinanceNativeIdSchema,
    sourceDraftRevision: FinanceNativeVersionSchema }).strict(),
  Document.extend({ kind: z.literal('credit'), originalInvoiceId: FinanceNativeIdSchema,
    reason: FinanceNativeTextSchema }).strict(),
]).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message })
  const reference = value.issuerConfiguration.reference
  if (JSON.stringify(reference) !== JSON.stringify(value.authority.issuer)) fail('Issuer configuration reference mismatch')
  for (const client of [value.economicDebtor, value.association.client, value.content.billTo.reference])
    if (client.organizationId !== reference.organizationId || client.teamId !== reference.teamId) fail('Document scope mismatch')
  if (value.association.documentId !== value.id) fail('Association belongs to another document')
  if (JSON.stringify(value.economicDebtor) !== JSON.stringify(value.content.billTo.reference)) fail('Economic debtor mismatch')
  if (value.content.currency?.value !== value.calculation.currency) fail('Document currency mismatch')
  if (value.content.issueDate?.value !== value.issueDate) fail('Document issue date mismatch')
  const inputIds = value.content.lines.map(line => line.lineId).sort()
  if (JSON.stringify(inputIds) !== JSON.stringify(value.calculation.lines.map(line => line.lineId).sort()))
    fail('Accepted calculation does not cover the document lines')
})
export const FinanceNativeInvoiceBalanceSchema = z.object({ invoiceId: FinanceNativeIdSchema,
  throughSequence: FinanceNativeSequenceSchema, gross: FinanceMoneySchema,
  activePayments: FinanceMoneySchema, activeCredits: FinanceMoneySchema, outstanding: FinanceMoneySchema,
  basis: z.literal('complete_native_ledger'),
}).strict().superRefine((value, ctx) => {
  const amounts = [value.gross, value.activePayments, value.activeCredits, value.outstanding]
  if (amounts.some(money => money.currency !== value.gross.currency || money.amount.startsWith('-'))
    || units(value.gross.amount) !== units(value.activePayments.amount) + units(value.activeCredits.amount)
      + units(value.outstanding.amount)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid native balance' })
})
export const FinanceNativeDocumentQuerySchema = z.object({ afterId: FinanceNativeIdSchema.optional(),
  kind: z.enum(['invoice', 'credit']).optional(), client: FinanceClientRefSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25) }).strict()
export const FinanceNativeDocumentPageSchema = z.object({ documents: z.array(FinanceNativeDocumentSchema).max(100),
  nextAfterId: FinanceNativeIdSchema.nullable(), coverage: z.enum(['page', 'exhausted']),
  throughSequence: z.union([z.literal('0'), FinanceNativeSequenceSchema]),
}).strict()
export type FinanceNativeInvoiceIssue = z.infer<typeof FinanceNativeInvoiceIssueSchema>
export type FinanceNativeCreditIssue = z.infer<typeof FinanceNativeCreditIssueSchema>
export type FinanceNativeDocument = z.infer<typeof FinanceNativeDocumentSchema>
export type FinanceNativeCalculation = z.infer<typeof FinanceNativeCalculationSchema>
export type FinanceNativeAcceptedPolicies = z.infer<typeof FinanceNativeAcceptedPoliciesSchema>
export type FinanceNativeInvoiceBalance = z.infer<typeof FinanceNativeInvoiceBalanceSchema>

export type FinanceNativeDocumentQuery = z.infer<typeof FinanceNativeDocumentQuerySchema>
export type FinanceNativeDocumentPage = z.infer<typeof FinanceNativeDocumentPageSchema>
