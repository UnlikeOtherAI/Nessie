import { z } from 'zod'
import { ExecutorInferenceSourceSchema, PersonalInferenceAuthoritySchema } from '@nessie/executor-protocol/personal-inference-authority'

/** The durable run contract follows the original admission through continuations and utilities. */
export const PersonalInferenceRunSnapshotSchema = z.object({
  version: z.literal(1),
  inferenceSource: ExecutorInferenceSourceSchema.options[1],
  personalAuthority: PersonalInferenceAuthoritySchema,
  provider: z.literal('executor/chatgpt'),
  modelName: z.string().min(1).max(200),
  providerModelId: z.string().min(1).max(200),
  modelDigest: z.string().regex(/^[a-f0-9]{64}$/u),
  bindingId: z.string().uuid(), bindingRevision: z.number().int().positive(),
  hostId: z.string().uuid(), hostEpoch: z.number().int().positive(),
  contextWindowTokens: z.number().int().positive(),
  naturalMaxOutputTokens: z.number().int().positive(),
}).strict()
export type PersonalInferenceRunSnapshot = z.infer<typeof PersonalInferenceRunSnapshotSchema>

/** Captured by the trusted dispatcher, never supplied by a model or receipt. */
export const PersonalInferenceDelegationSnapshotSchema = z.object({
  delegationId: z.string().uuid(), executorId: z.string().uuid(),
  parentConnectionEpoch: z.string().regex(/^[1-9][0-9]{0,18}$/u),
  publicKeyFingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
}).strict()
export type PersonalInferenceDelegationSnapshot = z.infer<typeof PersonalInferenceDelegationSnapshotSchema>
