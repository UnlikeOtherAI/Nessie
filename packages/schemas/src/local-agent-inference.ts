import { z } from 'zod'

import { PaginationMetaSchema } from './api.js'
import { LocalInferenceResourceControlSchema } from './local-inference-resource.js'
import {
  ModelCapabilitySnapshotSchema,
  ProviderMessageSchema,
  ProviderToolCallSchema,
  ToolSchemaDescriptorSchema,
} from './inference-core.js'
import { NonEmptyStringSchema, TimestampSchema } from './schema-primitives.js'

/**
 * Contracts for the owner-host-only local Ollama lane.  This is deliberately
 * separate from `local-inference.ts`: that module is a curated download
 * catalogue, whereas these values are observations made by a person's host.
 */
export const LocalInferenceTransportSchema = z.enum(['executor', 'desktop'])
export type LocalInferenceTransport = z.infer<typeof LocalInferenceTransportSchema>

/** The single version both the executor and Desktop-host bridge speak. */
export const LOCAL_INFERENCE_PROTOCOL_VERSION = 1

const LocalInferenceDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const LocalInferenceMachineSignatureSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .min(64)
  .max(128)

/**
 * Each host message has an independent sequence lane.  A poll may wait without
 * delaying a cancellation or liveness update, but cannot be replayed as one.
 */
export const LocalInferenceEnvelopePurposeSchema = z.enum([
  'resource',
  'termination',
  'claim',
  'heartbeat',
  'poll',
  'control',
  'frames',
  'result',
  'goodbye',
  'consent_display',
])
export type LocalInferenceEnvelopePurpose = z.infer<typeof LocalInferenceEnvelopePurposeSchema>

/**
 * The body travels beside this header, but only its canonical digest is signed.
 * Routes still parse their own purpose-specific bounded body before acting.
 */
