import { freshTeamAuthority, recheckOriginalMcpExecution, type OriginalMcpExecution } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import { mcpToolPolicyDefault, type AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { isCurrentAllowedMcpToolGrant } from './mcp-tool-grant-fingerprint.js'
import { resolveMcpUserAccess } from './mcp-instances.js'

export type McpRunScopeContext = {
  agentKind: 'personal_assistant' | 'shared'
  effectiveUserId: string | null
  isPersonalAssistantPresence: boolean
  channelId: string
  teamId: string | null
  projectId: string | null
  /** When present, requester entitlements replace ambient session scope. */
  accessibleTeamIds?: readonly string[]
  accessibleProjectIds?: readonly string[]
  accessibleChannelIds?: readonly string[]
  authorizedOrganization?: boolean
}

/** Derives the live run scope; this is never taken from an agent's static owner. */
export const buildMcpRunScopeContext = (
  actorContext: AuthorizedActionContext,
  runtimeContext: {
    agentKind: 'personal_assistant' | 'shared'
    channelId: string
    isPersonalAssistantPresence?: boolean
  },
): McpRunScopeContext => ({
  agentKind: runtimeContext.agentKind,
  effectiveUserId:
    actorContext.actionContext.effectiveUserId
    ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null),
  channelId: runtimeContext.channelId,
  isPersonalAssistantPresence: runtimeContext.isPersonalAssistantPresence === true,
  teamId: actorContext.tenant.teamId ?? actorContext.actionContext.teamId ?? null,
  projectId: actorContext.tenant.projectId ?? null,
})

/**
 * The original executable job supplies canonical parents. Its retained source
 * remains the sole human or agent authority through every awaited read.
 */
export const loadMcpRunScopeContext = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  runtimeContext: Parameters<typeof buildMcpRunScopeContext>[1],
  execution: OriginalMcpExecution,
): Promise<McpRunScopeContext> => {
  const original = await freshTeamAuthority()
  const parents = await recheckOriginalMcpExecution(execution)
  const base = buildMcpRunScopeContext(actorContext, runtimeContext)
  if (actorContext.tenant.organizationId !== original.scope.organizationId
    || base.channelId !== parents.channelId
    || (base.effectiveUserId !== null && base.effectiveUserId !== parents.userId)
    || (base.teamId !== null && base.teamId !== parents.teamId)
    || (base.projectId !== null && base.projectId !== parents.projectId)) throw new TeamScopeError()
  const canonical = { ...base, effectiveUserId: parents.userId, teamId: parents.teamId, projectId: parents.projectId }
  if (!parents.userId) return { ...canonical, authorizedOrganization: true,
    accessibleTeamIds: [parents.teamId], accessibleProjectIds: [parents.projectId],
    accessibleChannelIds: [parents.channelId] }
  const access = await resolveMcpUserAccess(prisma, parents.organizationId, parents.userId)
  await recheckOriginalMcpExecution(execution)
  return { ...canonical,
    authorizedOrganization: access.role !== null,
    accessibleTeamIds: [parents.teamId],
    accessibleProjectIds: [...new Set([parents.projectId, ...access.projectIds])],
    accessibleChannelIds: [...new Set([parents.channelId, ...access.channelIds])],
  }
}

const scopeMatchesRun = (
  scopeType: string,
  scopeId: string,
  ctx: McpRunScopeContext,
): boolean => {
  if (ctx.authorizedOrganization === false) return false
  switch (scopeType) {
    case 'system':
    case 'organization':
      return true
    case 'project':
      return ctx.accessibleProjectIds?.includes(scopeId) ?? false
    case 'team':
      return ctx.accessibleTeamIds?.includes(scopeId) ?? false
    case 'channel':
      return ctx.accessibleChannelIds?.includes(scopeId) ?? false
    case 'user':
      return ctx.effectiveUserId === scopeId
    default:
      return false
  }
}

/**
 * The connection scope is a hard ceiling. Explicit grants may narrow it but
 * cannot turn a credential belonging to one person into an agent-wide one.
 *
 * A user-scoped connection is its person's own account, and the scope check
 * above already confines it to runs that person requested. Inside those runs
 * any agent they talk to — their assistant or a shared agent — may use it,
 * because the person who connected it is the one asking; only an explicit
 * per-tool deny withholds it. Anyone else's run never reaches it, so a shared
 * agent mentioned by a colleague still cannot act as the connecting person.
 */
export const isMcpRegistryRowExposed = (
  toolPolicy: Record<string, boolean> | null,
  registryEntryId: string,
  instance: { scopeType: string; scopeId: string },
  ctx: McpRunScopeContext,
  metadata: unknown,
  grants: readonly { agentId: string | null; config: unknown; state: string }[],
  agentId: string,
  descriptorFingerprint: string,
): boolean => {
  if (!scopeMatchesRun(instance.scopeType, instance.scopeId, ctx)) return false

  return isMcpOperationAllowed(toolPolicy, registryEntryId, instance.scopeType,
    metadata, grants, agentId, descriptorFingerprint)
}

/** Shared effective policy after the caller and connection scope have been checked. */
export const isMcpOperationAllowed = (
  toolPolicy: Record<string, boolean> | null,
  registryEntryId: string,
  scopeType: string,
  metadata: unknown,
  grants: readonly { agentId: string | null; config: unknown; state: string }[],
  agentId: string,
  descriptorFingerprint: string,
): boolean => {
  const verdict = toolPolicy?.[registryEntryId]
  if (verdict === false) return false
  if (scopeType === 'user') return true

  if (mcpToolPolicyDefault(metadata).allowMode) {
    return grants.some((grant) =>
      grant.agentId === agentId
      && isCurrentAllowedMcpToolGrant(grant, descriptorFingerprint))
  }
  return true
}
