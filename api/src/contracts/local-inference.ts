import {
  AgentAvailabilityProjectionSchema,
  LocalInferenceSignedEnvelopeSchema,
  LocalInferenceDaemonChallengeSchema,
  LocalInferenceDaemonConnectionSchema,
  LocalInferenceExecutorHostRequestSchema,
  LocalInferenceExecutorHostSchema,
  LocalInferenceHostListSchema,
  LocalInferenceHostSchema,
  LocalInferenceGoodbyeSchema,
  LocalCliEngineSchema,
  LocalCliWithdrawReasonSchema,
  ObservedLocalModelSchema,
} from '@nessie/schemas'
import { z } from 'zod'

export {
  AgentAvailabilityProjectionSchema,
  LocalInferenceHostListSchema,
}

/**
 * The owner's own host list. A Claude Code or Codex host (`role: 'local_cli'`)
 * also names its engine, its added account and, while its computer does not
 * offer it, why (executor docs/local-cli-engines.md §1).
 */
export const LocalInferenceHostListViewSchema = LocalInferenceHostListSchema.extend({
  hosts: z.array(z.intersection(LocalInferenceHostSchema, z.object({
    modelChoice: z.object({ revision: z.number().int().positive(), modelName: z.string(), displayName: z.string(),
      manifestDigest: z.string() }).strict().nullable().optional(),
    cli: z.object({
      engine: LocalCliEngineSchema,
      profileId: z.string().uuid().nullable(),
      withdrawnReason: LocalCliWithdrawReasonSchema.nullable(),
    }).strict().optional(),
  }))),
})
export { LocalInferenceDaemonChallengeSchema, LocalInferenceDaemonConnectionSchema }
export { LocalInferenceExecutorHostSchema }

export const LocalInferenceDaemonChallengeBodySchema = z.object({
  hostId: z.string().uuid(),
}).strict()

export const LocalInferenceDaemonClaimBodySchema = z.object({
  challenge: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
  envelope: LocalInferenceSignedEnvelopeSchema,
}).strict()

export const LocalInferenceExecutorHostBodySchema = LocalInferenceExecutorHostRequestSchema

export const EnrollLocalInferenceHostBodySchema = z.object({
  displayLabel: z.string().trim().min(1).max(80),
  publicKey: z.string().trim().min(64).max(8_192),
}).strict()

export const PrepareLocalInferenceBindingBodySchema = z.object({
  hostId: z.string().uuid(),
  manifestDigest: z.string().regex(/^[a-f0-9]{64}$/),
  modelName: z.string().trim().min(1).max(200),
  /** The agent's owner lets this one team agent answer everyone on their own Codex plan. */
  ownPlanForTeam: z.literal(true).optional(),
}).strict()

export const LocalInferenceHeartbeatSchema = z.object({
  displayLabel: z.string().trim().min(1).max(80).optional(),
  inventory: z.array(ObservedLocalModelSchema).max(100),
  paused: z.boolean(),
}).strict()

export const LocalInferenceGoodbyeRequestSchema = z.object({
  envelope: LocalInferenceSignedEnvelopeSchema,
  goodbye: LocalInferenceGoodbyeSchema,
}).strict()
