import { z } from 'zod'
import { FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema,
  FinanceNativeProposalEnvelopeSchema } from './finance-native-operations.js'
import { FinanceNativeCalculationSchema } from './finance-native-ledger-documents.js'
import { FinanceDraftEvidenceSourceSchema } from './finance-draft-evidence.js'
import { FinanceNativeCommandBaseSchema, FinanceNativeDateSchema, FinanceNativeHashSchema,
  FinanceNativeIdSchema, FinanceNativeSequenceSchema, FinanceNativeTimeSchema, FinanceNativeVersionSchema } from './finance-native-ledger.js'

const Text = z.string().min(1).max(2000)
/** Version/hash are exact immutable commercial content, not a grant or mutable display association. */
export const FinanceNativeLegalTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document'), documentKind: z.enum(['invoice', 'credit']),
    documentId: FinanceNativeIdSchema, version: z.literal(1), evidenceHash: FinanceNativeHashSchema }).strict(),
  z.object({ kind: z.literal('credit_preparation'), originalInvoiceId: FinanceNativeIdSchema,
    commandHash: FinanceNativeHashSchema }).strict(),
  z.object({ kind: z.literal('draft'), draftId: FinanceNativeIdSchema, revision: FinanceNativeVersionSchema,
    contentHash: FinanceNativeHashSchema }).strict(),
])
export const FinanceNativeLegalArtifactSchema = z.object({ id: FinanceNativeIdSchema,
  version: FinanceNativeVersionSchema, sha256: FinanceNativeHashSchema }).strict()
export const FinanceNativeLegalSourceSchema = z.object({ attachmentId: FinanceNativeIdSchema,
  source: z.union([FinanceDraftEvidenceSourceSchema,
    z.object({ kind: z.literal('smtp_receipt'), id: FinanceNativeIdSchema }).strict()]), sha256: FinanceNativeHashSchema }).strict()
const Availability = z.object({ kind: z.literal('availability'),
  target: FinanceNativeLegalTargetSchema.options[0], artifact: FinanceNativeLegalArtifactSchema,
  attemptId: FinanceNativeIdSchema,
  recipient: z.object({ economicDebtorHash: FinanceNativeHashSchema,
    destination: z.string().min(1).max(500) }).strict(),
  method: z.enum(['preparation', 'issuer_download', 'planned', 'existing_transmission',
    'recipient_availability', 'reasonable_recipient_effort']),
  outcome: z.enum(['prepared', 'downloaded', 'planned', 'failed', 'unknown', 'transmitted',
    'recipient_available', 'effort_recorded']),
  occurredAt: FinanceNativeTimeSchema.nullable(), plannedFor: FinanceNativeTimeSchema.nullable(),
  observation: Text,
}).strict()
const Responsibility = z.object({ kind: z.literal('responsibility'), target: FinanceNativeLegalTargetSchema,
  referenceId: FinanceNativeIdSchema,
  role: z.enum(['transaction_responsible', 'accounting_entry_responsible']),
  subject: z.string().min(1).max(500),
  signature: z.literal('authenticated_application_record'), declaration: z.literal('accepted'),
  statement: Text,
}).strict()
const Retention = z.object({ kind: z.literal('retention'), target: FinanceNativeLegalTargetSchema.options[0],
  reason: z.enum(['statutory_extension', 'legal_hold', 'unpaid_cz_claim', 'cz_claim_settled']),
  retainThrough: FinanceNativeDateSchema.nullable(), occurredAt: FinanceNativeTimeSchema,
  claimReference: FinanceNativeIdSchema.nullable(), settlementPeriodEnd: FinanceNativeDateSchema.nullable(),
  explanation: Text,
}).strict()
export const FinanceNativeLegalStatementSchema = z.discriminatedUnion('kind', [Availability, Responsibility, Retention])
  .superRefine((v, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message })
    if (v.kind === 'availability') {
      const success = { preparation: 'prepared', issuer_download: 'downloaded', planned: 'planned',
        existing_transmission: 'transmitted', recipient_availability: 'recipient_available',
        reasonable_recipient_effort: 'effort_recorded' } as const
      if (v.outcome !== success[v.method] && v.outcome !== 'failed' && v.outcome !== 'unknown')
        fail('outcome', 'Outcome does not describe this method')
      if (v.method === 'planned' ? v.occurredAt !== null || v.plannedFor === null
        : v.occurredAt === null || v.plannedFor !== null) fail('occurredAt', 'Actual and planned times are distinct')
    }
    if (v.kind === 'retention') {
      if (v.reason === 'statutory_extension' && v.retainThrough === null)
        fail('retainThrough', 'Extension date required')
      if (v.reason === 'unpaid_cz_claim' || v.reason === 'cz_claim_settled') {
        if (!v.claimReference) fail('claimReference', 'Exact claim reference required')
      } else if (v.claimReference || v.settlementPeriodEnd) fail('claimReference', 'Claim fields require a claim')
      if (v.reason === 'cz_claim_settled') {
        if (!v.settlementPeriodEnd || v.settlementPeriodEnd < v.occurredAt.slice(0, 10))
          fail('settlementPeriodEnd', 'Settlement accounting period must include the settlement')
        if (!v.retainThrough || !v.settlementPeriodEnd || v.retainThrough < v.settlementPeriodEnd)
          fail('retainThrough', 'Retain at least through the settlement accounting period')
      } else if (v.settlementPeriodEnd) fail('settlementPeriodEnd', 'Settlement period requires settlement evidence')
    }
  })
