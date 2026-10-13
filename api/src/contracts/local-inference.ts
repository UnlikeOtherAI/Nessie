import {
  AgentAvailabilityProjectionSchema,
  LocalInferenceSignedEnvelopeSchema,
  LocalInferenceDaemonChallengeSchema,
  LocalInferenceDaemonConnectionSchema,
  LocalInferenceExecutorHostRequestSchema,
  LocalInferenceExecutorHostSchema,
  LocalInferenceHostListSchema,
  LocalInferenceGoodbyeSchema,
  ObservedLocalModelSchema,
} from '@nessie/schemas'
import { z } from 'zod'

export {
  AgentAvailabilityProjectionSchema,
  LocalInferenceHostListSchema,
}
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
}).strict()

export const LocalInferenceHeartbeatSchema = z.object({
  inventory: z.array(ObservedLocalModelSchema).max(100),
  paused: z.boolean(),
}).strict()

export const LocalInferenceGoodbyeRequestSchema = z.object({
  envelope: LocalInferenceSignedEnvelopeSchema,
  goodbye: LocalInferenceGoodbyeSchema,
}).strict()
