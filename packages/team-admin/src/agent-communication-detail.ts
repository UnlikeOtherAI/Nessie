import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import {
  agentNoticePreservesContent, readAgentMessageNoticeForMessage, parseAgentId, parseChannelId, parseThreadId,
  ChannelDefaultTitleKindSchema,
  type AgentCommunicationDetail, type AuthorizedActionContext,
} from '@nessie/schemas'
import { canUserReadRunDerivedRecord, originalHumanAuthorId } from '@nessie/runtime'
import {
  canReadCommunicationAgent, communicationThreadWhere, readCommunicationBasis,
  type AgentCommunicationReadObserver,
} from './agent-communication-access.js'
import { loadMailboxReplies } from './agent-mailbox-replies.js'
import { canReadTemporaryDelegationRun } from './agent-specialist-jobs.js'

const participantSelect = { id: true, name: true, avatarAttachmentId: true } as const
const threadSelect = {
  id: true, title: true,
  channel: { select: {
    id: true, label: true, defaultTitleKind: true, type: true, visibility: true, systemChannelType: true,
  } },
} as const
const privateConversation = (channel: { type: string; visibility: string; systemChannelType: string | null }) =>
  channel.type === 'dm' || channel.visibility !== 'public' || channel.systemChannelType !== null
const participant = (agent: { id: string; name: string; avatarAttachmentId: string | null }) => ({
  ...agent, id: parseAgentId(agent.id),
})

