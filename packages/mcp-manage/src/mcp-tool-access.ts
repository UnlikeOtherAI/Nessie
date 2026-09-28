import { mcpToolPolicyDefault, type AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { isCurrentAllowedMcpToolGrant } from './mcp-tool-grant-fingerprint.js'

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
  allSharedScopes?: boolean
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

/** The live requester's reachable scopes, independent of the PA system DM. */
export const loadMcpRunScopeContext = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  runtimeContext: Parameters<typeof buildMcpRunScopeContext>[1],
): Promise<McpRunScopeContext> => {
  const base = buildMcpRunScopeContext(actorContext, runtimeContext)
  if (!base.effectiveUserId) return { ...base, authorizedOrganization: false, accessibleTeamIds: [],
    accessibleProjectIds: [], accessibleChannelIds: [] }
  const userId = base.effectiveUserId
  const organizationId = actorContext.tenant.organizationId
  const [member, teams, projects, channels] = await Promise.all([
    prisma.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId, userId } }, select: { role: true, deactivatedAt: true } }),
    prisma.teamMember.findMany({ where: { userId,
      team: { project: { organizationId } } }, select: { teamId: true } }),
    prisma.projectMember.findMany({ where: { userId,
      project: { organizationId, deletedAt: null } }, select: { projectId: true } }),
    prisma.channelMember.findMany({ where: { userId,
      channel: { organizationId, deletedAt: null } }, select: { channelId: true } }),
  ])
  return { ...base,
    authorizedOrganization: Boolean(member && !member.deactivatedAt),
    allSharedScopes: Boolean(member && !member.deactivatedAt
      && (member.role === 'owner' || member.role === 'admin')),
    accessibleTeamIds: teams.map((team) => team.teamId),
    accessibleProjectIds: projects.map((project) => project.projectId),
    accessibleChannelIds: channels.map((channel) => channel.channelId),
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
      return ctx.allSharedScopes === true
        || (ctx.accessibleProjectIds?.includes(scopeId) ?? ctx.projectId === scopeId)
    case 'team':
      return ctx.allSharedScopes === true
        || (ctx.accessibleTeamIds?.includes(scopeId) ?? ctx.teamId === scopeId)
    case 'channel':
      return ctx.accessibleChannelIds?.includes(scopeId) ?? ctx.channelId === scopeId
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

  const verdict = toolPolicy?.[registryEntryId]
  if (verdict === false) return false
  if (instance.scopeType === 'user') return true

  if (mcpToolPolicyDefault(metadata).allowMode) {
    return grants.some((grant) =>
      grant.agentId === agentId
      && isCurrentAllowedMcpToolGrant(grant, descriptorFingerprint))
  }
  return true
}
