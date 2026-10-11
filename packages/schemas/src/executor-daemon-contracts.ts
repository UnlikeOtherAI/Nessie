import { z } from 'zod'
import { AgentIdSchema, ProjectIdSchema, RunIdSchema, TaskIdSchema } from './ids.js'
import { ExecutorLocalMcpReportSchema } from './executor-mcp.js'
import { ExecutorCodingSessionCloseListSchema } from './executor-coding-sessions.js'
import { CHAT_MESSAGE_MAX_CHARS } from './messaging.js'
import { TimestampSchema } from './schema-primitives.js'
import {
  Sha256DigestSchema,
  EXECUTOR_DESCRIPTOR_OPERATION_MAXIMUM,
  Base64UrlSchema,
  ExecutorDaemonSignatureSchema,
  ExecutorDaemonChallengeTokenSchema,
  NonEmptyRecordSchema,
  ExecutorIdSchema,
  ExecutorEnrollmentIdSchema,
  ExecutorBindingIdSchema,
  ExecutorCommandIdSchema,
  ExecutorScopeKindSchema,
  ExecutorStatusSchema,
  type ImplementedExecutorOperationKey,
  ImplementedExecutorOperationKeySchema,
} from './executor-identity.js'
import { ExecutorSignedDescriptorSchema } from './executor-descriptor-contracts.js'
export const ExecutorEnrollmentRequestSchema = z
  .object({
    enrollmentId: ExecutorEnrollmentIdSchema,
    challenge: Base64UrlSchema.min(32),
    machinePublicKey: Base64UrlSchema.min(32),
    descriptor: ExecutorSignedDescriptorSchema,
    proof: Base64UrlSchema.min(32),
  })
  .strict()
export type ExecutorEnrollmentRequest = z.infer<
  typeof ExecutorEnrollmentRequestSchema
>

export const ExecutorDaemonClaimRequestSchema = z.object({
  challenge: ExecutorDaemonChallengeTokenSchema,
  executorId: ExecutorIdSchema,
  signature: ExecutorDaemonSignatureSchema,
}).strict()
export type ExecutorDaemonClaimRequest = z.infer<typeof ExecutorDaemonClaimRequestSchema>

export const ExecutorDaemonHeartbeatRequestSchema = z.object({
  connectionEpoch: z.string().regex(/^\d+$/),
  executorId: ExecutorIdSchema,
  /**
   * What the daemon last observed about each MCP server its policy names —
   * whether it is installed, which version, and for Kelpie which browsers
   * answered on the network. It rides the heartbeat because it changes without
   * a policy change: installing Kelpie must not cost a reviewed revision.
   *
   * Absent means a daemon too old to report. An empty array means a daemon
   * that reports and names no server. The signed payload includes this field
   * exactly when it is present, so an older daemon's signature still verifies.
   */
  localMcp: ExecutorLocalMcpReportSchema.optional(),
  observedAt: TimestampSchema,
  signature: ExecutorDaemonSignatureSchema,
}).strict()
export type ExecutorDaemonHeartbeatRequest = z.infer<typeof ExecutorDaemonHeartbeatRequestSchema>

/** A connected daemon may advertise a newer signed local-policy descriptor. */
export const ExecutorDaemonDescriptorRequestSchema = z.object({
  connectionEpoch: z.string().regex(/^\d+$/),
  descriptor: ExecutorSignedDescriptorSchema,
  executorId: ExecutorIdSchema,
}).strict()
export type ExecutorDaemonDescriptorRequest = z.infer<typeof ExecutorDaemonDescriptorRequestSchema>

export const ExecutorDaemonCommandPollRequestSchema = z.object({
  connectionEpoch: z.string().regex(/^\d+$/),
  executorId: ExecutorIdSchema,
  observedAt: TimestampSchema,
  signature: ExecutorDaemonSignatureSchema,
}).strict()
export type ExecutorDaemonCommandPollRequest = z.infer<
  typeof ExecutorDaemonCommandPollRequestSchema
