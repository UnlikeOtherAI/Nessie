import { canUserReadDisclosureBasis } from '@nessie/runtime'
import { parseAgentId, parseUserId, readTaskListPresentation, type AgentMention,
  type AuthorizedActionContext, type TicketReferenceIntent } from '@nessie/schemas'
import { findInvestigationSource } from '@nessie/team-admin'
import { listTasks } from '../services/tasks.js'
import type { RouteDeps } from './types.js'

export class TicketReferenceUnavailable extends Error {}

/** A receipt names ticket IDs only. Both the source audience and the sender's live ticket grants must permit them. */
export const admitTicketReference = async (deps: RouteDeps, actor: AuthorizedActionContext, input: {
  intent: TicketReferenceIntent; channelId: string; threadId: string; rootMessageId?: string
  work?: { agentId: string; wakes: boolean; projectId: string }
}): Promise<{ intent: TicketReferenceIntent; target: AgentMention }> => {
  const { intent } = input
  const { organizationId, teamId } = actor.tenant
  if (!teamId) throw new TicketReferenceUnavailable()
  const source = await findInvestigationSource(deps.prisma, {
    messageId: intent.messageId, threadId: input.threadId, channelId: input.channelId, organizationId, teamId,
    ...(input.work ? { work: { ...input.work, ownerUserId: actor.actor.actorId } } : {}),
  })
  if (!source?.agentId || source.role !== 'assistant' || input.rootMessageId !== (source.rootMessageId ?? source.id)) {
    throw new TicketReferenceUnavailable()
  }
  if (input.work && (!input.work.wakes || source.agentId !== input.work.agentId || source.onBehalfOfUserId)) {
    throw new TicketReferenceUnavailable()
  }
  if (source.basisScopes.length && !await canUserReadDisclosureBasis(deps.prisma, {
    agentId: source.agentId, basis: source.basisScopes, disclosureSources: source.disclosureSources,
    messageId: source.id, channelId: input.channelId, organizationId, sourceActor: actor,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
  })) throw new TicketReferenceUnavailable()
  const posted = new Set(readTaskListPresentation(source.metadata)?.taskIds)
  if (!intent.taskIds.every(id => posted.has(id))) throw new TicketReferenceUnavailable()
  const visibility = await deps.taskVisibilityFor(actor)
  const visible = await listTasks(deps.prisma, organizationId, { ids: intent.taskIds }, visibility,
    actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
  if (visible.length !== intent.taskIds.length) throw new TicketReferenceUnavailable()
  return { intent, target: { type: 'agent', agentId: parseAgentId(source.agentId),
    ...(source.onBehalfOfUserId ? { principalUserId: parseUserId(source.onBehalfOfUserId) } : {}) } }
}
