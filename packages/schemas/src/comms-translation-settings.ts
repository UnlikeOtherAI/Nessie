import { z } from 'zod'

import { AgentModelTierSchema, ModelTierOfferSchema } from './model-tier-plan.js'

// A team's translation settings, as their own route reads and writes them.
// Kept apart from `comms-translation.ts` so the language vocabulary every
// conversation and contact record carries does not bring the model-tier plan
// with it into the admin's start-up script.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/**
 * A team's translation policy. Translations run on a tier of the
 * organisation's models (`modelTier`), resolved under the team's residency
 * like an agent's; `availableTiers` are the tiers this team is offered, empty
 * for a reader who cannot manage the team.
 */
export const CommsTranslationSettingsSchema = z.object({
  teamId: z.string().uuid(),
  enabled: z.boolean(),
  modelTier: AgentModelTierSchema.nullable(),
  revision: z.number().int().positive(),
  canManage: z.boolean(),
  availableTiers: z.array(ModelTierOfferSchema),
}).strict()
export type CommsTranslationSettings = z.infer<typeof CommsTranslationSettingsSchema>

export const UpdateCommsTranslationSettingsSchema = z.object({
  enabled: z.boolean(),
  modelTier: AgentModelTierSchema.nullable(),
  expectedRevision: z.number().int().positive(),
}).strict().superRefine((value, context) => {
  if (value.enabled && !value.modelTier) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['modelTier'],
      message: 'An enabled translation policy requires a level',
    })
  }
})
export type UpdateCommsTranslationSettings = z.infer<
  typeof UpdateCommsTranslationSettingsSchema
>
