import { z } from 'zod'
import { FinanceClientRefSchema, FinanceClientRoleSchema } from './finance-clients.js'
import { FinanceDraftEvidenceSourceSchema } from './finance-draft-evidence.js'
import { FinanceNativeHashSchema, FinanceNativeIdSchema, FinanceNativeEventSchema,
  FinanceNativeReceiptSchema } from './finance-native-ledger.js'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { FinanceNativeSettlementRecordSchema, FinanceNativeSettlementSchema } from './finance-native-ledger-settlements.js'
import { FinanceNativeReadSnapshotSchema, FinanceNativeReadPointSchema } from './finance-native-read.js'

/** Reviewed revisions are evidence comparisons, never authority or a CRM profile copy. */
export const FinanceNativeSettlementPartyReviewSchema = z.object({ reference: FinanceClientRefSchema,
  role: FinanceClientRoleSchema, authorityVersion: z.string().min(1).max(200),
  catalogSchemaVersion: z.string().min(1).max(200), schemaVersion: z.string().min(1).max(200),
  recordVersion: z.string().max(200).nullable(),
}).strict()
export const FinanceNativeSettlementReviewSchema = z.object({
  debtor: FinanceNativeSettlementPartyReviewSchema, payer: FinanceNativeSettlementPartyReviewSchema.nullable(),
  attachment: z.object({ attachmentId: FinanceNativeIdSchema, source: FinanceDraftEvidenceSourceSchema,
    metadataHash: FinanceNativeHashSchema }).strict().nullable(),
}).strict()
export const FinanceNativeSettlementCommitSchema = FinanceNativeSettlementRecordSchema.innerType().extend({
  reviewed: FinanceNativeSettlementReviewSchema,
}).strict().superRefine((value, context) => {
  const { reviewed, ...record } = value
  const original = FinanceNativeSettlementRecordSchema.safeParse(record)
  if (!original.success) for (const issue of original.error.issues) context.addIssue(issue)
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  // Explicit fields avoid object insertion order becoming reference identity.
  const ref = (v: z.infer<typeof FinanceClientRefSchema>) => [v.organizationId, v.teamId, v.provider,
    v.authorityBindingId, v.nativeObjectId, v.nativeRecordId]
  if (!same(ref(value.debtor), ref(reviewed.debtor.reference))
    || !same(value.payer.reference ? ref(value.payer.reference) : null,
      reviewed.payer ? ref(reviewed.payer.reference) : null)
    || value.evidence.attachmentId !== (reviewed.attachment?.attachmentId ?? null))
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Reviewed settlement sources do not match intent' })
})
export type FinanceNativeSettlementCommit = z.infer<typeof FinanceNativeSettlementCommitSchema>
export type FinanceNativeSettlementReview = z.infer<typeof FinanceNativeSettlementReviewSchema>
export const FinanceNativeSettlementProposalReviewSchema = FinanceNativeSettlementCommitSchema.innerType().pick({
  ledgerId: true, settlementId: true, issuer: true, debtor: true, payer: true, money: true, receivedDate: true,
  evidence: true, reviewed: true,
}).extend({ issuerConfigurationHash: FinanceNativeHashSchema }).strict()
export const FinanceNativeSettlementProposalSchema = z.object({ id: FinanceNativeIdSchema, key: FinanceNativeIdSchema,
  organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema, approverId: FinanceNativeIdSchema,
  operation: z.literal(APPROVAL_ACTIONS.financeNativeRecordSettlement),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']), expiresAt: z.string().datetime(),
  review: FinanceNativeSettlementProposalReviewSchema, intentHash: FinanceNativeHashSchema,
  receipt: FinanceNativeReceiptSchema.nullable(),
}).strict().superRefine((value, ctx) => {
  const { receipt, key, review, status } = value
  if ((status === 'completed') !== Boolean(receipt) || receipt && (receipt.action !== 'settlement.record'
    || receipt.key !== key || receipt.ledgerId !== review.ledgerId || receipt.resultId !== review.settlementId))
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['receipt'], message: 'Settlement receipt does not match proposal' })
})
export type FinanceNativeSettlementProposal = z.infer<typeof FinanceNativeSettlementProposalSchema>

export const FinanceNativeSettlementInventoryQuerySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  filter: z.object({ basis: z.literal('economic_debtor'), client: FinanceClientRefSchema }).strict().nullable().default(null),
  limit: z.number().int().min(1).max(100).default(25), cursor: z.string().min(1).max(4096).optional(),
}).strict()
export const FinanceNativeSettlementDetailQuerySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  settlementId: FinanceNativeIdSchema }).strict()
export type FinanceNativeSettlementInventoryQuery = z.input<typeof FinanceNativeSettlementInventoryQuerySchema>
export type FinanceNativeSettlementDetailQuery = z.input<typeof FinanceNativeSettlementDetailQuerySchema>

const RecordedSettlement = z.object({ value: FinanceNativeSettlementSchema, event: FinanceNativeEventSchema }).strict()
const Coverage = z.object({ basis: z.literal('native_recorded_only'), point: FinanceNativeReadPointSchema,
  settlements: z.literal('complete'), externalBooks: z.literal('not_assessed') }).strict()
export const FinanceNativeSettlementInventorySchema = z.object({ settlements: z.array(RecordedSettlement).max(100),
  snapshot: FinanceNativeReadPointSchema, sourceIdentity: z.string().regex(/^[a-f0-9]{64}$/),
  filter: FinanceNativeSettlementInventoryQuerySchema.shape.filter.removeDefault(),
  pageCoverage: z.enum(['page', 'exhausted']), nextCursor: z.string().min(1).max(4096).nullable(),
  coverage: Coverage, evidenceMeaning: z.literal('recorded_observation'), bankExecution: z.literal('not_performed'),
}).strict()
export const FinanceNativeSettlementDetailSchema = z.object({ settlement: RecordedSettlement,
  snapshot: FinanceNativeReadPointSchema, coverage: Coverage,
  evidenceMeaning: z.literal('recorded_observation'), bankExecution: z.literal('not_performed') }).strict()
