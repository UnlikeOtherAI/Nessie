import type { ChannelSystemType, Prisma } from '@prisma/client'
import { claimThreadRunOrPend, enqueueRunExecution, inheritedRunFinancialBoundary } from '@nessie/db'
import {
  AuthorizedActionContextSchema, parseAgentId, parseRunId, parseTaskId, parseThreadId,
  withActionContext, withDelegatedSystemDmIdentity,
} from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { isDelegatedSystemDmChannelType } from '../delegated-identity.js'
import type { ActingMember } from './access.js'

export const CONVERSATION_DELIVERY_METADATA_KEY = 'agentConversationDelivery'
const DeliverySchema = z.object({ hop: z.number().int().min(1).max(4) })

const deliveryDepth = (metadata: Prisma.JsonValue | undefined): number => {
  const previous = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata[CONVERSATION_DELIVERY_METADATA_KEY] : undefined
  const parsed = DeliverySchema.safeParse(previous)
  if (previous !== undefined && !parsed.success) throw new Error('Invalid conversation delivery lineage.')
  return parsed.success ? parsed.data.hop : 0
}

/** Only the persisted trigger can carry a chain; model arguments never choose its depth. */
export const nextConversationDeliveryHop = async (
  context: BuiltinToolRuntimeContext,
): Promise<number> => {
  const trigger = await context.prisma.message.findUnique({
    where: { id: context.run.messageId }, select: { metadata: true, role: true },
  })
  const rootRunId = context.runContext?.run.delegationRootRunId
  const root = rootRunId && rootRunId !== context.run.id ? await context.prisma.run.findUnique({
    where: { id: rootRunId }, select: { triggerMessage: { select: { metadata: true } } },
  }) : null
  // A specialist branch must not reset a preceding conversation chain.
  const specialistDepth = context.runContext?.run.delegationDepth ?? 0
  const hop = Math.max(deliveryDepth(trigger?.metadata),
    deliveryDepth(root?.triggerMessage?.metadata) + specialistDepth, context.run.peerDelegationDepth ?? 0) + 1
  if (hop > 4) throw new Error('This conversation handoff chain has reached its limit. Report back to the requester.')
  return hop
}

export type DeliveryDestination = {
  id: string
  organizationId: string
  projectId: string
  teamId: string
  systemChannelType: ChannelSystemType | null
  type: string
  members: { userId: string }[]
  team: { project: { channelRoot: boolean } }
}

/** A wake uses the target's own tools and the original person's current authority. */
export const wakeConversationAgent = async (
  tx: Prisma.TransactionClient,
  context: BuiltinToolRuntimeContext,
  input: {
    member: ActingMember
    agentId: string
    threadId: string
    messageId: string
    message: string
    destination: DeliveryDestination
  },
): Promise<'claimed' | 'pended' | 'duplicate'> => {
  const { member, destination } = input
  const actorContext = withDelegatedSystemDmIdentity(AuthorizedActionContextSchema.parse({
    actor: member.actorContext.actor,
    tenant: {
      organizationId: member.organizationId,
      projectId: destination.projectId,
      teamId: member.teamId,
      channelId: destination.id,
    },
    actionContext: {
      requestId: context.actorContext.actionContext.requestId,
      purpose: 'agent.conversation',
      agentId: input.agentId,
      channelId: destination.id,
      threadId: input.threadId,
      effectiveUserId: member.userId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      agentCredentialId: context.actorContext.actionContext.agentCredentialId,
    },
  }), { systemChannelType: destination.systemChannelType })
  // The run this wake starts is the sending run's child (docs/standards/financial-boundary.md).
  const financialBoundary = await inheritedRunFinancialBoundary(tx, {
    agentId: input.agentId, parentRunId: context.run.id,
  })
  const claim = await claimThreadRunOrPend(tx, {
    agentId: input.agentId, threadId: input.threadId,
    pending: {
      actorContext, channelId: destination.id, financialBoundary, interactive: false, messageId: input.messageId,
    },
  })
  if (claim !== 'claimed') return claim
  const soleReader = isDelegatedSystemDmChannelType(destination.systemChannelType)
    || (destination.type === 'dm' && destination.members.length === 1
      && destination.members[0]?.userId === member.userId)
  const run = await tx.run.create({
    data: {
      agentId: input.agentId, financialBoundary, threadId: input.threadId, triggerMessageId: input.messageId,
      status: 'pending', replyPlacement: soleReader ? 'channel' : 'thread',
    }, select: { id: true },
  })
  const task = await tx.task.create({
    data: {
      agentId: input.agentId, organizationId: member.organizationId,
      purpose: input.message.slice(0, 200), runId: run.id, status: 'inbox',
    }, select: { id: true },
  })
  await enqueueRunExecution(tx, {
    actorContext: withActionContext(actorContext, { taskId: parseTaskId(task.id) }),
    agentId: parseAgentId(input.agentId), interactive: false,
    messageId: input.messageId, runId: parseRunId(run.id),
    taskId: parseTaskId(task.id), threadId: parseThreadId(input.threadId),
  }, `agent-conversation:${context.run.id}:${context.toolCallId ?? input.messageId}`)
  return claim
}
