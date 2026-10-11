import { z } from 'zod'
import { ExecutorBrowserTargetsSchema } from './browser-target.js'
import { AgentIdSchema, UserIdSchema } from './ids.js'
import { ExecutorPlatformSchema, ExecutorSandboxBackendSchema, ExecutorSupervisorSchema } from './executor-platform.js'
import { ExecutorMcpServerNamesSchema } from './executor-mcp.js'
import { ExecutorCodingSessionsFactsSchema } from './executor-coding-sessions.js'
import { TimestampSchema } from './schema-primitives.js'
import {
  Sha256DigestSchema,
  EXECUTOR_DESCRIPTOR_OPERATION_MAXIMUM,
  Base64UrlSchema,
  ExecutorIdSchema,
  ExecutorProfileSchema,
  ImplementedExecutorOperationKeySchema,
} from './executor-identity.js'
import {
  ExecutorWorkspaceFolderNamesSchema,
  ExecutorNonEmptyCommandAllowlistSchema,
} from './executor-operation-arguments.js'
export const ExecutorPrivateAssignmentSchema = z.discriminatedUnion(
  'principalKind',
  [
    z
      .object({
        principalKind: z.literal('user'),
        userId: UserIdSchema,
        role: z.enum(['use', 'admin']),
      })
      .strict(),
    z
      .object({
        principalKind: z.literal('agent'),
        agentId: AgentIdSchema,
        role: z.literal('use'),
      })
      .strict(),
  ],
)
export type ExecutorPrivateAssignment = z.infer<
  typeof ExecutorPrivateAssignmentSchema
>

export const ExecutorAgentOperationGrantStateSchema = z.enum(['allowed', 'denied'])
export type ExecutorAgentOperationGrantState = z.infer<
  typeof ExecutorAgentOperationGrantStateSchema
>

export const ExecutorAgentOperationGrantSchema = z
  .object({
    executorId: ExecutorIdSchema,
    agentId: AgentIdSchema,
    operationKey: ImplementedExecutorOperationKeySchema,
    state: ExecutorAgentOperationGrantStateSchema,
    authorizationRevision: z.number().int().nonnegative(),
    updatedAt: TimestampSchema,
  })
  .strict()
export type ExecutorAgentOperationGrant = z.infer<
  typeof ExecutorAgentOperationGrantSchema
>

/**
 * Protocol version 1 still carries the widened host facts. `platform`,
 * `supervisor`, and `sandboxBackend` are required, so a pre-widening descriptor
 * cannot validate and a widened one cannot be mistaken for an older grammar:
 * required fields already discriminate the two, and there has only ever been
 * one producer train (the companion ships inside the desktop app or the
 * executor package, never independently). A second version number would give
 * no reader a decision it cannot already make. A stored descriptor from before
 * the change fails closed, which is the right answer for a machine whose
 * sandbox backend is unknown; its companion proposes a new revision.
 */
export const ExecutorCapabilityDescriptorSchema = z
  .object({
    protocolVersion: z.literal(1),
    revision: z.number().int().positive(),
    profiles: z.array(ExecutorProfileSchema).min(1).max(2),
    platform: ExecutorPlatformSchema,
    supervisor: ExecutorSupervisorSchema,
    sandboxBackend: ExecutorSandboxBackendSchema,
    operationKeys: z.array(ImplementedExecutorOperationKeySchema).min(1).max(EXECUTOR_DESCRIPTOR_OPERATION_MAXIMUM),
    // Present exactly when the policy names permitted programs, so a reviewer
    // approving `command.run` reads the list they are approving rather than a
    // digest. Absent from a daemon paired before the allowlist existed; that
    // daemon runs nothing through `command.run` until its policy names one.
    commandAllowlist: ExecutorNonEmptyCommandAllowlistSchema.optional(),
    // The named host folders this executor exposes, so adding one is a revision
    // a person reviews. Only the names travel: the host paths stay local,
    // because a reviewer of an organisation-scoped executor has no business
    // reading somebody's home directory layout. Absent means the single
    // unnamed folder every pre-naming pairing has.
    workspaceFolders: ExecutorWorkspaceFolderNamesSchema.optional(),
    // The named local MCP servers this executor fronts, so adding one is a
    // revision a person reviews. Only the names travel; how the daemon starts
    // each server stays on the host. Absent means this executor fronts none.
    mcpServers: ExecutorMcpServerNamesSchema.optional(),
    browserTargets: ExecutorBrowserTargetsSchema.optional(),
    // What the built-in coding-sessions bridge may do — agents, permission
    // modes, pre-allowed tool count, root names and the digest of its host-local
    // configuration — so offering it, or widening it, is a revision a person
    // reviews. Absent means this executor does not offer the bridge.
    codingSessions: ExecutorCodingSessionsFactsSchema.optional(),
    localPolicyDigest: Sha256DigestSchema,
    limits: z
      .object({
        maxCommandRuntimeSeconds: z.number().int().positive(),
        maxResultBytes: z.number().int().positive(),
        maxSessions: z.number().int().positive(),
      })
      .strict(),
  })
  .strict().superRefine((descriptor, ctx) => {
    if (descriptor.browserTargets?.some(browser => !descriptor.mcpServers?.includes(browser.handle))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['browserTargets'],
        message: 'Each configured browser must name a reviewed MCP server.' })
    }
  })
export type ExecutorCapabilityDescriptor = z.infer<
  typeof ExecutorCapabilityDescriptorSchema
>

export const ExecutorSignedDescriptorSchema = z
  .object({
    descriptor: ExecutorCapabilityDescriptorSchema,
    signature: Base64UrlSchema,
  })
  .strict()
export type ExecutorSignedDescriptor = z.infer<
  typeof ExecutorSignedDescriptorSchema
>
