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
  input: {
    organizationId: string; teamId: string; agentId: string; runId: string; toolName: string; rootRunId?: string | null
  },
): Promise<DelegatedDraftRequester | null> => {
  const { organizationId, teamId, agentId, runId, rootRunId } = input
  const { actorId: userId, actorType } = actor.actor
  if (!rootRunId || rootRunId === runId || actorType !== 'user'
    || actor.actionContext.purpose !== 'agent.specialist_delegation'
    || actor.actionContext.effectiveUserId !== userId
    || actor.tenant.organizationId !== organizationId || actor.tenant.teamId !== teamId) return null
  // A specialist returning from a child is both that child's coordinator and
  // the target of its own assignment. Only the latter identifies its authority.
  const current = await prisma.run.findFirst({
    where: { id: runId, agentId, delegationRootRunId: rootRunId, cancelRequestedAt: null },
    select: { delegationInvocationId: true, continuationOfRunId: true, outcomeJobId: true },
  })
  if (!current || !current.delegationInvocationId && (!current.continuationOfRunId || current.outcomeJobId)) return null
  const assignment = await prisma.agentDelegation.findFirst({
    where: {
      organizationId, rootRunId, requestingUserId: userId, outcomeJobId: current.outcomeJobId,
      // A temporary worker can share its parent’s agent ID. It cannot carry
      // the proof. The original coordinator can still return from that worker.
      ...(current.delegationInvocationId
        ? { id: current.delegationInvocationId, targetRunId: runId, targetAgentId: agentId, status: 'working',
          kind: 'specialist', ...(!current.outcomeJobId ? { relationship: { enabled: true, organizationId } } : {}) }
        : { continuationRunId: runId, parentRunId: current.continuationOfRunId!, coordinatorAgentId: agentId,
          deliveredAt: { not: null } }),
      rootRun: {
        authorityCapturePending: false, delegationInvocationId: null, launchParentRunId: null,
        outcomeJobId: current.outcomeJobId,
        ticketWorkId: null, cancelRequestedAt: null,
        status: { in: ['running', 'completed'] },
        thread: { channel: buildAccessibleChannelWhere({ organizationId, teamId, userId }) },
      },
    },
    select: { coordinatorAgentId: true,
      rootRun: { select: { id: true, agentId: true, threadId: true, triggerMessageId: true,
        authorizationOrigin: true, outcomeJobId: true } } },
  })
  if (!assignment?.rootRun.triggerMessageId) return null
  const root = assignment.rootRun
  const messageId = assignment.rootRun.triggerMessageId
  const origin = AuthorizedActionContextSchema.safeParse(root.authorizationOrigin)
  if (!origin.success || origin.data.actor.actorType !== 'user' || origin.data.actionContext.purpose
    || !matchesCapturedHumanAuthority(origin.data, actor)) return null
  const proof = { userId, threadId: root.threadId, messageId }
  if (current.outcomeJobId) {
    // A typed acceptance carries ordinary authorship too. The job's approved
    // audience and action must constrain every turn, including a later reopen.
    if (!current.delegationInvocationId) return null
    const chain = await readTurnChain(prisma, root.id)
    if (chain.length !== 1 || chain[0]!.drainedMessageIds.some(id => id !== messageId)
      || !turnLeadsToOwnMessage(chain, { ...proof, agentId: root.agentId })
      || (await steeredMessageIdsOfRun(prisma, root.id)).length) return null
    const response = await prisma.agentCard.findUnique({
      where: { responseMessageId: messageId }, select: { id: true },
    })
    if (!response && !await readOwnTurnMessages(prisma, { id: root.id, ...proof }, root.agentId, userId)) return null
    if (!await isApprovedOutcomeDraftAssignment(prisma, {
      ...proof, organizationId, jobId: current.outcomeJobId, toolName: input.toolName,
      coordinatorAgentId: assignment.coordinatorAgentId, targetAgentId: agentId, responseCardId: response?.id ?? null,
    })) return null
  } else if (!await readOwnTurnMessages(prisma, { id: root.id, ...proof }, root.agentId, userId)) return null
  if (!await runTriggerContributorsAreCurrent(prisma, root.id)) return null
  return { [draftAuthority]: true, userId, messageId }
}