export const LocalInferenceEnvelopeCoreSchema = z.object({
  bodyDigest: LocalInferenceDigestSchema,
  connectionEpoch: z.string().regex(/^[1-9][0-9]{0,18}$/),
  /**
   * Present only for executor hosts. It pins the local-host request to the
   * current executor daemon claim, so an older process with the same machine
   * key is fenced immediately when the executor reconnects elsewhere.
   */
  executorConnectionEpoch: z.string().regex(/^[1-9][0-9]{0,18}$/).optional(),
  hostId: z.string().uuid(),
  organizationId: z.string().uuid(),
  protocolVersion: z.literal(LOCAL_INFERENCE_PROTOCOL_VERSION),
  purpose: LocalInferenceEnvelopePurposeSchema,
  sentAt: z.string().datetime({ offset: true }).max(40),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict()
export type LocalInferenceEnvelopeCore = z.infer<typeof LocalInferenceEnvelopeCoreSchema>
export type LocalInferenceEnvelopeCoreInput = z.input<typeof LocalInferenceEnvelopeCoreSchema>

export const LocalInferenceSignedEnvelopeSchema = LocalInferenceEnvelopeCoreSchema.extend({
  signature: LocalInferenceMachineSignatureSchema,
}).strict()
export type LocalInferenceSignedEnvelope = z.infer<typeof LocalInferenceSignedEnvelopeSchema>

export const LocalInferenceBindingStatusSchema = z.enum([
  'pending',
  'consented_pending_activation',
  'active',
  'needs_rebinding',
  'revoked',
])
export type LocalInferenceBindingStatus = z.infer<typeof LocalInferenceBindingStatusSchema>

export const AgentAvailabilitySchema = z.enum(['online', 'offline', 'unknown'])
export type AgentAvailability = z.infer<typeof AgentAvailabilitySchema>

export const LocalInferenceAvailabilityReasonSchema = z.enum([
  'unconfigured',
  'pending_consent',
  'connecting',
  'offline',
  'paused',
  'model_missing',
  'model_changed',
  'incompatible',
  'policy_denied',
  'needs_reauthorization',
  'entitlement_unavailable',
  'revoked',
  'ready',
  'busy',
])
export type LocalInferenceAvailabilityReason = z.infer<
  typeof LocalInferenceAvailabilityReasonSchema
>

const LocalSocketSchema = z.union([
  z.literal('http://127.0.0.1:11434'),
  z.literal('http://[::1]:11434'),
  z.string().regex(/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}$/),
])

export const ObservedLocalModelSchema = z.object({
  // `thinking` is Ollama's own advertised capability, read from `/api/show`;
  // it is the only per-model reasoning discovery any provider offers.
  capabilities: z.array(z.enum(['text', 'tools', 'json_schema', 'thinking'])).max(16),
  /** Owner-authored endpoint manifest; absent identifies an observed Ollama weights manifest. */
  identitySource: z.literal('owner_configuration').optional(),
  modelRevision: NonEmptyStringSchema.max(256).optional(),
  manifestDigest: z.string().regex(/^[a-f0-9]{64}$/),
  name: NonEmptyStringSchema.max(200),
  numCtxCap: z.number().int().positive().max(1_000_000).nullable(),
  maxOutputTokens: z.number().int().positive().max(100_000).optional(),
  remoteHost: z.string().max(512).nullable(),
  remoteModel: z.string().max(512).nullable(),
  reportedAt: TimestampSchema,
  sizeBytes: z.number().int().nonnegative().nullable(),
}).superRefine((model, ctx) => {
  if (model.identitySource === 'owner_configuration'
    && (!model.modelRevision || model.numCtxCap === null || model.maxOutputTokens === undefined
      || model.maxOutputTokens >= model.numCtxCap)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Owner-configured model needs revision, context and output limits' })
  }
})
export type ObservedLocalModel = z.infer<typeof ObservedLocalModelSchema>

export const LocalInferenceHostSchema = z.object({
  availability: AgentAvailabilitySchema,
  canonicalSocket: LocalSocketSchema.nullable(),
  /** The owned executor detail doorway, present only for executor transport. */
  executorId: z.string().uuid().nullable(),
  id: z.string().uuid(),
  lastSeenAt: TimestampSchema.nullable(),
  models: z.array(ObservedLocalModelSchema).max(100),
  paused: z.boolean(),
  resource: LocalInferenceResourceControlSchema.optional(),
  status: LocalInferenceBindingStatusSchema.or(z.literal('unconfigured')),
  transport: LocalInferenceTransportSchema,
})
export type LocalInferenceHost = z.infer<typeof LocalInferenceHostSchema>

export const LocalInferenceHostListSchema = z.object({
  hosts: z.array(LocalInferenceHostSchema),
  meta: PaginationMetaSchema,
})

export const LocalInferenceMessageSchema = ProviderMessageSchema

/** The effort vocabulary OpenAI-compatible servers accept for `reasoning_effort`. */
export const LocalInferenceReasoningEffortSchema = z.enum(['low', 'medium', 'high'])
export type LocalInferenceReasoningEffort = z.infer<typeof LocalInferenceReasoningEffortSchema>

export const LocalInferenceAttemptRequestSchema = z.object({
  attemptId: z.string().uuid(),
  bindingId: z.string().uuid(),
  bindingRevision: z.number().int().positive(),
  deadlineAt: TimestampSchema,
  hostEpoch: z.number().int().positive(),
  hostId: z.string().uuid(),
  invocationId: NonEmptyStringSchema.max(160),
  // Main conversational inference omits an application output ceiling. A
  // bounded operational caller may still supply one explicitly.
  maxOutputTokens: z.number().int().positive().max(100_000).optional(),
  messages: z.array(LocalInferenceMessageSchema).max(1_000),
  modelDigest: z.string().regex(/^[a-f0-9]{64}$/),
  modelName: NonEmptyStringSchema.max(200),
  numCtx: z.number().int().positive().max(1_000_000),
  protocolVersion: z.literal(1),
  runId: z.string().uuid(),
  runFence: NonEmptyStringSchema.max(160),
  // Whether the worker wants the model's separate thinking: true for a live
  // turn whose thought log can show it, absent/false for silent utility calls
  // and for an agent whose effort is `none`. A host only honours it for a
  // model that advertises the `thinking` capability. Optional so an older
  // host reads the request unchanged.
  thinking: z.boolean().optional(),
  // How hard the model should think on a turn that asked for thinking: the
  // agent's effort as a connector receives it. An owner-configured OpenAI
  // endpoint passes it on as `reasoning_effort`; Ollama has no per-model
  // levels and ignores it. Optional so an older worker's request still parses.
  reasoningEffort: LocalInferenceReasoningEffortSchema.optional(),
  tools: z.array(ToolSchemaDescriptorSchema).max(128),
})
export type LocalInferenceAttemptRequest = z.infer<typeof LocalInferenceAttemptRequestSchema>

/**
 * A model's tool-call arguments that were not a JSON object arrive under this
 * one key, so the worker's tool gate answers the slip with a correctable tool
 * result the model can read, instead of the host failing the whole attempt.
 */
export const LOCAL_INFERENCE_MALFORMED_ARGUMENTS_KEY = '_malformedArguments'

export const LocalInferenceResultSchema = z.object({
  capability: ModelCapabilitySnapshotSchema,
  content: z.string().max(512 * 1024).nullable(),
  finishReason: z.enum(['stop', 'length', 'tool-call', 'error', 'other']),
  modelDigest: z.string().regex(/^[a-f0-9]{64}$/),
  // The model's separate thinking, joined. Optional so a receipt from an
  // older host still parses; absent when the attempt did not ask for it.
  reasoning: z.string().max(512 * 1024).nullable().optional(),
  remoteHost: z.string().max(512).nullable(),
  remoteModel: z.string().max(512).nullable(),
  toolCalls: z.array(ProviderToolCallSchema).max(128),
  usage: z.object({
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
  }),
})
export type LocalInferenceResult = z.infer<typeof LocalInferenceResultSchema>

/** A host receives only one leased attempt at a time; an empty poll body is
 * still signed so a captured request cannot be replayed under another route. */
export const LocalInferenceAttemptPollSchema = z.object({ requestId: z.string().uuid() }).strict()

/** A running host polls this independently of output frames, so a cancelled
 * run can abort a blocked literal-loopback response before its next token. */
export const LocalInferenceAttemptControlSchema = z.object({
  attemptId: z.string().uuid(),
  dispatchFence: z.number().int().positive(),
}).strict()
export type LocalInferenceAttemptControl = z.infer<typeof LocalInferenceAttemptControlSchema>

/** A process-bound host sends this on orderly exit so presence becomes offline
 * immediately; an old epoch cannot disconnect a newly claimed host. */
export const LocalInferenceGoodbyeSchema = z.object({
  reason: z.enum(['desktop_exit', 'executor_shutdown']),
  receipt: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
export type LocalInferenceGoodbye = z.infer<typeof LocalInferenceGoodbyeSchema>

/** An opaque, one-use challenge is the only input to a connection claim. */
export const LocalInferenceDaemonChallengeSchema = z.object({
  challenge: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
  expiresAt: TimestampSchema,
})

export const LocalInferenceDaemonConnectionSchema = z.object({
  connectionEpoch: z.string().regex(/^[1-9][0-9]{0,18}$/),
  serverTime: TimestampSchema,
})

/**
 * An already-paired executor asks for its one local-inference host record
 * through its daemon key.  This is deliberately not an enrollment API: it
 * neither accepts a host label nor lets the daemon choose a custodian.
 */
export const LocalInferenceExecutorHostRequestSchema = z.object({
  connectionEpoch: z.string().regex(/^[1-9][0-9]{0,18}$/),
  executorId: z.string().uuid(),
  observedAt: TimestampSchema,
  signature: LocalInferenceMachineSignatureSchema,
}).strict()
export type LocalInferenceExecutorHostRequest = z.infer<
  typeof LocalInferenceExecutorHostRequestSchema
>

export const LocalInferenceExecutorHostSchema = z.object({
  connectionEpoch: z.string().regex(/^[1-9][0-9]{0,18}$/),
  hostId: z.string().uuid(),
  organizationId: z.string().uuid(),
}).strict()
export type LocalInferenceExecutorHost = z.infer<typeof LocalInferenceExecutorHostSchema>

const LocalInferenceFrameDataSchema = z.string()
  .min(1)
  .max(21_848) // base64url encoding of a 16 KiB frame
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine((value) => value.length % 4 !== 1, 'Invalid base64url frame encoding')
  .refine((value) => Math.floor(value.length * 3 / 4) <= 16 * 1024, 'Frame exceeds decoded limit')

export const LocalInferenceAttemptFrameSchema = z.object({
  attemptId: z.string().uuid(),
  data: LocalInferenceFrameDataSchema,
  dispatchFence: z.number().int().positive(),
  sequence: z.number().int().positive(),
}).strict()
export type LocalInferenceAttemptFrame = z.infer<typeof LocalInferenceAttemptFrameSchema>

export const LocalInferenceAttemptResultReceiptSchema = z.object({
  attemptId: z.string().uuid(),
  dispatchFence: z.number().int().positive(),
  result: LocalInferenceResultSchema,
}).strict()
export type LocalInferenceAttemptResultReceipt = z.infer<
  typeof LocalInferenceAttemptResultReceiptSchema
>

/** JSON limits are enforced before the encrypted payload is persisted. */
export const LOCAL_INFERENCE_MAX_REQUEST_BYTES = 2 * 1024 * 1024
export const LOCAL_INFERENCE_MAX_RESULT_BYTES = 512 * 1024
export const LOCAL_INFERENCE_MAX_FRAME_BYTES = 16 * 1024
export const LOCAL_INFERENCE_MAX_UNACKNOWLEDGED_FRAME_BYTES = 128 * 1024

export const assertLocalInferenceSerializedSize = (
  value: unknown,
  maximum: number,
): void => {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > maximum) {
    throw new Error('Local inference protocol payload exceeds its bounded limit.')
  }
}

export const AgentAvailabilityProjectionSchema = z.object({
  availability: AgentAvailabilitySchema,
  reason: LocalInferenceAvailabilityReasonSchema,
  revision: z.number().int().nonnegative(),
  serverTime: TimestampSchema,
  validUntil: TimestampSchema,
})
export type AgentAvailabilityProjection = z.infer<typeof AgentAvailabilityProjectionSchema>
