import { z } from 'zod'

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
