import { z } from 'zod'
import { FinanceClientRefSchema, FinanceClientRoleSchema, FinanceDraftEvidenceSourceSchema,
  FinanceNativeHashSchema, FinanceNativeIdSchema, FinanceNativeSettlementRecordSchema } from '@nessie/schemas'
import { FinanceNativeReadSnapshotSchema } from '../finance-native-read/boundary.js'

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
export const FinanceNativeSettlementInventoryQuerySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  filter: z.object({ basis: z.literal('economic_debtor'), client: FinanceClientRefSchema }).strict().nullable().default(null),
  limit: z.number().int().min(1).max(100).default(25), cursor: z.string().min(1).max(4096).optional(),
}).strict()
export const FinanceNativeSettlementDetailQuerySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  settlementId: FinanceNativeIdSchema }).strict()
export type FinanceNativeSettlementInventoryQuery = z.input<typeof FinanceNativeSettlementInventoryQuerySchema>
export type FinanceNativeSettlementDetailQuery = z.input<typeof FinanceNativeSettlementDetailQuerySchema>