const LegalRecord = FinanceNativeCommandBaseSchema.extend({
  statement: FinanceNativeLegalStatementSchema, evidence: FinanceNativeLegalSourceSchema,
  expectedAttemptRevision: z.number().int().min(0).max(2147483646),
}).strict()
export const FinanceNativeLegalRecordCommandSchema = LegalRecord.superRefine((v, ctx) => {
  if (v.statement.kind !== 'availability' && v.expectedAttemptRevision !== 0)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['expectedAttemptRevision'], message: 'Only attempts have revisions' })
})
export const FinanceNativeLegalReadSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  target: FinanceNativeLegalTargetSchema, afterId: FinanceNativeIdSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50) }).strict()
export type FinanceNativeLegalTarget = z.infer<typeof FinanceNativeLegalTargetSchema>
export type FinanceNativeLegalStatement = z.infer<typeof FinanceNativeLegalStatementSchema>
export type FinanceNativeLegalSource = z.infer<typeof FinanceNativeLegalSourceSchema>
export type FinanceNativeLegalArtifact = z.infer<typeof FinanceNativeLegalArtifactSchema>
export type FinanceNativeLegalRecordCommand = z.infer<typeof FinanceNativeLegalRecordCommandSchema>

const TicketEvidence = FinanceNativeLegalSourceSchema.extend({
  source: z.object({ kind: z.literal('ticket'), id: FinanceNativeIdSchema }).strict(),
})
export const FinanceNativeAvailabilityProposalCommandSchema = LegalRecord.extend({
  statement: Availability, evidence: TicketEvidence,
}).superRefine((input, ctx) => {
  const parsed = FinanceNativeLegalRecordCommandSchema.safeParse(input)
  if (!parsed.success) parsed.error.issues.forEach(issue => ctx.addIssue(issue))
})
export const FinanceNativeRetentionProposalCommandSchema = LegalRecord.extend({
  statement: Retention, evidence: TicketEvidence, expectedAttemptRevision: z.literal(0),
}).superRefine((input, ctx) => {
  const parsed = FinanceNativeLegalRecordCommandSchema.safeParse(input)
  if (!parsed.success) parsed.error.issues.forEach(issue => ctx.addIssue(issue))
})
export const FinanceNativeExistingEvidenceProposalSchema = z.union([
  FinanceNativeAvailabilityProposalCommandSchema, FinanceNativeRetentionProposalCommandSchema,
])
export const FinanceNativeResponsibilityRequestSchema = FinanceNativeCommandBaseSchema.extend({
  target: FinanceNativeLegalTargetSchema.options[0], referenceId: FinanceNativeIdSchema,
  role: Responsibility.shape.role,
}).strict()
export const FinanceNativeHumanDeclarationSchema = z.object({
  text: z.string().trim().min(1).max(2000), source: FinanceNativeLegalSourceSchema,
}).strict().superRefine((input, ctx) => {
  if (input.source.source.kind !== 'ticket')
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'The person must select the original declaration file' })
})
export const FinanceNativeEvidenceProposalReviewSchema = z.object({
  ledgerId: FinanceNativeIdSchema, target: FinanceNativeLegalTargetSchema.options[0],
  documentNumber: Text, subject: z.enum(['availability', 'retention', 'responsibility']),
  role: Responsibility.shape.role.nullable(), statement: FinanceNativeLegalStatementSchema.nullable(),
  evidence: FinanceNativeLegalSourceSchema.nullable(), snapshotHash: FinanceNativeHashSchema,
}).strict()
export const FinanceNativeEvidenceProposalSchema = FinanceNativeProposalEnvelopeSchema.extend({
  operation: z.enum(['finance.native.invoice.availability.record', 'finance.native.credit.availability.record',
    'finance.native.invoice.retention.extend', 'finance.native.credit.retention.extend',
    'finance.native.invoice.responsibility.record', 'finance.native.credit.responsibility.record']),
  review: FinanceNativeEvidenceProposalReviewSchema,
}).strict()

