import { type HumanAuthorityAdmission, privateTicketOwnerGrantForActor } from '@nessie/runtime'
import { GenericWorkerAssignmentSchema, privateAgentHomeKey, type RunExecuteJobPayload } from '@nessie/schemas'
import { resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { admitDelegationRun } from '../delegation/admission.js'

import type { RunContext } from './types.js'

export class PrivateAgentPlacementError extends Error {
  override readonly name = 'PrivateAgentPlacementError'
  readonly code = 'PRIVATE_AGENT_INVALID_PLACEMENT'

  constructor() {
    super('Private agents may only run in their owner home DM or their own trigger thread.')
  }
}

/**
 * The binding trigger is the durable floor, but old/manual rows can survive a
 * deployment. Re-check the loaded destination before any provider work so a
 * malformed binding cannot turn a private agent into a shared-room speaker.
 */
export const assertPrivateAgentRunPlacement = (context: RunContext): void => {
  if (context.agent.visibility !== 'private') return

  const expectedHomeDmKey = context.agent.ownerUserId
    ? privateAgentHomeKey({
      agentId: context.agent.id,
      organizationId: context.channel.organizationId,
      ownerUserId: context.agent.ownerUserId,
    })
    : null
  const isHome = expectedHomeDmKey !== null && context.channel.dmKey === expectedHomeDmKey
  const isOwnTriggerThread = context.run.trigger?.agentId === context.agent.id
    && context.run.trigger.targetThreadId === context.run.threadId

  if (!isHome && !isOwnTriggerThread) {
    throw new PrivateAgentPlacementError()
  }
}

/** Generic helpers occupy their admitted parent's channel with an isolated thread, never a new audience. */
export const assertPrivateAgentExecutionPlacement = async (
  prisma: PrismaClient, context: RunContext, payload: RunExecuteJobPayload,
  humanAuthority?: HumanAuthorityAdmission,
): Promise<void> => {
  if (context.agent.visibility !== 'private') return
  const lineage = await prisma.run.findUnique({
    where: { id: context.run.id },
    select: { ticketWorkId: true, ticketWork: { select: { taskId: true } } },
  })
  if (lineage?.ticketWorkId) {
    const actor = payload.actorContext
    if (actor.actionContext.purpose !== 'ticket.work'
      || actor.actionContext.ticketWorkId !== lineage.ticketWorkId
      || actor.actor.actorType !== 'agent' || actor.actor.actorId !== context.agent.id
      || actor.actionContext.effectiveUserId) throw new PrivateAgentPlacementError()
    const authority = lineage.ticketWork && await resolvePrivateTicketWorkAuthority(prisma, {
      organizationId: context.channel.organizationId, agentId: context.agent.id,
      runId: context.run.id, threadId: context.run.threadId,
      ticketWorkId: lineage.ticketWorkId, taskId: lineage.ticketWork.taskId, mode: 'read',
    }, { ownerGrant: privateTicketOwnerGrantForActor(actor) })
    if (!authority) throw new PrivateAgentPlacementError()
    assertPrivateAgentRunPlacement(context)
    return
  }
  if (payload.actorContext.actionContext.purpose === 'ticket.work') throw new PrivateAgentPlacementError()
  const invocationId = context.run.delegationInvocationId
  const assignment = invocationId
    ? await prisma.agentDelegation.findUnique({ where: { id: invocationId } }) : null
  if (!assignment?.workerAssignment) { assertPrivateAgentRunPlacement(context); return }
  const teamId = selectedTeamIdOf(payload.actorContext.tenant)
  if (!teamId) throw new PrivateAgentPlacementError()
  if (!assignment || assignment.kind !== 'temporary' || !assignment.workerAssignment
    || assignment.targetRunId !== context.run.id || assignment.targetAgentId !== context.agent.id
    || assignment.organizationId !== context.channel.organizationId || assignment.status === 'cancelled') {
    throw new PrivateAgentPlacementError()
  }
  GenericWorkerAssignmentSchema.parse(assignment.workerAssignment)
  const physicalScope = { thread: { channel: channelInTeamWhere(teamId, null) } }
  const [child, parent] = await Promise.all([
    prisma.run.findFirst({ where: { id: context.run.id, ...physicalScope },
      include: { thread: { include: { channel: true } } } }),
    prisma.run.findFirst({ where: { id: assignment.parentRunId, ...physicalScope }, include: { thread: true } }),
  ])
  if (!child || !parent || child.agentId !== context.agent.id || child.threadId !== context.run.threadId
    || child.delegationInvocationId !== assignment.id || child.delegationRootRunId !== assignment.rootRunId
    || child.delegationDepth !== assignment.depth || parent.cancelRequestedAt || parent.status === 'cancelled'
    || assignment.depth !== parent.delegationDepth + 1
    || assignment.rootRunId !== (parent.delegationRootRunId ?? parent.id)
    || parent.threadId !== assignment.returnThreadId || parent.threadId === child.threadId
    || parent.thread.channelId !== child.thread.channelId || child.thread.channelId !== context.channel.id
    || child.thread.channel.type !== 'dm' || child.thread.channel.visibility !== 'private'
    || child.thread.channel.organizationId !== assignment.organizationId) {
    throw new PrivateAgentPlacementError()
  }
  if (!await admitDelegationRun(prisma, child.id, payload,
    { humanAuthority })) throw new PrivateAgentPlacementError()
}
