import { z } from 'zod'
import { ClientProfileMappingSchema, CrmObjectDefinitionSchema } from './clients-profile-model.js'

export const CrmAuthorityParamsSchema = z
  .object({ provider: z.enum(['deepcrm', 'hubspot']), teamId: z.string().uuid() })
  .strict()
export const CrmProfileReviewSchema = z.object({ mapping: ClientProfileMappingSchema.optional() }).strict()
export const CrmProfileInstallSchema = z
  .object({
    authorityVersion: z.string(),
    schemaVersion: z.string(),
    proposalHash: z.string(),
    replaceSetupId: z.string().uuid().optional(),
    mapping: ClientProfileMappingSchema.optional(),
    confirmed: z.literal(true),
  })
  .strict()
export const CrmProfileAdvanceSchema = z
  .object({
    setupId: z.string().uuid(),
    confirmed: z.literal(true),
    acceptContinuation: z.boolean().optional(),
  })
  .strict()
export const CrmProfileSetupResultSchema = z.object({
  setupId: z.string(),
  state: z.enum(['running', 'confirmation', 'approval_required', 'reconcile_required', 'complete']),
  completed: z.number().int(),
  total: z.number().int(),
  step: z.string().nullable(),
  message: z.string().optional(),
  needsReview: z.boolean().default(false),
})
export const CrmProfileMappingWriteSchema = z
  .object({
    authorityVersion: z.string(),
    schemaVersion: z.string(),
    mapping: ClientProfileMappingSchema,
    confirmed: z.literal(true),
  })
  .strict()
export const CrmObjectDefineWriteSchema = z
  .object({
    authorityVersion: z.string(),
    schemaVersion: z.string(),
    definition: CrmObjectDefinitionSchema,
    confirmed: z.literal(true),
  })
  .strict()
export type CrmProfileSetupResult = z.infer<typeof CrmProfileSetupResultSchema>