/** Every direct detail read repeats live reach and disclosure; a list cursor grants nothing. */
export const getAgentCommunication = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  agentId: string,
  communicationId: string,
  options: { onRead?: AgentCommunicationReadObserver } = {},
): Promise<AgentCommunicationDetail | null> => {
  if (!await canReadCommunicationAgent(prisma, actor, agentId)) return null
  const match = /^(delegation|mailbox):(.+)$/.exec(communicationId)
  if (!match || !z.string().uuid().safeParse(match[2]).success) return null
  const id = match[2]!
  const threadWhere = communicationThreadWhere(actor)
  if (match[1] === 'delegation') {
    const record = await prisma.agentDelegation.findFirst({
      where: {
        id, organizationId: actor.tenant.organizationId,
        OR: [{ coordinatorAgentId: agentId }, { targetAgentId: agentId }],
        parentRun: { thread: threadWhere }, rootRun: { thread: threadWhere },
        AND: [{ OR: [{ targetRunId: null }, { targetRun: { thread: threadWhere } }] }],
      },
      include: {
        coordinator: { select: participantSelect }, targetAgent: { select: participantSelect },
        parentRun: { select: { thread: { select: threadSelect },
          triggerMessage: { select: {
            role: true, userId: true, metadata: true, agentId: true, onBehalfOfUserId: true,
          } } } },
        rootRun: { select: { threadId: true } },
        targetRun: { select: { thread: { select: threadSelect } } },
      },
    })
    if (!record) return null
    const origin = record.parentRun.thread
    const destination = await prisma.thread.findFirst({
      where: { id: record.returnThreadId, AND: [threadWhere] }, select: threadSelect,
    })
    if (!destination || !await canReadCommunicationAgent(prisma, actor, record.coordinatorAgentId)) return null
    const targetVisible = record.kind === 'temporary' && record.targetRunId
      ? await canReadTemporaryDelegationRun(prisma, actor, record.targetAgentId, record.targetRunId)
      : await canReadCommunicationAgent(prisma, actor, record.targetAgentId)
    if (!targetVisible) return null
    for (const runId of new Set([record.rootRunId, record.parentRunId, record.targetRunId])) {
      if (runId && !await canUserReadRunDerivedRecord(prisma, {
        organizationId: actor.tenant.organizationId,
        runId, userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
      })) return null
    }
    const briefSource = await readCommunicationBasis(prisma, actor, {
      agentId: record.coordinatorAgentId, channelId: origin.channel.id,
      basis: record.briefDisclosureBasis, sources: record.briefPrivateSources,
    })
    if (!briefSource) return null
    const resultSource = record.resultText !== null ? await readCommunicationBasis(prisma, actor, {
      agentId: record.targetAgentId, channelId: destination.channel.id,
      basis: record.resultDisclosureBasis, sources: record.resultPrivateSources,
    }) : null
    if (record.resultText !== null && !resultSource) return null
    options.onRead?.({
      channels: [origin.channel, destination.channel, ...(record.targetRun ? [record.targetRun.thread.channel] : [])],
      channelIds: [...new Set([origin.channel.id, destination.channel.id,
        ...(record.targetRun ? [record.targetRun.thread.channel.id] : [])])],
      // Temporary identities are readable through their supervised invocation,
      // not an ordinary private-agent scope a subsequent audience could satisfy.
      agentIds: record.kind === 'temporary'
        ? [record.coordinatorAgentId] : [record.coordinatorAgentId, record.targetAgentId],
      basis: [...briefSource.basis, ...(resultSource?.basis ?? [])],
      disclosureSources: [...briefSource.disclosureSources, ...(resultSource?.disclosureSources ?? []),
        ...(privateConversation(origin.channel)
          && !briefSource.disclosureSources.some((entry) => entry.sourceChannelId === origin.channel.id) ? [{
          sourceChannelId: origin.channel.id,
          sourceAuthorUserId: record.parentRun.triggerMessage
            ? originalHumanAuthorId(record.parentRun.triggerMessage) : null,
        }] : [])],
    })
    return {
      id: communicationId, title: origin.title ?? `${record.coordinator.name} → ${record.targetAgent.name}`,
      lastActivityAt: record.updatedAt.toISOString(),
      participants: [...new Map([record.coordinator, record.targetAgent]
        .map((agent) => [agent.id, participant(agent)])).values()],
      lastMessagePreview: (record.resultText ?? record.brief).slice(0, 120),
      threadId: parseThreadId(origin.id),
      channel: {
        id: parseChannelId(origin.channel.id),
        label: origin.channel.label,
        defaultTitleKind: ChannelDefaultTitleKindSchema.nullable().parse(origin.channel.defaultTitleKind ?? null),
      },
      messages: [
        { id: `${communicationId}:brief`, agentId: parseAgentId(record.coordinatorAgentId),
          threadId: parseThreadId(origin.id), content: record.brief, createdAt: record.createdAt.toISOString() },
        ...(record.resultText !== null ? [{
          id: `${communicationId}:result`, agentId: parseAgentId(record.targetAgentId),
          threadId: parseThreadId(destination.id), content: record.resultText,
          createdAt: (record.finishedAt ?? record.updatedAt).toISOString(),
        }] : []),
      ],
      ...(record.status === 'failed' || record.status === 'cancelled' ? { outcome: record.status } : {}),
    }
  }
  const record = await prisma.agentMailboxMessage.findFirst({
    where: {
      id, organizationId: actor.tenant.organizationId,
      OR: [{ fromAgentId: agentId }, { toAgentId: agentId }],
      fromAgentId: { not: null }, toAgentId: { not: null }, thread: threadWhere,
    },
    include: { thread: { select: threadSelect }, taskSet: { select: { originThreadId: true } } },
  })
  if (!record?.thread || !record.fromAgentId || !record.toAgentId) return null
  const agentIds = [...new Set([record.fromAgentId, record.toAgentId])]
  for (const involvedAgentId of agentIds) {
    if (!await canReadCommunicationAgent(prisma, actor, involvedAgentId)) return null
  }
  let originChannel: { id: string; visibility: string; type: string; systemChannelType: string | null } | undefined
  if (record.taskSet) {
    if (!record.taskSet.originThreadId) return null
    const sourceThread = await prisma.thread.findFirst({
      where: { id: record.taskSet.originThreadId, AND: [threadWhere] },
      select: { channel: { select: { id: true, visibility: true, type: true, systemChannelType: true } } },
    })
    if (!sourceThread) return null
    originChannel = sourceThread.channel
  }
  const source = await readCommunicationBasis(prisma, actor, {
    agentId: record.fromAgentId, channelId: record.thread.channel.id,
    basis: record.basis, sources: record.disclosureSources,
  })
  if (!source) return null
  const responses = await loadMailboxReplies(prisma, actor, {
    mailboxId: record.id, recipientAgentId: record.toAgentId, threadId: record.thread.id,
  })
  if (!responses) return null
  const agents = await prisma.agent.findMany({ where: { id: { in: agentIds } }, select: participantSelect })
  if (agents.length !== agentIds.length) return null
  const orderedAgents = agentIds.map((involvedId) => agents.find((agent) => agent.id === involvedId)!)
  options.onRead?.({
    ...source, agentIds,
    channels: [...source.channels, ...(originChannel ? [originChannel] : []),
      ...responses.replies.flatMap((entry) => entry.source.channels)],
    basis: [...source.basis, ...responses.replies.flatMap((entry) => entry.source.basis)],
    disclosureSources: [...source.disclosureSources, ...(privateConversation(record.thread.channel)
      && !source.disclosureSources.some((entry) => entry.sourceChannelId === record.thread!.channel.id) ? [{
      sourceChannelId: record.thread.channel.id,
      sourceAuthorUserId: null,
    }] : []), ...(originChannel && privateConversation(originChannel)
      && !source.disclosureSources.some((entry) => entry.sourceChannelId === originChannel!.id) ? [{
        sourceChannelId: originChannel.id, sourceAuthorUserId: null,
      }] : []), ...responses.replies.flatMap((entry) => entry.source.disclosureSources)],
    channelIds: [...new Set([...source.channelIds, ...(originChannel ? [originChannel.id] : [])])],
  })
  const lastReply = responses.replies.at(-1)?.reply
  const lastMessageNotice = lastReply ? readAgentMessageNoticeForMessage(lastReply) : null
  return {
    id: communicationId, title: record.subject ?? record.thread.title ?? orderedAgents.map((a) => a.name).join(' → '),
    lastActivityAt: new Date(Math.max(record.updatedAt.getTime(),
      ...responses.replies.map(({ reply }) => reply.createdAt.getTime()))).toISOString(),
    participants: orderedAgents.map(participant),
    lastMessagePreview: lastMessageNotice && !agentNoticePreservesContent(lastMessageNotice)
      ? '' : (lastReply?.content ?? record.body).slice(0, 120),
    ...(lastMessageNotice ? { lastMessageNotice } : {}),
    threadId: parseThreadId(record.thread.id),
    channel: {
      id: parseChannelId(record.thread.channel.id),
      label: record.thread.channel.label,
      defaultTitleKind: ChannelDefaultTitleKindSchema.nullable().parse(record.thread.channel.defaultTitleKind ?? null),
    },
    messages: [{ id: communicationId, agentId: parseAgentId(record.fromAgentId),
      threadId: parseThreadId(record.thread.id), content: record.body, createdAt: record.createdAt.toISOString() },
      ...responses.replies.map(({ reply }) => ({
        id: reply.id, agentId: parseAgentId(record.toAgentId!), threadId: parseThreadId(reply.threadId),
        content: reply.content, createdAt: reply.createdAt.toISOString(),
        ...(readAgentMessageNoticeForMessage(reply)
          ? { notice: readAgentMessageNoticeForMessage(reply)! } : {}),
      }))],
    ...(responses.cancelled ? { outcome: 'cancelled' as const } : {}),
    ...(responses.failed ? { outcome: 'failed' as const } : {}),
    ...(record.status === 'dead_letter' ? { outcome: 'failed' as const } : {}),
  }
}
