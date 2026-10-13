import { z } from 'zod'
import { ExecutorInferenceSourceSchema, PersonalInferencePrincipalSchema } from './personal-inference-authority.js'

/** Product authorization only: no credential, profile, message or automation prompt. */
export const PersonalInferenceAutomationGrantSchema = z.object({
  version: z.literal(1), automationId: z.string().uuid(), revision: z.number().int().positive(),
  agentId: z.string().uuid(), principal: PersonalInferencePrincipalSchema,
  inferenceSource: ExecutorInferenceSourceSchema.options[1],
  bindingId: z.string().uuid(), bindingRevision: z.number().int().positive(), hostId: z.string().uuid(),
  modelName: z.string().min(1).max(200), modelDigest: z.string().regex(/^[a-f0-9]{64}$/u),
  backgroundConsentRevision: z.number().int().positive(),
  definitionDigest: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict().superRefine((grant, ctx) => {
  if (grant.backgroundConsentRevision !== grant.inferenceSource.consentRevision) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Local background consent does not match this source' })
  }
})
export type PersonalInferenceAutomationGrant = z.infer<typeof PersonalInferenceAutomationGrantSchema>