>

export const ExecutorDaemonChallengeResponseSchema = z.object({
  challenge: ExecutorDaemonChallengeTokenSchema,
  expiresAt: TimestampSchema,
}).strict()
export type ExecutorDaemonChallengeResponse = z.infer<typeof ExecutorDaemonChallengeResponseSchema>

export const ExecutorDaemonConnectionResponseSchema = z.object({
  connectionEpoch: z.string().regex(/^\d+$/),
  status: ExecutorStatusSchema,
}).strict()
export type ExecutorDaemonConnectionResponse = z.infer<typeof ExecutorDaemonConnectionResponseSchema>

/**
 * The heartbeat answers with the connection, and with the coding sessions the
 * daemon must close: a lease that ended, access revoked, an executor paused, a
 * person's Close. The daemon reads `codingSessionClose` on its own, so a
 * field it does not know yet never fails its heartbeat.
 */
export const ExecutorDaemonHeartbeatResponseSchema = ExecutorDaemonConnectionResponseSchema.extend({
  codingSessionClose: ExecutorCodingSessionCloseListSchema.optional(),
  existingSessionsAllowed: z.boolean().optional(),
}).strict()
export type ExecutorDaemonHeartbeatResponse = z.infer<typeof ExecutorDaemonHeartbeatResponseSchema>

export const ExecutorDaemonDescriptorResponseSchema = z.object({
  reviewStatus: z.enum(['pending_review', 'active', 'disabled']),
  revision: z.number().int().positive(),
}).strict()
export type ExecutorDaemonDescriptorResponse = z.infer<
  typeof ExecutorDaemonDescriptorResponseSchema
>

export const ExecutorAvailabilityReasonSchema = z.enum([
  'ready',
  'executor_not_discoverable',
  'executor_offline',
  'scope_mismatch',
  'operation_ungranted',
  'logical_tool_ungranted',
  'descriptor_unreviewed',
  'local_policy_denied',
  'credential_unavailable',
])
export type ExecutorAvailabilityReason = z.infer<
  typeof ExecutorAvailabilityReasonSchema
>

export const ExecutorCandidateHandleSchema = z
  .string()
  .min(32)
  .max(512)
  .brand<'ExecutorCandidateHandle'>()
export type ExecutorCandidateHandle = z.infer<typeof ExecutorCandidateHandleSchema>

export const ExecutorAvailabilityRequestSchema = z
  .object({
    agentId: AgentIdSchema,
    operationKeys: z.array(ImplementedExecutorOperationKeySchema).min(1).max(EXECUTOR_DESCRIPTOR_OPERATION_MAXIMUM),
    projectId: ProjectIdSchema.optional(),
    runId: RunIdSchema.optional(),
  })
  .strict()
export type ExecutorAvailabilityRequest = z.infer<
  typeof ExecutorAvailabilityRequestSchema
>

export const ExecutorAvailabilityCandidateSchema = z
  .object({
    handle: ExecutorCandidateHandleSchema,
    operationKeys: z.array(ImplementedExecutorOperationKeySchema).min(1).max(EXECUTOR_DESCRIPTOR_OPERATION_MAXIMUM),
    readiness: z.literal('ready'),
    scopeKind: ExecutorScopeKindSchema,
    expiresAt: TimestampSchema,
  })
  .strict()
export type ExecutorAvailabilityCandidate = z.infer<
  typeof ExecutorAvailabilityCandidateSchema
>

export const ExecutorAvailabilityExplanationSchema = z
  .object({
    readiness: z.literal('unavailable'),
    reason: ExecutorAvailabilityReasonSchema.exclude(['ready']),
  })
  .strict()
export type ExecutorAvailabilityExplanation = z.infer<
  typeof ExecutorAvailabilityExplanationSchema
>

export const ExecutorAvailabilityResponseSchema = z
  .object({
    candidates: z.array(ExecutorAvailabilityCandidateSchema).max(100),
    explanations: z.array(ExecutorAvailabilityExplanationSchema).max(16),
  })
  .strict()
