import { channelInTeamWhere } from '@nessie/db'
import { agentHoldsExplicitBuiltin, originalHumanAuthorId, prepareActorHumanAuthority } from '@nessie/runtime'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { isProjectAccessibleToUser } from '@nessie/team-admin'
import { personalAssistantHomeKey, type AuthorizedActionContext,
  type CommsContactAgentRequest } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { CrmRecordError } from './crm-records/provider.js'

const denied = () => new CrmRecordError(403, 'CLIENTS_MANAGEMENT_FORBIDDEN')

/** A live request in the person's exact PA home, or an explicitly granted bound project agent. */
export const prepareClientsManagementActor = async (deps: { prisma: PrismaClient;
  humanAuthority?: HumanAuthorityAdmission },
  request: CommsContactAgentRequest, toolId: string): Promise<AuthorizedActionContext> => {
  const source = request.actorContext
  const teamId = source.tenant.teamId
  const userId = source.actor.actorType === 'user' ? source.actor.actorId : source.actionContext.effectiveUserId
  if (!teamId || !userId || source.actionContext.agentId !== request.agentId
    || source.actionContext.toolId !== toolId || source.actionContext.purpose === 'clients.reply'
    || source.actor.actorType === 'user' && source.actionContext.effectiveUserId
      && source.actionContext.effectiveUserId !== userId) throw denied()
  const run = await deps.prisma.run.findFirst({ where: { id: request.runId, agentId: request.agentId,
    status: 'running', agent: { organizationId: source.tenant.organizationId, deletedAt: null,
      executionMode: 'inference' } },
  select: { threadId: true, agent: { select: { agentKind: true, systemManaged: true, teamId: true,
    visibility: true, toolPolicy: true } }, triggerMessage: { select: { role: true, userId: true,
    agentId: true, onBehalfOfUserId: true, metadata: true, threadId: true } } } })
  if (!run || !run.triggerMessage || originalHumanAuthorId(run.triggerMessage) !== userId
    || run.triggerMessage.threadId !== run.threadId) throw denied()
  const registry = await deps.prisma.toolRegistryEntry.findUnique({ where: { organizationId_scopeKey_toolId: {
    organizationId: source.tenant.organizationId, scopeKey: 'builtin', toolId } }, select: { enabled: true } })
  if (!registry?.enabled) throw denied()
  const thread = await deps.prisma.thread.findFirst({ where: { id: run.threadId, channel: {
    organizationId: source.tenant.organizationId, AND: [channelInTeamWhere(teamId)],
    deletedAt: null, archivedAt: null, agentBindings: { some: { agentId: request.agentId } } } },
  select: { channelId: true, channel: { select: { type: true, systemChannelType: true, dmKey: true,
    projectId: true, visibility: true, members: { select: { userId: true } } } } } })
  if (!thread || source.actionContext.channelId !== thread.channelId) throw denied()
  const personal = run.agent.systemManaged && run.agent.agentKind === 'personal_assistant'
    && agentHoldsExplicitBuiltin(run.agent, toolId)
    && thread.channel.type === 'dm' && thread.channel.systemChannelType === 'personal_assistant'
    && thread.channel.dmKey === personalAssistantHomeKey({ organizationId: source.tenant.organizationId,
      teamId, userId }) && thread.channel.members.length === 1 && thread.channel.members[0]?.userId === userId
  const policy = run.agent.toolPolicy
  const shared = !run.agent.systemManaged && run.agent.agentKind === 'shared' && run.agent.visibility === 'team'
    && run.agent.teamId === teamId && thread.channel.type !== 'dm' && thread.channel.projectId !== null
    && policy !== null && typeof policy === 'object' && !Array.isArray(policy) && policy[toolId] === true
    && (thread.channel.visibility === 'public' || thread.channel.members.some(member => member.userId === userId))
  if (!personal && !shared) throw denied()
  if (!deps.humanAuthority) throw new CrmRecordError(503, 'AUTHORIZATION_UNAVAILABLE')
  const prepared = await prepareActorHumanAuthority(deps.humanAuthority, { ...source,
    actor: { actorType: 'user', actorId: userId } }, { fresh: true })
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) throw prepared.decision.status === 'unavailable'
    ? new CrmRecordError(503, 'AUTHORIZATION_UNAVAILABLE') : denied()
  const entitlements = prepared.decision.entitlements
  let roles: string[]
  let teamRoles = source.actionContext.uoaTeamRoles
  if (entitlements.kind === 'uoa') {
    roles = [entitlements.organizationRole]
    teamRoles = { ...entitlements.teamRoles }
  } else {
    const membership = await deps.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: source.tenant.organizationId, userId } },
      select: { role: true, deactivatedAt: true } })
    if (!membership || membership.deactivatedAt || !membership.role) throw denied()
    roles = [membership.role]
  }
  const actor = { ...prepared.actorContext, actor: { actorType: 'user' as const, actorId: userId, roles },
    actionContext: { ...prepared.actorContext.actionContext, ...(teamRoles ? { uoaTeamRoles: teamRoles } : {}) } }
  if (shared && !await isProjectAccessibleToUser(deps.prisma, { organizationId: source.tenant.organizationId,
    teamId, userId, isOrganizationAdmin: roles.some(role => role === 'owner' || role === 'admin') },
  thread.channel.projectId!)) throw denied()
  return actor
}
