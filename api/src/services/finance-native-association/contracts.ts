import { z } from 'zod'
import { FinanceClientRefSchema, FinanceClientResolutionSchema, FinanceNativeAssociationRemapSchema,
  FinanceNativeAssociationSchema, FinanceNativeHashSchema, FinanceNativeIdSchema } from '@nessie/schemas'
import { financeNativeHash } from '../finance-native-core/commitment.js'

export const FinanceNativeAssociationReviewQuerySchema = FinanceNativeAssociationRemapSchema.omit({
  key: true, reviewHash: true,
}).strict()
export const FinanceNativeAssociationDocumentAnchorSchema = z.object({
  id: FinanceNativeIdSchema, kind: z.enum(['invoice', 'credit']), issuerId: FinanceNativeIdSchema,
  issuerVersion: z.number().int().positive(), economicDebtor: FinanceClientRefSchema,
  evidenceHash: FinanceNativeHashSchema,
}).strict().readonly()
/** Identity/version observations only. Current names, contact fields and copied profiles are excluded. */
export const FinanceNativeAssociationTargetObservationSchema = z.object({
  reference: FinanceClientRefSchema, role: z.enum(['business', 'person']),
  authorityId: FinanceNativeIdSchema, namespaceId: FinanceNativeIdSchema,
  authorityVersion: z.string().min(1), catalogSchemaVersion: z.string().min(1),
  schemaVersion: z.string().min(1), recordVersion: z.string().nullable(),
}).strict().readonly()
export const FinanceNativeAssociationReviewSchema = z.object({
  query: FinanceNativeAssociationReviewQuerySchema,
  document: FinanceNativeAssociationDocumentAnchorSchema,
  previous: FinanceNativeAssociationSchema,
  target: FinanceNativeAssociationTargetObservationSchema,
  reviewHash: FinanceNativeHashSchema,
  meaning: z.literal('reviewed_linkage_only'),
}).strict().superRefine((value, ctx) => {
  const fail = () => ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Association review mismatch' })
  if (value.query.documentId !== value.document.id || value.previous.documentId !== value.document.id
    || value.query.expectedRevision !== value.previous.revision
    || financeNativeHash(value.query.target) !== financeNativeHash(value.target.reference)) fail()
  for (const ref of [value.document.economicDebtor, value.previous.client, value.target.reference])
    if (ref.organizationId !== value.query.target.organizationId || ref.teamId !== value.query.target.teamId) fail()
  const expected = financeNativeAssociationReviewHash(value.query, value.document, value.previous, value.target)
  if (value.reviewHash !== expected) fail()
}).readonly()
export type FinanceNativeAssociationReviewQuery = z.infer<typeof FinanceNativeAssociationReviewQuerySchema>
export type FinanceNativeAssociationDocumentAnchor = z.infer<typeof FinanceNativeAssociationDocumentAnchorSchema>
export type FinanceNativeAssociationTargetObservation = z.infer<typeof FinanceNativeAssociationTargetObservationSchema>
export type FinanceNativeAssociationReview = z.infer<typeof FinanceNativeAssociationReviewSchema>

export const financeNativeAssociationTargetObservation = (
  input: unknown): FinanceNativeAssociationTargetObservation => {
  const { client, binding, provenance } = FinanceClientResolutionSchema.parse(input)
  return FinanceNativeAssociationTargetObservationSchema.parse({ reference: client.reference, role: client.role,
    authorityId: binding.authorityId, namespaceId: binding.namespaceId,
    authorityVersion: provenance.authorityVersion, catalogSchemaVersion: provenance.catalogSchemaVersion,
    schemaVersion: client.schemaVersion, recordVersion: client.recordVersion })
}
export const financeNativeAssociationReviewHash = (query: FinanceNativeAssociationReviewQuery,
  document: FinanceNativeAssociationDocumentAnchor, previous: z.infer<typeof FinanceNativeAssociationSchema>,
  target: FinanceNativeAssociationTargetObservation): string => financeNativeHash({
  reviewVersion: 'finance-native-association-v1',
  query: FinanceNativeAssociationReviewQuerySchema.parse(query),
  document: FinanceNativeAssociationDocumentAnchorSchema.parse(document),
  previous: FinanceNativeAssociationSchema.parse(previous),
  target: FinanceNativeAssociationTargetObservationSchema.parse(target),
})
