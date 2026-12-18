import {
  resolveLiveEntitlements, consumeActorHumanAuthority,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import { mcpToolPolicyDefault, type AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, projectInTeamWhere } from '@nessie/team-admin'
import { isCurrentAllowedMcpToolGrant } from './mcp-tool-grant-fingerprint.js'
import { isDevThreadGrant } from './dev-t3-grant.js'
import { mcpRoleFromRoles, resolveMcpUserAccess } from './mcp-instances.js'

export type McpRunScopeContext = {
  agentKind: 'personal_assistant' | 'shared'
  effectiveUserId: string | null
  isPersonalAssistantPresence: boolean
  channelId: string
  teamId: string | null
  projectId: string | null
  /** Live requester entitlements inside the selected run team. */
  customScopeIds?: readonly string[]
  accessibleTeamIds?: readonly string[]
  accessibleProjectIds?: readonly string[]
  accessibleChannelIds?: readonly string[]
  authorizedOrganization?: boolean
  /** The requester is a guest of the run's team (docs/standards/project-guests.md). */
  guest?: boolean
}

/** Derives the live run scope; this is never taken from an agent's static owner. */
export const buildMcpRunScopeContext = (
  actorContext: AuthorizedActionContext,
  runtimeContext: {
    agentKind: 'personal_assistant' | 'shared'
    channelId: string
    /** Run channel's owning team, including system homes; never an ambient system team. */
    selectedTeamId?: string | null
    isPersonalAssistantPresence?: boolean
  },
): McpRunScopeContext => ({
  agentKind: runtimeContext.agentKind,
  effectiveUserId:
    actorContext.actionContext.effectiveUserId
    ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null),
  channelId: runtimeContext.channelId,
  isPersonalAssistantPresence: runtimeContext.isPersonalAssistantPresence === true,
  teamId: runtimeContext.selectedTeamId !== undefined ? runtimeContext.selectedTeamId
    : actorContext.tenant.teamId ?? actorContext.actionContext.teamId ?? null,
  projectId: actorContext.tenant.projectId ?? null,
})

/**
 * The live requester's reachable scopes inside the run channel's owning team.
 *
 * Team reach is UOA's, read live from `/org/me` exactly as the run's
 * disclosure viewer reads it (`resolveDisclosureViewer`), because the reply a
 * team connector feeds is stamped `team:<id>` and withheld from anyone that
 * viewer does not place in the team. Local `TeamMember` rows are reconciled
 * only when the person's session rotates, so a schedule running for someone
 * UOA has since removed would otherwise still call the team's connector. A
 * denial, or UOA being unreachable, reaches nothing. Channels and projects are
 * Nessie's own and still come from their member rows.
 */
export const loadMcpRunScopeContext = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  runtimeContext: Parameters<typeof buildMcpRunScopeContext>[1],
  entitlementDeps?: ResolveLiveEntitlementsDeps,
): Promise<McpRunScopeContext> => {
  const base = buildMcpRunScopeContext(actorContext, runtimeContext)
  const organizationId = actorContext.tenant.organizationId
  if (!base.effectiveUserId) {
    const [channels, projects] = await Promise.all([
      base.teamId ? prisma.channel.findMany({ where: { id: base.channelId, organizationId, deletedAt: null,
        ...channelInTeamWhere(base.teamId, null) }, select: { id: true } }) : [],
      base.teamId && base.projectId ? prisma.project.findMany({ where: {
        id: base.projectId, organizationId, deletedAt: null,
        ...projectInTeamWhere(base.teamId, null) }, select: { id: true } }) : [],
    ])
    return { ...base, authorizedOrganization: channels.length > 0,
      accessibleTeamIds: channels.length > 0 && base.teamId ? [base.teamId] : [],
      accessibleProjectIds: channels.length > 0 ? projects.map(project => project.id) : [],
      accessibleChannelIds: channels.map(channel => channel.id) }
  }
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  const prepared = organization?.externalOrgId ? await consumeActorHumanAuthority(prisma, actorContext) : null
  const entitlements = prepared ? prepared.status === 'allowed' ? prepared.entitlements : { kind: 'denied' as const }
    : await resolveLiveEntitlements(prisma, {
    organizationId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    userId: base.effectiveUserId,
  }, entitlementDeps)
  if (entitlements.kind === 'denied') return { ...base, authorizedOrganization: false,
    accessibleTeamIds: [], accessibleProjectIds: [], accessibleChannelIds: [] }
  const access = await resolveMcpUserAccess(prisma, organizationId, base.effectiveUserId, base.teamId,
    entitlements.kind === 'uoa' ? mcpRoleFromRoles([entitlements.organizationRole]) : undefined, actorContext)
  const teams = entitlements.kind === 'uoa' ? [...entitlements.teamIds] : access.teamIds
  // A guest reads no team-wide scope, so their own answer says they are in the team.
  const inSelectedTeam = base.teamId !== null && (teams.includes(base.teamId)
    || (entitlements.kind !== 'uoa' && access.guest === true))
  return { ...base,
    authorizedOrganization: access.role !== null,
    customScopeIds: inSelectedTeam ? access.customScopeIds : [],
    ...(access.guest ? { guest: true } : {}),
    accessibleTeamIds: access.guest ? [] : teams.filter(teamId => teamId === base.teamId),
    accessibleProjectIds: inSelectedTeam ? access.projectIds : [],
    accessibleChannelIds: inSelectedTeam ? access.channelIds : [],
  }
}

const scopeMatchesRun = (
  scopeType: string,
  scopeId: string,
  ctx: McpRunScopeContext,
): boolean => {
  if (ctx.authorizedOrganization === false) return false
  switch (scopeType) {
    case 'custom': return Boolean(ctx.effectiveUserId && ctx.customScopeIds?.includes(scopeId))
    case 'system':
    case 'organization':
      return !ctx.guest
    case 'project':
      return ctx.accessibleProjectIds?.includes(scopeId) ?? false
    case 'team':
      return ctx.teamId === scopeId && (ctx.accessibleTeamIds?.includes(scopeId) ?? false)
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
 * cannot turn a credential belonging to one person into an agent-wide one, nor
 * one belonging to the whole team into something its guests may ask for.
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
  if (isDevThreadGrant(metadata)) return false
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
  if (scopeType === 'user' && !isDevThreadGrant(metadata)) return true

  if (isDevThreadGrant(metadata) || mcpToolPolicyDefault(metadata).allowMode) {
    return grants.some((grant) =>
      grant.agentId === agentId
      && isCurrentAllowedMcpToolGrant(grant, descriptorFingerprint))
  }
  return true
}