/** Preparation retains full reviewed intent but creates no issued principal or available credit. */
export const FinanceNativeInvoicePrepareSchema = FinanceNativeInvoiceCommitSchema
export const FinanceNativeCreditPrepareSchema = FinanceNativeCreditCommitSchema
const Finalization = FinanceNativeCommandBaseSchema.extend({
  preparation: z.object({ target: FinanceNativeLegalTargetSchema.options[0], operationId: FinanceNativeIdSchema,
    inputHash: FinanceNativeHashSchema }).strict(),
  artifact: FinanceNativeLegalArtifactSchema,
  availabilityRecordIds: z.array(FinanceNativeIdSchema).min(1).max(100),
  responsibilityRecordIds: z.array(FinanceNativeIdSchema).max(2),
  expectedLegalSequence: FinanceNativeSequenceSchema,
}).strict()
const checkFinalization = (v: { key: string; ledgerId: string; documentKind: 'invoice' | 'credit';
  preparation: { target: { documentKind: 'invoice' | 'credit' } };
  preparedCommand: { key: string; ledgerId: string }; availabilityRecordIds: string[];
  responsibilityRecordIds: string[] }, ctx: z.RefinementCtx) => {
  if (v.documentKind !== v.preparation.target.documentKind
    || v.key === v.preparedCommand.key || v.ledgerId !== v.preparedCommand.ledgerId
    || new Set(v.availabilityRecordIds).size !== v.availabilityRecordIds.length
    || new Set(v.responsibilityRecordIds).size !== v.responsibilityRecordIds.length)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Finalization requires its own key and exact unique evidence' })
}
export const FinanceNativeInvoiceFinalizeSchema = Finalization.extend({ documentKind: z.literal('invoice'),
  preparedCommand: FinanceNativeInvoiceCommitSchema }).strict().superRefine(checkFinalization)
export const FinanceNativeCreditFinalizeSchema = Finalization.extend({ documentKind: z.literal('credit'),
  preparedCommand: FinanceNativeCreditCommitSchema }).strict().superRefine(checkFinalization)
export const FinanceNativeLegalFinalizeSchema = z.union([
  FinanceNativeInvoiceFinalizeSchema, FinanceNativeCreditFinalizeSchema,
])
export type FinanceNativeLegalFinalize = z.infer<typeof FinanceNativeLegalFinalizeSchema>

