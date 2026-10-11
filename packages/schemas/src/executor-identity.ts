import { z } from 'zod'
import { OrganizationIdSchema, ProjectIdSchema } from './ids.js'
import { createUuidBrandSchema } from './schema-primitives.js'
export const Sha256DigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/)
/**
 * How many operations one descriptor may advertise. It was 16 while the
 * catalog held 15; the two MCP proxy operations took it past that, so the cap
 * moved to leave the same headroom rather than to fit exactly.
 */
export const EXECUTOR_DESCRIPTOR_OPERATION_MAXIMUM = 24
export const Base64UrlSchema = z.string().regex(/^[A-Za-z0-9_-]+$/)
export const ExecutorDaemonSignatureSchema = Base64UrlSchema.min(64).max(256)
// The daemon challenge is a compact signed token: two base64url segments with
// one literal separator. It is intentionally distinct from a single
// base64url field so the API can return and accept the value it issues.
export const ExecutorDaemonChallengeTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  .min(64)
  .max(2048)
export const NonEmptyRecordSchema = z.record(z.string(), z.unknown())

export const ExecutorIdSchema = createUuidBrandSchema<'ExecutorId'>()
export type ExecutorId = z.infer<typeof ExecutorIdSchema>

export const ExecutorEnrollmentIdSchema =
  createUuidBrandSchema<'ExecutorEnrollmentId'>()
export type ExecutorEnrollmentId = z.infer<typeof ExecutorEnrollmentIdSchema>

export const ExecutorBindingIdSchema = createUuidBrandSchema<'ExecutorBindingId'>()
export type ExecutorBindingId = z.infer<typeof ExecutorBindingIdSchema>

export const ExecutorSessionIdSchema = createUuidBrandSchema<'ExecutorSessionId'>()
export type ExecutorSessionId = z.infer<typeof ExecutorSessionIdSchema>

export const ExecutorCommandIdSchema = createUuidBrandSchema<'ExecutorCommandId'>()
export type ExecutorCommandId = z.infer<typeof ExecutorCommandIdSchema>

export const ExecutorAccessChangeIdSchema =
  createUuidBrandSchema<'ExecutorAccessChangeId'>()
export type ExecutorAccessChangeId = z.infer<typeof ExecutorAccessChangeIdSchema>

export const ExecutorWorkspacePromotionIdSchema =
  createUuidBrandSchema<'ExecutorWorkspacePromotionId'>()
export type ExecutorWorkspacePromotionId = z.infer<typeof ExecutorWorkspacePromotionIdSchema>

export const ExecutorScopeKindSchema = z.enum([
  'private',
  'project',
  'organization',
])
export type ExecutorScopeKind = z.infer<typeof ExecutorScopeKindSchema>

export const ExecutorScopeSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('private'),
      organizationId: OrganizationIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('project'),
      organizationId: OrganizationIdSchema,
      projectId: ProjectIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('organization'),
      organizationId: OrganizationIdSchema,
    })
    .strict(),
])
export type ExecutorScope = z.infer<typeof ExecutorScopeSchema>

export const ExecutorStatusSchema = z.enum([
  'pending_pairing',
  'online',
  'offline',
  'paused',
  'draining',
  'revoked',
  'error',
])
export type ExecutorStatus = z.infer<typeof ExecutorStatusSchema>

export const ExecutorProfileSchema = z.enum([
  'workspace_sandbox',
  'coding_session',
  // A separately fenced session for a person-approved tab in their own Chrome.
  // It must never be mistaken for the fresh-profile VM browser.
  'connected_browser',
])
export type ExecutorProfile = z.infer<typeof ExecutorProfileSchema>

export const ExecutorOperationKeySchema = z.enum([
  'file.list',
  'file.read',
  'file.write',
  'command.run',
  'browser.open',
  'browser.observe',
  'browser.act',
  'browser.connected.open',
  'browser.connected.observe',
  'browser.connected.act',
  'workspace.review',
  'workspace.promote',
  'sandbox.stop',
  'coding.launch',
  'coding.attach',
  'coding.observe',
  'coding.prompt',
  'coding.interrupt',
  'coding.close',
  // Two proxy operations onto an MCP server installed on the executor's own
  // host. They are a transport, not a capability: what they can do is whatever
  // the named server's own tools do, which is why the policy names servers
  // rather than granting a blanket "run local MCP".
  'mcp.tools',
  'mcp.call',
])
export type ExecutorOperationKey = z.infer<typeof ExecutorOperationKeySchema>

/**
 * The sole catalog of executor operations with a live daemon implementation.
 * `workspace.promote` stays here because its daemon path is real, although it
 * remains intentionally absent from the model-facing toolset: only a person
 * can issue a reviewed promotion.
 */
export const IMPLEMENTED_EXECUTOR_OPERATION_KEYS = [
  'file.list',
  'file.read',
  'file.write',
  'command.run',
  'browser.open',
  'browser.observe',
  'browser.act',
  // The daemon has a local implementation, but the control plane must not
  // advertise this bundle until it can prove the originating run is private
  // and attach the owner-only disclosure basis for every observation.
  'browser.connected.open',
  'browser.connected.observe',
  'browser.connected.act',
  'coding.launch',
  'coding.observe',
  'workspace.review',
  'workspace.promote',
  'sandbox.stop',
  'mcp.tools',
  'mcp.call',
] as const satisfies readonly ExecutorOperationKey[]
export type ImplementedExecutorOperationKey =
  (typeof IMPLEMENTED_EXECUTOR_OPERATION_KEYS)[number]
export const ImplementedExecutorOperationKeySchema = z.enum(
  IMPLEMENTED_EXECUTOR_OPERATION_KEYS,
)

/**
 * The operation a person alone may issue, and therefore the one operation a
 * whole-suite grant to an agent never contains.
 *
 * `workspace.promote` has a real daemon path, which is why it stays in the
 * implemented catalog — but it is deliberately absent from the model-facing
 * toolset: promoting a reviewed draft back onto somebody's host root is a
 * reviewed human act, not a capability an agent is handed with the rest.
 */
export const HUMAN_ONLY_EXECUTOR_OPERATION_KEYS = [
  'workspace.promote',
] as const satisfies readonly ImplementedExecutorOperationKey[]

/**
 * The whole suite an executor offers an agent: every operation key its ACTIVE
 * capability revision names, kept to the implemented catalog and minus the
 * human-only ones.
 *
 * An executor grant to an agent is whole-suite by construction. Deriving the
 * set here — from the revision a person reviewed — is what makes the rule
 * "if an agent has access to an executor, it has the whole suite available on
 * that executor" a property of the code rather than of whoever assembled the
 * list, and it is the same function the confirmation dialog enumerates from.
 */
export const executorWholeSuiteOperationKeys = (
  revisionOperationKeys: readonly string[],
): ImplementedExecutorOperationKey[] =>
  IMPLEMENTED_EXECUTOR_OPERATION_KEYS.filter((key) =>
    revisionOperationKeys.includes(key)
    && !(HUMAN_ONLY_EXECUTOR_OPERATION_KEYS as readonly string[]).includes(key))
