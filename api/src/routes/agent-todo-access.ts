import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { agentTodoScopeWhere, getGlobalAgentBlueprint, hasPersonalAgentTodoScope,
  publishAgentTodoUpdated, AGENT_TODO_ERROR_CODES } from '@nessie/team-admin'
import type { FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export type AvailableAgent = {
  agentId: string
  organizationId: string
  ownerUserId: string | null
  principalUserId: string | null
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
      agentKind: true, systemSlug: true, systemManaged: true },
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
    principalUserId,
    teamId: selectedTeamIdOf(actorContext.tenant),
  }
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
