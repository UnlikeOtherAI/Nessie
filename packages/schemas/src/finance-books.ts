import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'

const Id = z.string().uuid()
/** Books configuration is product-owned metadata; it is never permission to read invoices. */
export const FinanceBooksBindingSchema = z.object({
  generationId: Id, connectionId: Id, nativeBooksId: Id, acceptedAt: z.string().datetime(),
  retiredAt: z.string().datetime().nullable(),
}).strict()
export type FinanceBooksBinding = z.infer<typeof FinanceBooksBindingSchema>
export const FinanceBooksSetupSchema = z.object({
  organizationId: Id, teamId: Id,
  connection: z.object({ id: Id, label: z.string().min(1), version: Id }).strict(),
  books: z.object({ id: Id, name: z.string().min(1).max(500) }).strict(),
  binding: FinanceBooksBindingSchema.nullable(), canAdmin: z.boolean(),
  financialReadEnabled: z.literal(false),
}).strict()
export type FinanceBooksSetup = z.infer<typeof FinanceBooksSetupSchema>
export const FinanceBooksPreparationSchema = z.object({
  preparationId: Id, expiresAt: z.string().datetime(), setup: FinanceBooksSetupSchema,
}).strict()
export type FinanceBooksPreparation = z.infer<typeof FinanceBooksPreparationSchema>
export const FinanceBooksConfigureSchema = z.object({
  contractVersion: z.literal(1), key: Id, preparationId: Id,
  expectedGenerationId: Id.nullable(), exclusiveSalesOwnership: z.literal(true),
}).strict()
export type FinanceBooksConfigure = z.infer<typeof FinanceBooksConfigureSchema>
export const FinanceBooksRetireSchema = z.object({
  contractVersion: z.literal(1), generationId: Id,
}).strict()
export type FinanceBooksRetire = z.infer<typeof FinanceBooksRetireSchema>
export const FinanceBooksMutationSchema = z.object({
  binding: FinanceBooksBindingSchema, replayed: z.boolean(), financialReadEnabled: z.literal(false),
}).strict()
export type FinanceBooksMutation = z.infer<typeof FinanceBooksMutationSchema>

export const FinanceBooksOwnershipIntentSchema = z.object({
  connectionId: Id, connectionVersion: Id, generationId: Id.nullable(),
}).strict()
export type FinanceBooksOwnershipIntent = z.infer<typeof FinanceBooksOwnershipIntentSchema>

export const FinanceBooksOwnershipMapSchema = FinanceBooksOwnershipIntentSchema.extend({
  organizationId: Id, teamId: Id,
  state: z.enum(['unconfigured', 'active', 'retired']),
  source: z.literal('person_reviews_provider'),
  financialReadEnabled: z.literal(false),
}).strict()
export type FinanceBooksOwnershipMap = z.infer<typeof FinanceBooksOwnershipMapSchema>

export const FinanceBooksOwnershipReceiptSchema = FinanceBooksBindingSchema.omit({ nativeBooksId: true }).extend({
  financialReadEnabled: z.literal(false),
}).strict()
export type FinanceBooksOwnershipReceipt = z.infer<typeof FinanceBooksOwnershipReceiptSchema>

export const FinanceBooksOwnershipProposalSchema = z.object({
  id: Id, key: Id, organizationId: Id, teamId: Id, approverId: Id,
  operation: z.enum([APPROVAL_ACTIONS.financeBooksDeclare, APPROVAL_ACTIONS.financeBooksRetire]),
  intentHash: z.string().regex(/^[0-9a-f]{64}$/), expiresAt: z.string().datetime(),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
  review: FinanceBooksOwnershipMapSchema, receipt: FinanceBooksOwnershipReceiptSchema.nullable(),
}).strict()
export type FinanceBooksOwnershipProposal = z.infer<typeof FinanceBooksOwnershipProposalSchema>

const intentHash = z.string().regex(/^[0-9a-f]{64}$/)
export const FinanceBooksOwnershipDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('declined'), intentHash }).strict(),
  z.object({ decision: z.literal('approved'), intentHash, preparationId: Id,
    exclusiveSalesOwnership: z.literal(true).optional() }).strict(),
])
export type FinanceBooksOwnershipDecision = z.infer<typeof FinanceBooksOwnershipDecisionSchema>
