import {
  hasPersonalAgentTodoScope,
  isOrdinaryAgentTodoHome,
  isPersonalAgentTodoHome,
  type AgentTodoScope,
} from '@nessie/team-admin'
import { resolveDelegatedRequesterUserId, resolveIdentityDelegatedToolIds } from '../delegated-identity.js'
import type { RunExecuteJobPayload, AuthorizedActionContext } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'

import type { RunContext } from './types.js'

/**
 * The job's verified actor survives schedules, queueing and checkpoint replay.
 * The inventory is the run's team's (`resolveRunTeamId`'s rule): a to-do of
 * another team is never listed or started here.
 */
export const resolveRunAgentTodoScope = (
  context: Pick<RunContext, 'agent' | 'channel' | 'boundAgentIds'>,
  actorContext: AuthorizedActionContext | undefined,
): AgentTodoScope | null => {
  const teamId = context.channel.owningTeamId ?? selectedTeamIdOf(actorContext?.tenant)
  const principalUserId = actorContext?.actionContext.effectiveUserId
    ?? (actorContext?.actor.actorType === 'user' ? actorContext.actor.actorId : null)
  if (!hasPersonalAgentTodoScope(context.agent)) {
    if (principalUserId && isOrdinaryAgentTodoHome({
      agentId: context.agent.id,
      agentVisibility: context.agent.visibility,
      ownerUserId: context.agent.ownerUserId,
      organizationId: context.channel.organizationId,
      principalUserId,
      teamId,
      channelVisibility: context.channel.visibility,
      channelType: context.channel.type ?? '',
      channelDeletedAt: context.channel.deletedAt,
      channelArchivedAt: context.channel.archivedAt,
      memberUserIds: context.channel.memberUserIds ?? [],
      boundAgentIds: context.boundAgentIds ?? [],
      dmKey: context.channel.dmKey,
    })) return { principalUserId, teamId }
    return { principalUserId: null, teamId }
  }
  if (!principalUserId || !isPersonalAgentTodoHome({
    agentKind: context.agent.agentKind,
    systemSlug: context.agent.systemSlug,
    organizationId: context.channel.organizationId,
    principalUserId,
    dmKey: context.channel.dmKey,
    systemChannelType: context.channel.systemChannelType,
  })) return null
  return { principalUserId, teamId }
}

/** Schema admission and dispatch receive this same live-requester identity set. */
export const resolveRunIdentityToolIds = (context: RunContext, payload: RunExecuteJobPayload) =>
  resolveIdentityDelegatedToolIds({
    agentKind: context.agent.agentKind,
    dmKey: context.channel.dmKey,
    organizationId: context.channel.organizationId,
    systemChannelType: context.channel.systemChannelType,
    systemSlug: context.agent.systemSlug,
  }, resolveDelegatedRequesterUserId({
    actorId: payload.actorContext.actor.actorId,
    actorType: payload.actorContext.actor.actorType,
    effectiveUserId: payload.actorContext.actionContext.effectiveUserId,
    interactive: payload.interactive === true,
  }))
