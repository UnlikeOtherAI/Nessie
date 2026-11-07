import { z } from 'zod'
import { ExecutorInferenceSourceSchema, PersonalInferencePrincipalSchema } from '@nessie/executor-protocol/personal-inference-authority'

/** Product authorization only: no credential, profile, message or automation prompt. */
export const PersonalInferenceAutomationGrantSchema = z.object({
  version: z.literal(1), automationId: z.string().uuid(), revision: z.number().int().positive(),
  agentId: z.string().uuid(), principal: PersonalInferencePrincipalSchema,
  inferenceSource: ExecutorInferenceSourceSchema.options[1],
  bindingId: z.string().uuid(), bindingRevision: z.number().int().positive(), hostId: z.string().uuid(),
  modelName: z.string().min(1).max(200), modelDigest: z.string().regex(/^[a-f0-9]{64}$/u),
  backgroundConsentRevision: z.number().int().positive(),
  definitionDigest: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict()
export type PersonalInferenceAutomationGrant = z.infer<typeof PersonalInferenceAutomationGrantSchema>

/** Owner-facing permission state; no provider identity, prompt, credential or grant material. */
export const PersonalAutomationAuthorizationStatusSchema = z.object({
  eligible: z.boolean(), usesChatgpt: z.boolean(), canAuthorize: z.boolean(), canRevoke: z.boolean(),
  revision: z.number().int().nonnegative(),
  status: z.enum(['not_private', 'not_connected', 'source_unavailable', 'local_consent_required',
    'needs_authorization', 'authorized']),
}).strict()
export type PersonalAutomationAuthorizationStatus = z.infer<typeof PersonalAutomationAuthorizationStatusSchema>
