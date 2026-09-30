import type { Prisma } from '@prisma/client'
import { appendLearningEvidence, rememberMessageRevision, RememberAuthorityError,
  selectLearningCohortConfiguration } from '@nessie/memory'
import { PERSON_MESSAGE_AUTHORSHIP, type AuthorizedActionContext } from '@nessie/schemas'

/** A dedicated conversation belongs to its agent; a room contributes to its bound agents only. */
export const structuralLearningAgentIds = (
  threadAgentId: string | null | undefined,
  channelAgents: readonly { id: string; principalUserId?: string }[],
  userId: string,
): string[] => threadAgentId ? [threadAgentId] : [...new Set(channelAgents
  .filter(agent => !agent.principalUserId || agent.principalUserId === userId).map(agent => agent.id))]

/** Human admission records references, never salience or a synthetic human identity. */
export const appendHumanMessageLearning = async (
  tx: Prisma.TransactionClient,
  input: {
    actorContext?: AuthorizedActionContext
    authorship?: typeof PERSON_MESSAGE_AUTHORSHIP
    agentIds: string[]
    message: { id: string; content: string; editedAt: Date | null; deletedAt: Date | null }
    threadId: string
    userId: string
    organizationId: string
    teamId: string
    visibility: string
  },
): Promise<void> => {
  if (input.authorship !== PERSON_MESSAGE_AUTHORSHIP || input.agentIds.length === 0) return
  const actor = input.actorContext
  if (!actor) {
    // Old internal callers can have no live identity. Never attribute their
    // bytes to whoever later happens to open this conversation.
    const configs = await tx.learningCohort.findMany({ where: {
      organizationId: input.organizationId, agentId: { in: input.agentIds },
      OR: [{ scope: 'personal', userId: input.userId, teamId: null },
        ...(input.visibility === 'public' ? [{ scope: 'shared', userId: null, teamId: input.teamId }] : [])],
    }, select: { agentId: true, scope: true, mode: true } })
    if (input.agentIds.some(agentId => selectLearningCohortConfiguration(
      configs.filter(config => config.agentId === agentId), input.visibility)?.mode === 'remember')) {
      throw new RememberAuthorityError('captured_human_identity_required')
    }
    return
  }
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== input.userId
    || actor.tenant.organizationId !== input.organizationId
    || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== input.userId)) {
    throw new RememberAuthorityError('human_message_author_mismatch')
  }
  for (const agentId of input.agentIds) await appendLearningEvidence(tx, {
    actorContext: actor, agentId, threadId: input.threadId, kind: 'human_admission',
    eventKey: `message:${input.message.id}`,
    sources: [{ kind: 'message', id: input.message.id, rootId: input.message.id,
      revision: rememberMessageRevision(input.message), epoch: 0 }],
  })
}
