import { z } from 'zod'
import { ExecutorBrowserTargetsSchema } from './browser-target.js'
import { AgentIdSchema, ChannelIdSchema, RunIdSchema, UserIdSchema } from './ids.js'
import { ExecutorPlatformFactsSchema } from './executor-platform.js'
import { ExecutorLocalMcpReportSchema, ExecutorMcpServerNamesSchema } from './executor-mcp.js'
import { ExecutorCodingSessionsFactsSchema } from './executor-coding-sessions.js'
import { ExecutorViewerAccessSchema } from './executor-sharing.js'
import { TimestampSchema } from './schema-primitives.js'
import {
  Sha256DigestSchema,
  Base64UrlSchema,
  ExecutorIdSchema,
  ExecutorEnrollmentIdSchema,
  ExecutorSessionIdSchema,
  ExecutorCommandIdSchema,
  ExecutorAccessChangeIdSchema,
  ExecutorWorkspacePromotionIdSchema,
  ExecutorScopeSchema,
  ExecutorStatusSchema,
  ExecutorProfileSchema,
  ImplementedExecutorOperationKeySchema,
} from './executor-identity.js'
import {
  ExecutorWorkspaceFolderNamesSchema,
  ExecutorNonEmptyCommandAllowlistSchema,
} from './executor-operation-arguments.js'
import {
  ExecutorPrivateAssignmentSchema,
  ExecutorAgentOperationGrantStateSchema,
} from './executor-descriptor-contracts.js'
/** `remove` is `revoke` plus hiding the executor from people-facing reads. */
export const ExecutorLifecycleActionSchema = z.enum(['pause', 'resume', 'drain', 'revoke', 'remove'])
export type ExecutorLifecycleAction = z.infer<typeof ExecutorLifecycleActionSchema>

export const ExecutorPrivateAssignmentPrincipalSchema = z.discriminatedUnion(
  'principalKind',
  [
    z.object({ principalKind: z.literal('user'), userId: UserIdSchema }).strict(),
    z.object({ principalKind: z.literal('agent'), agentId: AgentIdSchema }).strict(),
  ],
)
export type ExecutorPrivateAssignmentPrincipal = z.infer<
  typeof ExecutorPrivateAssignmentPrincipalSchema
>

export const ExecutorAccessChangeRequestSchema = z.union([
  z.object({
    kind: z.literal('private_assignment'),
    action: z.literal('set'),
    assignment: ExecutorPrivateAssignmentSchema,
  }).strict(),
  z.object({
    kind: z.literal('private_assignment'),
    action: z.literal('remove'),
    principal: ExecutorPrivateAssignmentPrincipalSchema,
  }).strict(),
  z.object({
    kind: z.literal('agent_operation_grant'),
    agentId: AgentIdSchema,
    operationKey: ImplementedExecutorOperationKeySchema,
    state: ExecutorAgentOperationGrantStateSchema,
  }).strict(),
  // The whole suite in one prepared change. It names no operation key on
  // purpose: the set is derived at apply time from the revision the person
  // reviewed, so a change prepared before a revision landed cannot grant an
  // operation that revision does not offer.
  z.object({
    kind: z.literal('agent_executor_grant'),
    agentId: AgentIdSchema,
    state: ExecutorAgentOperationGrantStateSchema,
  }).strict(),
  z.object({
    kind: z.literal('agent_executor_access'),
    agentId: AgentIdSchema,
    state: ExecutorAgentOperationGrantStateSchema,
  }).strict(),
  z.object({
    kind: z.literal('lifecycle'),
    action: ExecutorLifecycleActionSchema,
  }).strict(),
  z.object({
    kind: z.literal('descriptor_review'),
    revision: z.number().int().positive(),
    status: z.enum(['active', 'disabled']),
  }).strict(),
])
export type ExecutorAccessChangeRequest = z.infer<
  typeof ExecutorAccessChangeRequestSchema
>

