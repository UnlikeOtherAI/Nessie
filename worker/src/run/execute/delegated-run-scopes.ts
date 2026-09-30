import {
  hasPersonalAgentTodoScope,
  isPersonalAgentTodoHome,
  type AgentTodoScope,
} from '@nessie/team-admin'
import { resolveDelegatedRequesterUserId, resolveIdentityDelegatedToolIds } from '../delegated-identity.js'
import type { RunExecuteJobPayload, AuthorizedActionContext } from '@nessie/schemas'

import type { RunContext } from './types.js'

/** The job's verified actor survives schedules, queueing and checkpoint replay. */
export const resolveRunAgentTodoScope = (
  context: Pick<RunContext, 'agent' | 'channel'>,
  actorContext: AuthorizedActionContext | undefined,
): AgentTodoScope | null => {
  if (!hasPersonalAgentTodoScope(context.agent)) return { principalUserId: null }
  const principalUserId = actorContext?.actionContext.effectiveUserId
    ?? (actorContext?.actor.actorType === 'user' ? actorContext.actor.actorId : null)
  if (!principalUserId || !isPersonalAgentTodoHome({
    agentKind: context.agent.agentKind,
    systemSlug: context.agent.systemSlug,
    organizationId: context.channel.organizationId,
    principalUserId,
    dmKey: context.channel.dmKey,
    systemChannelType: context.channel.systemChannelType,
  })) return null
  return { principalUserId }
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