export type ExecutorAvailabilityResponse = z.infer<
  typeof ExecutorAvailabilityResponseSchema
>

export const ExecutorRunBindRequestSchema = z.object({
  candidateHandle: ExecutorCandidateHandleSchema,
  operationKey: ImplementedExecutorOperationKeySchema,
}).strict()
export type ExecutorRunBindRequest = z.infer<typeof ExecutorRunBindRequestSchema>

export const ExecutorRunBindResponseSchema = z.object({
  bindingId: ExecutorBindingIdSchema,
  capabilityRevision: z.number().int().positive(),
  fence: z.string().regex(/^\d+$/),
  operationKey: ImplementedExecutorOperationKeySchema,
  runId: RunIdSchema,
}).strict()
export type ExecutorRunBindResponse = z.infer<typeof ExecutorRunBindResponseSchema>

/** A user-directed run whose executor selection is bound before queueing. */
export const ExecutorRunLaunchRequestSchema = z.object({
  agentId: AgentIdSchema,
  candidateHandle: ExecutorCandidateHandleSchema,
  content: z.string().trim().min(1).max(CHAT_MESSAGE_MAX_CHARS),
  // Every operation in this bundle is independently re-authorized and bound
  // under the same opaque candidate. This lets draft work and its read-only
  // review stay on the same COW workspace without a model selecting a machine.
  operationKeys: z.array(ImplementedExecutorOperationKeySchema).min(1).max(4).superRefine((value, context) => {
    if (new Set(value).size !== value.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Operation keys must be unique.' })
    }
    const browserBundle: ImplementedExecutorOperationKey[] = [
      'browser.open',
      'browser.observe',
      'browser.act',
      'sandbox.stop',
    ]
    const browserRequested = value.includes('browser.open')
      || value.includes('browser.observe')
      || value.includes('browser.act')
    if (browserRequested && (
      value.length !== browserBundle.length
      || browserBundle.some((operationKey) => !value.includes(operationKey))
    )) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Browser runs are exactly browser.open, browser.observe, browser.act, and sandbox.stop.',
      })
    }
    const connectedBrowserBundle: ImplementedExecutorOperationKey[] = [
      'browser.connected.open',
      'browser.connected.observe',
      'browser.connected.act',
      'sandbox.stop',
    ]
    const connectedBrowserRequested = value.includes('browser.connected.open')
      || value.includes('browser.connected.observe')
      || value.includes('browser.connected.act')
    if (connectedBrowserRequested && (
      value.length !== connectedBrowserBundle.length
      || connectedBrowserBundle.some((operationKey) => !value.includes(operationKey))
    )) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Connected browser runs are exactly browser.connected.open, browser.connected.observe, browser.connected.act, and sandbox.stop.',
      })
    }
    const codingBundle: ImplementedExecutorOperationKey[] = [
      'coding.launch',
      'coding.observe',
      'workspace.review',
      'sandbox.stop',
    ]
    const codingRequested = value.includes('coding.launch') || value.includes('coding.observe')
    const commandBundle: ImplementedExecutorOperationKey[] = [
      'command.run',
      'workspace.review',
      'sandbox.stop',
    ]
    const commandRequested = value.includes('command.run')
    // The MCP proxy needs no sandbox and promotes nothing, so its bundle is
    // just the two operations. It stays exclusive of the others for the same
    // reason they are exclusive of each other: one run, one kind of reach.
    const mcpBundle: ImplementedExecutorOperationKey[] = ['mcp.tools', 'mcp.call']
    const mcpRequested = value.includes('mcp.tools') || value.includes('mcp.call')
    if (
      (browserRequested && (codingRequested || commandRequested || connectedBrowserRequested || mcpRequested))
      || (connectedBrowserRequested && (codingRequested || commandRequested || mcpRequested))
      || (codingRequested && (commandRequested || mcpRequested))
      || (commandRequested && mcpRequested)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Isolated browser, connected browser, coding, command, and local MCP operations cannot share one executor run.',
      })
    }
    if (mcpRequested && (
      value.length !== mcpBundle.length
      || mcpBundle.some((operationKey) => !value.includes(operationKey))
    )) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Local MCP runs are exactly mcp.tools and mcp.call.',
      })
    }
    if (codingRequested && (
      value.length !== codingBundle.length
      || codingBundle.some((operationKey) => !value.includes(operationKey))
    )) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Coding runs are exactly coding.launch, coding.observe, workspace.review, and sandbox.stop.',
      })
    }
    if (commandRequested && (
      value.length !== commandBundle.length
      || commandBundle.some((operationKey) => !value.includes(operationKey))
    )) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Command runs are exactly command.run, workspace.review, and sandbox.stop.',
      })
    }
  }),
}).strict()
export type ExecutorRunLaunchRequest = z.infer<typeof ExecutorRunLaunchRequestSchema>