export const ExecutorAccessChangeConfirmationSchema = z
  .object({
    accessChangeId: ExecutorAccessChangeIdSchema,
    confirmationToken: Base64UrlSchema.min(32),
    verificationChallengeId: z.string().uuid().optional(),
  })
  .strict()
export type ExecutorAccessChangeConfirmation = z.infer<
  typeof ExecutorAccessChangeConfirmationSchema
>

export const ExecutorRecordResponseSchema = z.object({
  sharedWithTeam: z.boolean().optional(),
  // On the person's own list only: whether they paired this machine, which
  // splits Your computers into Mine and Shared with me.
  pairedByViewer: z.boolean().optional(),
  // On list reads only: how the reader reaches it (theirs, a person's share,
  // the whole team, or a project), so the list can say so without a second read.
  viewerAccess: ExecutorViewerAccessSchema.optional(),
  id: ExecutorIdSchema,
  scope: ExecutorScopeSchema,
  label: z.string().min(1),
  profiles: z.array(ExecutorProfileSchema),
  // Absent until the paired daemon submits its first descriptor. Read-only:
  // the host states these facts under its own signature and no API caller can
  // write them.
  platformFacts: ExecutorPlatformFactsSchema.optional(),
  machineKeyFingerprint: z.string().optional(),
  status: ExecutorStatusSchema,
  authorizationRevision: z.number().int().positive(),
  lastSeenAt: TimestampSchema.optional(),
  statusDetail: z.string().optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type ExecutorRecordResponse = z.infer<typeof ExecutorRecordResponseSchema>

export const ExecutorPairingInvitationResponseSchema = z.object({
  enrollmentId: ExecutorEnrollmentIdSchema,
  challenge: z.string().min(32),
  expiresAt: TimestampSchema,
  // The origin the paired daemon must call. It is a deployment fact, not a
  // browser one: the executor runs outside the browser and so cannot reach the
  // admin's `/api` dev proxy. Optional because only the operator-declared
  // public origin may fill it, and a local deployment that has declared none
  // leaves the client to fall back to its own build-time configuration.
  apiBaseUrl: z.string().url().optional(),
})
export type ExecutorPairingInvitationResponse = z.infer<
  typeof ExecutorPairingInvitationResponseSchema
>

export const ExecutorCreateResponseSchema = z.object({
  executor: ExecutorRecordResponseSchema,
  invitation: ExecutorPairingInvitationResponseSchema,
})
export type ExecutorCreateResponse = z.infer<typeof ExecutorCreateResponseSchema>

export const PendingExecutorEnrollmentResponseSchema = z.object({
  executorId: ExecutorIdSchema,
  fingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  descriptorDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  expiresAt: TimestampSchema,
})
export type PendingExecutorEnrollmentResponse = z.infer<
  typeof PendingExecutorEnrollmentResponseSchema
>

export const ExecutorPrivateAssignmentResponseSchema = z.discriminatedUnion(
  'principalKind',
  [
    z.object({
      principalKind: z.literal('user'),
      role: z.enum(['use', 'admin']),
      userId: UserIdSchema,
    }).strict(),
    z.object({
      agentId: AgentIdSchema,
      principalKind: z.literal('agent'),
      role: z.literal('use'),
    }).strict(),
  ],
)
export type ExecutorPrivateAssignmentResponse = z.infer<
  typeof ExecutorPrivateAssignmentResponseSchema
>

/** A reviewed, signed local policy proposal. The raw signature remains server-only. */
export const ExecutorDescriptorReviewResponseSchema = z.object({
  // Projected verbatim from the signed descriptor, so a reviewer approving
  // `command.run` reads the programs they are approving rather than only the
  // digest that covers them. Absent exactly when the descriptor named none —
  // which permits none — and never an empty array, because that would be a
  // third reading of a two-state fact.
  commandAllowlist: ExecutorNonEmptyCommandAllowlistSchema.optional(),
  // The built-in coding bridge's power facts, verbatim: offering it or widening
  // it is a revision, and a coding agent acts with the machine owner's full
  // authority. Absent exactly when the descriptor does not offer the bridge.
  codingSessions: ExecutorCodingSessionsFactsSchema.optional(),
  localPolicyDigest: Sha256DigestSchema,
  // Projected for the same reason as the programs and the folders: naming a
  // local MCP server changes the digest, so it is a revision somebody
  // approves, and a reviewer should read which servers they are approving.
  // Names only — how each one starts stays on the host.
  mcpServers: ExecutorMcpServerNamesSchema.optional(),
  browserTargets: ExecutorBrowserTargetsSchema.optional(),
  operationKeys: z.array(ImplementedExecutorOperationKeySchema).min(1).max(100),
  profiles: z.array(ExecutorProfileSchema).min(1).max(10),
  reviewStatus: z.enum(['pending_review', 'active', 'disabled']),
  revision: z.number().int().positive(),
  // Projected for the same reason as the programs: adding a folder changes the
  // digest, so it is a revision somebody approves, and a reviewer should read
  // which folders they are approving. Names only — the host paths stay on the
  // machine. Absent on a descriptor signed before folders had names, which
  // describes exactly one folder.
  workspaceFolders: ExecutorWorkspaceFolderNamesSchema.optional(),
}).strict()
export type ExecutorDescriptorReviewResponse = z.infer<
  typeof ExecutorDescriptorReviewResponseSchema
>

export const ExecutorSessionStatusSchema = z.enum([
  'pending',
  'active',
  'attention',
  'detached',
  'stopped',
  'failed',
])
export type ExecutorSessionStatus = z.infer<typeof ExecutorSessionStatusSchema>

export const ExecutorSessionSummaryResponseSchema = z.object({
  createdAt: TimestampSchema,
  id: ExecutorSessionIdSchema,
  originChannelId: ChannelIdSchema.optional(),
  profile: ExecutorProfileSchema,
  runId: RunIdSchema.optional(),
  status: ExecutorSessionStatusSchema,
  updatedAt: TimestampSchema,
}).strict()
export type ExecutorSessionSummaryResponse = z.infer<typeof ExecutorSessionSummaryResponseSchema>

export const ExecutorAccessViewResponseSchema = z.object({
  canManage: z.boolean(),
  executorId: ExecutorIdSchema,
  effectiveAccess: z.object({
    organizationRole: z.enum(['owner', 'admin', 'member', 'viewer']).nullable(),
    privateAssignment: z.enum(['none', 'use', 'admin']),
    projectRole: z.enum(['owner', 'admin', 'member', 'viewer']).nullable(),
  }).strict(),
  descriptorRevisions: z.array(ExecutorDescriptorReviewResponseSchema).max(20).optional(),
  /**
   * The daemon's last observation of its named MCP servers, and for Kelpie the
   * browsers it found. Absent means this executor has never reported — a
   * daemon too old, or one that has never connected. An empty array means it
   * reports and names no server. The two must never render alike.
   */
  localMcp: ExecutorLocalMcpReportSchema.optional(),
  /** When that observation was taken, so a reader can tell fresh from stale. */
  localMcpObservedAt: TimestampSchema.optional(),
  operationGrants: z.array(z.object({
    agentId: AgentIdSchema,
    operationKey: ImplementedExecutorOperationKeySchema,
    state: ExecutorAgentOperationGrantStateSchema,
    updatedAt: TimestampSchema,
  }).strict()).optional(),
  privateAssignments: z.array(ExecutorPrivateAssignmentResponseSchema).optional(),
  sessions: z.array(ExecutorSessionSummaryResponseSchema).max(20).optional(),
})
export type ExecutorAccessViewResponse = z.infer<
  typeof ExecutorAccessViewResponseSchema
>

/** A content-free, human-reviewable COW change summary. */
export const ExecutorWorkspaceReviewChangeSchema = z.object({
  byteCount: z.number().int().nonnegative(),
  kind: z.enum(['created', 'modified', 'deleted']),
  path: z.string().min(1).max(1_024),
}).strict()
export type ExecutorWorkspaceReviewChange = z.infer<typeof ExecutorWorkspaceReviewChangeSchema>

export const ExecutorWorkspaceReviewRecordResponseSchema = z.object({
  acknowledgedAt: TimestampSchema,
  changes: z.array(ExecutorWorkspaceReviewChangeSchema).max(100),
  commandId: ExecutorCommandIdSchema,
  manifestDigest: Sha256DigestSchema,
  runId: RunIdSchema,
}).strict()
export type ExecutorWorkspaceReviewRecordResponse = z.infer<
  typeof ExecutorWorkspaceReviewRecordResponseSchema
>

/** A review may be promoted only by the user whose run produced it. */
export const OriginatingExecutorWorkspaceReviewRecordResponseSchema =
  ExecutorWorkspaceReviewRecordResponseSchema.extend({
    executorId: ExecutorIdSchema,
  }).strict()
export type OriginatingExecutorWorkspaceReviewRecordResponse = z.infer<
  typeof OriginatingExecutorWorkspaceReviewRecordResponseSchema
>

export const ExecutorWorkspacePromotionPrepareRequestSchema = z.object({
  reviewCommandId: ExecutorCommandIdSchema,
}).strict()
export type ExecutorWorkspacePromotionPrepareRequest = z.infer<
  typeof ExecutorWorkspacePromotionPrepareRequestSchema
>

export const PreparedExecutorWorkspacePromotionResponseSchema = z.object({
  changeCount: z.number().int().nonnegative().max(100),
  confirmationToken: Base64UrlSchema.min(32),
  executorId: ExecutorIdSchema,
  expiresAt: TimestampSchema,
  manifestDigest: Sha256DigestSchema,
  promotionId: ExecutorWorkspacePromotionIdSchema,
  runId: RunIdSchema,
}).strict()
export type PreparedExecutorWorkspacePromotionResponse = z.infer<
  typeof PreparedExecutorWorkspacePromotionResponseSchema
>

export const ExecutorWorkspacePromotionRecordResponseSchema = z.object({
  changeCount: z.number().int().nonnegative().max(100),
  executorId: ExecutorIdSchema,
  expiresAt: TimestampSchema,
  manifestDigest: Sha256DigestSchema,
  promotionId: ExecutorWorkspacePromotionIdSchema,
  requiresFreshVerification: z.literal(true),
  runId: RunIdSchema,
  status: z.enum(['pending', 'confirmed', 'consumed', 'rejected', 'expired']),
}).strict()
export type ExecutorWorkspacePromotionRecordResponse = z.infer<
  typeof ExecutorWorkspacePromotionRecordResponseSchema
>

export const ExecutorSsoVerificationSchema = z.object({
  challengeId: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
  twoFactorCode: z.string().regex(/^\d{6}$/).optional(),
}).strict()
export type ExecutorSsoVerification = z.infer<typeof ExecutorSsoVerificationSchema>

export const ExecutorVerificationChallengeSchema = z.object({
  challengeId: z.string().uuid(), expiresAt: TimestampSchema, twoFactorRequired: z.boolean(),
})

export const ExecutorAccessChangeResponseSchema = z.object({
  accessChangeId: ExecutorAccessChangeIdSchema,
  executorId: ExecutorIdSchema,
  change: z.record(z.string(), z.unknown()),
  expiresAt: TimestampSchema,
  requiresFreshVerification: z.boolean(),
  verificationMethod: z.enum(['password', 'sso_code', 'unavailable']).optional(),
  status: z.enum(['pending', 'confirmed', 'rejected', 'expired', 'consumed']),
})
export type ExecutorAccessChangeResponse = z.infer<
  typeof ExecutorAccessChangeResponseSchema
>

export const PreparedExecutorAccessChangeResponseSchema = z.object({
  accessChangeId: ExecutorAccessChangeIdSchema,
  confirmationToken: Base64UrlSchema.min(32),
  executorId: ExecutorIdSchema,
  expiresAt: TimestampSchema,
  requiresFreshVerification: z.boolean(),
})
export type PreparedExecutorAccessChangeResponse = z.infer<
  typeof PreparedExecutorAccessChangeResponseSchema
>
