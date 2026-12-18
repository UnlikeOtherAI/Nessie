import { channelInTeamWhere, teamViewerOf } from '@nessie/db'
import { agentHoldsExplicitBuiltin, originalHumanAuthorId, prepareActorHumanAuthority } from '@nessie/runtime'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { isProjectAccessibleToUser } from '@nessie/team-admin'
import { CLIENTS_CARRIED_PERSON_REFUSED, CLIENTS_CRM_READ_TOOL_ID, personalAssistantHomeKey, sharedAgentDmKey,
  type AuthorizedActionContext, type CommsContactAgentRequest } from '@nessie/schemas'
import { CrmRecordError } from './crm-records/provider.js'
import { carriedClientsReader, type CarriedClientsReaderDeps } from './clients-carried-reader.js'

const denied = () => new CrmRecordError(403, 'CLIENTS_MANAGEMENT_FORBIDDEN')

/** The tools a scheduled run may call as the person it carries: reads only. */
const CARRIED_READ_TOOL_IDS: ReadonlySet<string> = new Set([CLIENTS_CRM_READ_TOOL_ID])

/**
 * A live request in the person's exact PA home, or an explicitly granted team agent bound to the
 * conversation: a project channel the person may read, or the person's own direct conversation with it.
 * A read may instead come from a scheduled run of an agent on a Clients channel, as the person the run
 * carries (`carriedClientsReader`); their UOA authority is verified again below on every call.
 */
export const prepareClientsManagementActor = async (deps: CarriedClientsReaderDeps & {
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
  if (!run || !run.triggerMessage || run.triggerMessage.threadId !== run.threadId) throw denied()
  const live = originalHumanAuthorId(run.triggerMessage) === userId
  const carried = !live && CARRIED_READ_TOOL_IDS.has(toolId) && source.actor.actorType === 'agent'
    && await carriedClientsReader(deps, { request, userId, teamId, threadId: run.threadId })
  if (!live && !carried) throw denied()
  const registry = await deps.prisma.toolRegistryEntry.findUnique({ where: { organizationId_scopeKey_toolId: {
    organizationId: source.tenant.organizationId, scopeKey: 'builtin', toolId } }, select: { enabled: true } })
  if (!registry?.enabled) throw denied()
  const thread = await deps.prisma.thread.findFirst({ where: { id: run.threadId, channel: {
    organizationId: source.tenant.organizationId, AND: [channelInTeamWhere(teamId, teamViewerOf(source))],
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
  // The person's own DM with this agent in this team: its key names them, and they are its only member, so
  // what a call returns reaches nobody else. Writes from it are released by the worker only when the person
  // asking can read every source (`assertRunWriteReleasable`); a watch is the person's own preference.
  const ownDm = thread.channel.type === 'dm' && !thread.channel.systemChannelType
    && thread.channel.dmKey === sharedAgentDmKey({ organizationId: source.tenant.organizationId, teamId, userId,
      agentId: request.agentId })
    && thread.channel.members.length === 1 && thread.channel.members[0]?.userId === userId
  const projectRoom = thread.channel.type !== 'dm' && thread.channel.projectId !== null
    && (thread.channel.visibility === 'public' || thread.channel.members.some(member => member.userId === userId))
  const shared = !run.agent.systemManaged && run.agent.agentKind === 'shared' && run.agent.visibility === 'team'
    && run.agent.teamId === teamId && (ownDm || projectRoom)
    && policy !== null && typeof policy === 'object' && !Array.isArray(policy) && policy[toolId] === true
  if (!personal && !shared) throw denied()
  if (!deps.humanAuthority) throw new CrmRecordError(503, 'AUTHORIZATION_UNAVAILABLE')
  const prepared = await prepareActorHumanAuthority(deps.humanAuthority, { ...source,
    actor: { actorType: 'user', actorId: userId } }, { fresh: true })
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) throw prepared.decision.status === 'unavailable'
    ? new CrmRecordError(503, 'AUTHORIZATION_UNAVAILABLE')
    // Only the person can repair a carried sign-in that no longer verifies; the worker pauses the schedule.
    : carried ? new CrmRecordError(403, CLIENTS_CARRIED_PERSON_REFUSED) : denied()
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
  // The DM carries the team's root project, not a project the person joined; its key and sole member decide.
  if (shared && projectRoom && !await isProjectAccessibleToUser(deps.prisma, {
    organizationId: source.tenant.organizationId, teamId, userId,
    isOrganizationAdmin: roles.some(role => role === 'owner' || role === 'admin') },
  thread.channel.projectId!)) throw denied()
  return actor
}
