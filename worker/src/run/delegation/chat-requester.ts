import { runTriggerContributorsAreCurrent, steeredMessageIdsOfRun } from '@nessie/db'
import { matchesCapturedHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { buildAccessibleChannelWhere, isApprovedOutcomeDraftAssignment } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { readOwnTurnMessages, readTurnChain, turnLeadsToOwnMessage } from '../pa-tools/own-chat-turn.js'

const draftAuthority = Symbol('verified chat assignment')
export type DelegatedDraftRequester = {
  readonly [draftAuthority]: true
  readonly userId: string
  readonly messageId: string
}

/**
 * A specialist or returning coordinator may prepare a reviewed draft for the
 * person who started the assignment in chat. The assignment links the runs,
 * the original trigger proves authorship, and the write gate checks live
 * access. This never opens an interactive turn or carries a send approval.
 */
export const delegatedDraftRequester = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { organizationId: string; teamId: string; agentId: string; runId: string; toolName: string; rootRunId?: string | null },
): Promise<DelegatedDraftRequester | null> => {
  const { organizationId, teamId, agentId, runId, rootRunId } = input
  const { actorId: userId, actorType } = actor.actor
  if (!rootRunId || rootRunId === runId || actorType !== 'user'
    || actor.actionContext.purpose !== 'agent.specialist_delegation'
    || actor.actionContext.effectiveUserId !== userId
    || actor.tenant.organizationId !== organizationId || actor.tenant.teamId !== teamId) return null
  const assignment = await prisma.agentDelegation.findFirst({
    where: {
      organizationId, rootRunId, requestingUserId: userId,
      OR: [
        { targetRunId: runId, targetAgentId: agentId, status: 'working' },
        { continuationRunId: runId, coordinatorAgentId: agentId, deliveredAt: { not: null } },
      ],
      rootRun: {
        authorityCapturePending: false, delegationInvocationId: null, launchParentRunId: null,
        ticketWorkId: null, cancelRequestedAt: null,
        status: { in: ['running', 'completed'] },
        thread: { channel: buildAccessibleChannelWhere({ organizationId, teamId, userId }) },
      },
    },
    select: { outcomeJobId: true, kind: true, coordinatorAgentId: true, targetAgentId: true,
      rootRun: { select: { id: true, agentId: true, threadId: true, triggerMessageId: true,
        authorizationOrigin: true, outcomeJobId: true } } },
  })
  const root = assignment?.rootRun
  if (!root?.triggerMessageId) return null
  const origin = AuthorizedActionContextSchema.safeParse(root.authorizationOrigin)
  if (!origin.success || origin.data.actor.actorType !== 'user' || origin.data.actionContext.purpose
    || !matchesCapturedHumanAuthority(origin.data, actor)) return null
  const turn = await readOwnTurnMessages(prisma, {
    id: root.id, threadId: root.threadId, messageId: root.triggerMessageId,
  }, root.agentId, userId)
  if (!turn) {
    // Only the exact acceptance of this specialist's current job is an alternative
    // to a typed request. A schedule, a replay or a mixed turn cannot take this path.
    if (!root.outcomeJobId || assignment?.outcomeJobId !== root.outcomeJobId
      || assignment.kind !== 'specialist' || !assignment.targetAgentId) return null
    const chain = await readTurnChain(prisma, root.id)
    const proof = { userId, threadId: root.threadId, messageId: root.triggerMessageId }
    if (chain.length !== 1 || chain[0]!.drainedMessageIds.some(id => id !== proof.messageId)
      || !turnLeadsToOwnMessage(chain, { ...proof, agentId: root.agentId })
      || (await steeredMessageIdsOfRun(prisma, root.id)).length
      || !await isApprovedOutcomeDraftAssignment(prisma, { ...proof, organizationId, jobId: root.outcomeJobId, toolName: input.toolName,
        coordinatorAgentId: assignment.coordinatorAgentId, targetAgentId: assignment.targetAgentId })) return null
  }
  if (!await runTriggerContributorsAreCurrent(prisma, root.id)) return null
  return { [draftAuthority]: true, userId, messageId: root.triggerMessageId }
}