export const ExecutorRunLaunchResponseSchema = z.object({
  bindings: z.array(ExecutorRunBindResponseSchema).min(1).max(4),
  messageId: z.string().uuid(),
  runId: RunIdSchema,
  taskId: TaskIdSchema,
}).strict()
export type ExecutorRunLaunchResponse = z.infer<typeof ExecutorRunLaunchResponseSchema>

export const ExecutorCommandReceiptStateSchema = z.enum([
  'accepted',
  'started',
  'result_acknowledged',
  'unknown_outcome',
])
export type ExecutorCommandReceiptState = z.infer<
  typeof ExecutorCommandReceiptStateSchema
>

export const ExecutorCommandEnvelopeSchema = z
  .object({
    commandId: ExecutorCommandIdSchema,
    bindingId: ExecutorBindingIdSchema,
    bindingFence: z.string().regex(/^\d+$/),
    capabilityRevision: z.number().int().positive(),
    operationKey: ImplementedExecutorOperationKeySchema,
    expiresAt: TimestampSchema,
    idempotencyKey: z.string().min(1).max(255),
    argumentDigest: Sha256DigestSchema,
    payload: NonEmptyRecordSchema,
  })
  .strict()
export type ExecutorCommandEnvelope = z.infer<typeof ExecutorCommandEnvelopeSchema>

export const ExecutorCommandReceiptSchema = z
  .object({
    commandId: ExecutorCommandIdSchema,
    // `unknown_outcome` is server-owned recovery state, never a daemon claim.
    state: z.enum(['accepted', 'started', 'result_acknowledged']),
    resultDigest: Sha256DigestSchema.optional(),
    occurredAt: TimestampSchema,
  })
  .strict()
export type ExecutorCommandReceipt = z.infer<typeof ExecutorCommandReceiptSchema>

export const ExecutorDaemonCommandPollResponseSchema = z.object({
  command: ExecutorCommandEnvelopeSchema.nullable(),
}).strict()
export type ExecutorDaemonCommandPollResponse = z.infer<
  typeof ExecutorDaemonCommandPollResponseSchema
>

export const ExecutorDaemonCommandReceiptRequestSchema = z.object({
  connectionEpoch: z.string().regex(/^\d+$/),
  executorId: ExecutorIdSchema,
  receipt: ExecutorCommandReceiptSchema,
  result: NonEmptyRecordSchema.optional(),
  signature: ExecutorDaemonSignatureSchema,
}).strict().superRefine((value, context) => {
  if (value.receipt.state === 'result_acknowledged' && !value.result) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A result acknowledgement requires a structured result.',
      path: ['result'],
    })
  }
  if (value.receipt.state !== 'result_acknowledged' && value.result !== undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Only a result acknowledgement may carry a result.',
      path: ['result'],
    })
  }
})
export type ExecutorDaemonCommandReceiptRequest = z.infer<
  typeof ExecutorDaemonCommandReceiptRequestSchema
>
