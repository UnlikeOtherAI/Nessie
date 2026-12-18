import { isAdminActor, privateAgentHomeKey, sharedAgentDmKey,
  type AuthorizedActionContext } from '@nessie/schemas'
import { agentTodoScopeWhere, getGlobalAgentBlueprint, hasPersonalAgentTodoScope,
  isOrdinaryAgentTodoHome,
  publishAgentTodoUpdated, AGENT_TODO_ERROR_CODES } from '@nessie/team-admin'
import type { FastifyReply } from 'fastify'
import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export type AvailableAgent = {
  agentId: string
  organizationId: string
  ownerUserId: string | null
  personalAgent: boolean
  principalUserId: string | null
  visiblePrincipalUserId: string | null
  visibility: 'private' | 'team'
  /** The selected team: its inventory alone is read (docs/standards/team-model.md). */
  teamId: string
}

export const publishTodoUpdate = async (
  deps: RouteDeps,
  agent: AvailableAgent,
  todoId: string,
): Promise<void> => {
  await publishAgentTodoUpdated(deps.realtimeHub, {
    agentId: agent.agentId,
    organizationId: agent.organizationId,
    principalUserId: agent.principalUserId,
    teamId: agent.teamId,
    todoId,
  })
}

export const loadAvailableAgent = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
  agentId: string,
  reply: FastifyReply,
): Promise<AvailableAgent | null> => {
  const agent = await deps.prisma.agent.findFirst({
    select: { id: true, organizationId: true, ownerUserId: true, todosEnabled: true,
      agentKind: true, systemSlug: true, systemManaged: true, visibility: true },
    where: {
      id: agentId,
      deletedAt: null,
      organizationId: actorContext.tenant.organizationId,
    },
  })
  if (!agent) {
    sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return null
  }
  const personal = hasPersonalAgentTodoScope(agent)
  const principalUserId = personal && actorContext.actor.actorType === 'user'
    ? actorContext.actor.actorId : null
  const available = personal
    ? agent.systemManaged && principalUserId !== null
      && (agent.agentKind === 'personal_assistant' || getGlobalAgentBlueprint(agent.systemSlug) !== null)
      && (!actorContext.actionContext.effectiveUserId
        || actorContext.actionContext.effectiveUserId === principalUserId)
    : await deps.isAgentAccessibleToActor(actorContext, agentId)
  if (!available) {
    sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return null
  }
  if (!agent.todosEnabled) {
    sendApiError(
      reply,
      409,
      'AGENT_TODOS_DISABLED',
      'To-dos are disabled for this agent.',
    )
    return null
  }
  return {
    agentId: agent.id,
    organizationId: actorContext.tenant.organizationId,
    ownerUserId: agent.ownerUserId,
    personalAgent: personal,
    principalUserId,
    visiblePrincipalUserId: personal || actorContext.actor.actorType !== 'user'
      ? null : actorContext.actor.actorId,
    visibility: agent.visibility,
    teamId: selectedTeamIdOf(actorContext.tenant),
  }
}

/** An ordinary agent's one-person home must exist and belong to this actor. */
export const privateTodoCreationScope = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
  agent: AvailableAgent,
): Promise<AvailableAgent | null> => {
  if (agent.principalUserId === actorContext.actor.actorId) return agent
  const userId = agent.visiblePrincipalUserId
  if (!userId || (actorContext.actionContext.effectiveUserId
    && actorContext.actionContext.effectiveUserId !== userId)) return null
  const dmKey = agent.visibility === 'private'
    ? agent.ownerUserId === userId ? privateAgentHomeKey({
        agentId: agent.agentId, organizationId: agent.organizationId, ownerUserId: userId,
      }) : null
    : sharedAgentDmKey({
        agentId: agent.agentId, organizationId: agent.organizationId,
        teamId: agent.teamId, userId,
      })
  if (!dmKey) return null
  const home = await deps.prisma.channel.findFirst({
    where: { dmKey, organizationId: agent.organizationId,
      ...channelInTeamWhere(agent.teamId, userId) },
    select: { organizationId: true, teamId: true, visibility: true,
      type: true, deletedAt: true, archivedAt: true,
      members: { select: { userId: true } },
      agentBindings: { select: { agentId: true } } },
  })
  if (!home || home.organizationId !== agent.organizationId
    || !isOrdinaryAgentTodoHome({
      agentId: agent.agentId, agentVisibility: agent.visibility,
      ownerUserId: agent.ownerUserId, organizationId: agent.organizationId,
      principalUserId: userId, teamId: agent.teamId,
      channelVisibility: home.visibility, channelType: home.type,
      channelDeletedAt: home.deletedAt, channelArchivedAt: home.archivedAt,
      dmKey, memberUserIds: home.members.map((member) => member.userId),
      boundAgentIds: home.agentBindings.map((binding) => binding.agentId),
    })) return null
  return { ...agent, principalUserId: userId }
}