export const FinanceNativeDocumentProposalReviewSchema = z.object({
  ledgerId: FinanceNativeIdSchema, subjectId: FinanceNativeIdSchema,
  kind: z.enum(['invoice', 'credit']), issueDate: FinanceNativeDateSchema,
  documentNumber: z.string().min(1).max(100).nullable(),
  calculation: FinanceNativeCalculationSchema, reason: z.string().min(1).max(500).nullable(),
  artifact: FinanceNativeLegalArtifactSchema.nullable(), snapshotHash: FinanceNativeHashSchema,
}).strict()
export const FinanceNativeDocumentProposalSchema = FinanceNativeProposalEnvelopeSchema.extend({
  operation: z.enum(['finance.native.invoice.prepare', 'finance.native.credit.prepare',
    'finance.native.invoice.issue', 'finance.native.credit.issue']),
  review: FinanceNativeDocumentProposalReviewSchema,
}).strict()

const MailId = FinanceNativeIdSchema.transform(value => value.toLowerCase())
export const FinanceMailSelectionSchema = z.object({
  ledgerId: MailId, documentId: MailId, artifactId: MailId,
  documentKind: z.enum(['invoice', 'credit']),
}).strict()
const MailAddress = z.string().email().max(320)
const MailSubject = z.string().min(1).max(500).refine(value => !/[\r\n]/.test(value))
const MailBody = z.string().trim().min(1).max(4000)
export const FinanceMailSendSchema = z.object({
  senderId: MailId, sender: MailAddress, recipient: MailAddress,
  subject: MailSubject, body: MailBody, pdfSha256: FinanceNativeHashSchema,
}).strict()
export const FinanceMailStatusSchema = FinanceMailSelectionSchema.omit({ documentKind: true }).extend({
  recipient: MailAddress.nullable(), number: MailSubject, filename: z.string().min(1).max(150),
  blocked: z.enum(['recipient_missing', 'recipient_changed', 'issue_date', 'existing_delivery', 'other_pdf']).nullable(),
  senders: z.array(z.object({ id: MailId, address: MailAddress }).strict()).max(100),
  attempt: z.object({
    from: MailAddress, to: MailAddress, senderId: MailId, subject: MailSubject, body: MailBody,
    state: z.enum(['ready', 'sending', 'unknown', 'accepted', 'recorded']),
    canRetry: z.boolean(), observedAt: FinanceNativeTimeSchema.nullable(),
  }).strict().nullable(),
}).strict()
export type FinanceMailSelection = z.infer<typeof FinanceMailSelectionSchema>
export type FinanceMailSend = z.infer<typeof FinanceMailSendSchema>
export type FinanceMailStatus = z.infer<typeof FinanceMailStatusSchema>

export const FinanceMailProposalCommandSchema = z.object({ key: MailId,
  selection: FinanceMailSelectionSchema, message: FinanceMailSendSchema }).strict()
export const FinanceMailProposalReviewSchema = z.object({ selection: FinanceMailSelectionSchema,
  message: FinanceMailSendSchema, snapshotHash: FinanceNativeHashSchema }).strict()
export const FinanceMailProposalReceiptSchema = z.object({ attemptId: MailId, documentId: MailId,
  artifactId: MailId, actionId: MailId, pdfSha256: FinanceNativeHashSchema,
  observedAt: FinanceNativeTimeSchema, outcome: z.literal('smtp_accepted') }).strict()
export type FinanceMailProposalReceipt = z.infer<typeof FinanceMailProposalReceiptSchema>
export const FinanceMailProposalSchema = FinanceNativeProposalEnvelopeSchema.extend({
  operation: z.enum(['finance.native.invoice.email.send', 'finance.native.credit.email.send']),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired', 'dispatching', 'delivery_unknown']),
  review: FinanceMailProposalReviewSchema, receipt: FinanceMailProposalReceiptSchema.nullable(),
}).strict()