export const requestedTodoCreationScope = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
  agent: AvailableAgent,
  visibility: 'private' | 'team' | undefined,
  reply: FastifyReply,
): Promise<AvailableAgent | null> => {
  if (visibility !== 'private') return agent
  const own = await privateTodoCreationScope(deps, actorContext, agent)
  if (own) return own
  sendApiError(reply, 409, 'PRIVATE_TODO_HOME_REQUIRED',
    'Private checklists require your own conversation with this agent.')
  return null
}

/** Resolve an individual row's immutable owner before any read or mutation. */
export const loadTodoRecordScope = async (
  deps: RouteDeps,
  agent: AvailableAgent,
  kind: 'todo' | 'template',
  id: string,
  reply: FastifyReply,
): Promise<AvailableAgent | null> => {
  const where = { id, agentId: agent.agentId, organizationId: agent.organizationId,
    teamId: agent.teamId }
  const row = kind === 'todo'
    ? await deps.prisma.agentTodo.findFirst({ where, select: { principalUserId: true } })
    : await deps.prisma.agentTodoTemplate.findFirst({ where, select: { principalUserId: true } })
  const principalUserId = row?.principalUserId
  if (principalUserId === undefined || (agent.personalAgent && principalUserId === null)
    || (principalUserId !== null
    && principalUserId !== agent.principalUserId
    && principalUserId !== agent.visiblePrincipalUserId)) {
    sendApiError(reply, 404, kind === 'template'
      ? AGENT_TODO_ERROR_CODES.TEMPLATE_NOT_FOUND : AGENT_TODO_ERROR_CODES.NOT_FOUND,
    kind === 'template' ? 'To-do template not found.' : 'To-do not found.')
    return null
  }
  return { ...agent, principalUserId }
}

export const requireInstanceActor = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
  agent: AvailableAgent,
  todoId: string,
  reply: FastifyReply,
): Promise<boolean> => {
  const todo = await deps.prisma.agentTodo.findFirst({
    select: { createdByUserId: true },
    where: {
      agentId: agent.agentId,
      id: todoId,
      organizationId: agent.organizationId,
      ...agentTodoScopeWhere(agent),
    },
  })
  if (!todo) {
    sendApiError(reply, 404, AGENT_TODO_ERROR_CODES.NOT_FOUND, 'To-do not found.')
    return false
  }

  const actorId = actorContext.actor.actorId
  const allowed = agent.principalUserId === actorId
    || isAdminActor(actorContext)
    || todo.createdByUserId === actorId
    || agent.ownerUserId === actorId
  if (!allowed) {
    sendApiError(
      reply,
      403,
      'AGENT_TODO_ACTION_FORBIDDEN',
      'Only the to-do creator, an organization owner or admin, or the agent steward can change it.',
    )
    return false
  }
  return true
}


/** Private templates are the caller's own; shared ones are agent configuration. */
export const requireTemplateActor = (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
  agent: AvailableAgent,
  reply: FastifyReply,
): boolean => agent.principalUserId === actorContext.actor.actorId
  || deps.requireOrgAdmin(actorContext, reply)
