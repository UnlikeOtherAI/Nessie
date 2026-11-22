import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere } from '@nessie/db'
import { mentionedAgentIdsFromContent } from '@nessie/runtime'
import { AgentMentionSchema, readTicketReference, type AgentMention } from '@nessie/schemas'
import { buildAgentVisibilityWhere } from '@nessie/team-admin'

import { ChannelPostForbiddenError } from './channel-posting-policy.js'
import type { MessageWithReactions } from './message-read-model.js'

export type ChannelAgent = {
  id: string
  name: string
  principalUserId?: string
  role: string
  systemPrompt: string | null
}

export type AgentMentionChannel = {
  adminOnlyPosting: boolean
  organizationId: string
  systemChannelType: string | null
  agentBindings: Array<{
    principalUserId: string | null
    agent: { agentKind: string; id: string; name: string; role: string; systemPrompt: string | null }
  }>
}

export type ResolvedAgentMentions = {
  kind: 'valid'
  agentMentions: AgentMention[]
  ordinaryMentionIds: string[]
  boundOrdinaryIds: Set<string>
  structuredOrdinaryAgents: Map<string, { id: string; name: string }>
  channelAgents: ChannelAgent[]
  mentionedAgentIds: string[]
}

/** Validate structural agent identities before any message side effect. */
export const resolveAgentMentionsForSend = async (
  prisma: PrismaClient,
  input: { channel: AgentMentionChannel; content: string; userId: string;
    /** The sender's selected team: only its agents are summoned. */
    teamId: string
    agentMentions?: AgentMention[] },
): Promise<ResolvedAgentMentions | { kind: 'invalid' }> => {
  const { channel } = input
  const agentMentions = [...new Map(
    (input.agentMentions ?? []).map((mention) => [
      `${mention.agentId}:${mention.principalUserId ?? ''}`, mention,
    ]),
  ).values()]
  if (channel.adminOnlyPosting && agentMentions.length > 0) {
    throw new ChannelPostForbiddenError('Agents cannot reply in a read-only channel')
  }
  const validPresenceMentionKeys = new Set(channel.agentBindings.flatMap((binding) =>
    binding.principalUserId && binding.agent.agentKind === 'personal_assistant'
      ? [`${binding.agent.id}:${binding.principalUserId}`]
      : [],
  ))
  const presenceMentions = agentMentions.filter(
    (mention): mention is AgentMention & { principalUserId: string } =>
      mention.principalUserId !== undefined,
  )
  if (presenceMentions.some((mention) =>
    !validPresenceMentionKeys.has(`${mention.agentId}:${mention.principalUserId}`))) {
    return { kind: 'invalid' }
  }
  const ordinaryMentionIds = [...new Set(agentMentions
    .filter((mention) => mention.principalUserId === undefined)
    .map((mention) => mention.agentId))]
  // The person's PA home has one permanent binding without a presence principal.
  // Cards there address that same DM recipient by its agent id.
  const paHome = channel.systemChannelType === 'personal_assistant' && channel.agentBindings.length === 1
  const boundOrdinaryAgents = channel.agentBindings.flatMap((binding) =>
    !binding.principalUserId && (binding.agent.agentKind !== 'personal_assistant' || paHome)
      ? [{ id: binding.agent.id, name: binding.agent.name }]
      : [],
  )
  const boundOrdinaryIds = new Set(boundOrdinaryAgents.map((agent) => agent.id))
  const unboundMentionIds = ordinaryMentionIds.filter((id) => !boundOrdinaryIds.has(id))
  if (channel.systemChannelType && unboundMentionIds.length > 0) return { kind: 'invalid' }
  const unboundMentionAgents = unboundMentionIds.length > 0
    ? await prisma.agent.findMany({
      where: {
        AND: [agentWorkingInTeamWhere(input.teamId), buildAgentVisibilityWhere({
          organizationId: channel.organizationId, userId: input.userId,
        })],
        agentKind: 'shared', deletedAt: null, visibility: 'team',
        executionMode: { not: 'external_mcp' },
        id: { in: unboundMentionIds }, organizationId: channel.organizationId,
      },
      select: { id: true, name: true },
    })
    : []
  if (unboundMentionAgents.length !== unboundMentionIds.length) return { kind: 'invalid' }
  const structuredOrdinaryAgents = new Map(
    [...boundOrdinaryAgents, ...unboundMentionAgents].map((agent) => [agent.id, agent]),
  )
  const channelAgents: ChannelAgent[] = channel.agentBindings.map((binding) => ({
    id: binding.agent.id,
    name: binding.agent.name,
    ...(binding.principalUserId ? { principalUserId: binding.principalUserId } : {}),
    role: binding.agent.role,
    systemPrompt: binding.agent.systemPrompt,
  }))
  const resolvedChannelAgents = channel.systemChannelType === 'personal_assistant'
    ? channelAgents.slice(0, 1) : channelAgents
  const mentionedAgentIds = agentMentions.length > 0
    ? ordinaryMentionIds
    : mentionedAgentIdsFromContent(input.content,
      resolvedChannelAgents.filter((agent) => agent.principalUserId === undefined))
  if (channel.adminOnlyPosting && mentionedAgentIds.length > 0) {
    throw new ChannelPostForbiddenError('Agents cannot reply in a read-only channel')
  }
  return { kind: 'valid', agentMentions, ordinaryMentionIds, boundOrdinaryIds,
    structuredOrdinaryAgents, channelAgents: resolvedChannelAgents, mentionedAgentIds }
}

/** An unbound agent mention offers an invite after the human post commits. */
export const findPendingAgentInvites = async (
  prisma: PrismaClient,
  input: { channel: AgentMentionChannel; content: string; userId: string;
    /** The sender's selected team: only its agents are invited. */
    teamId: string
    resolved: ResolvedAgentMentions },
): Promise<Array<{ id: string; name: string }>> => {
  const { channel, resolved } = input
  const pending: Array<{ id: string; name: string }> = []
  if (resolved.agentMentions.length > 0) {
    for (const agentId of resolved.ordinaryMentionIds) {
      if (resolved.boundOrdinaryIds.has(agentId)) continue
      const agent = resolved.structuredOrdinaryAgents.get(agentId)
      if (agent) pending.push(agent)
    }
  } else if (input.content.includes('@')) {
    const boundIds = new Set(resolved.channelAgents.map((agent) => agent.id))
    const candidates = await prisma.agent.findMany({
      where: {
        AND: [agentWorkingInTeamWhere(input.teamId), buildAgentVisibilityWhere({
          organizationId: channel.organizationId, userId: input.userId,
        })],
        agentKind: 'shared', deletedAt: null, visibility: 'team',
        executionMode: { not: 'external_mcp' },
        id: { notIn: [...boundIds] }, organizationId: channel.organizationId,
      },
      select: { id: true, name: true },
    })
    for (const agent of candidates) {
      const escaped = agent.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const mentionRe = new RegExp(`@${escaped}(?:\\s|$|[^\\w])`, 'i')
      if (mentionRe.test(input.content)) pending.push({ id: agent.id, name: agent.name })
    }
  }
  return pending
}

/** Structured mention identities stored by the server, never taken from a retry body. */
export const storedAgentMentionsOf = (message: { metadata: unknown }): AgentMention[] => {
  const metadata = message.metadata
  const mentions = typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>).mentions
    : undefined
  const rawAgentMentions = typeof mentions === 'object' && mentions !== null && !Array.isArray(mentions)
    ? (mentions as Record<string, unknown>).agentMentions
    : undefined
  const parsed = AgentMentionSchema.array().safeParse(rawAgentMentions)
  return parsed.success ? parsed.data : []
}

/** Rebuilds only the explicit invite offer; it never binds or wakes an agent. */
export const findPendingAgentInvitesForStoredMessage = async (
  prisma: PrismaClient,
  input: {
    channel: AgentMentionChannel
    message: { content: string; metadata: unknown }
    teamId: string
    userId: string
  },
): Promise<Array<{ id: string; name: string }>> => {
  // Replaying a committed post remains successful even if its destination has
  // since become read-only or a single-agent system conversation.
  if (input.channel.adminOnlyPosting || input.channel.systemChannelType
    || readTicketReference(input.message.metadata)) return []
  const content = input.message.content
  const agentMentions = storedAgentMentionsOf(input.message)
  const resolved = await resolveAgentMentionsForSend(prisma, {
    channel: input.channel,
    content,
    teamId: input.teamId,
    userId: input.userId,
    ...(agentMentions.length > 0 ? { agentMentions } : {}),
  })
  if (resolved.kind !== 'valid') return []
  return findPendingAgentInvites(prisma, {
    channel: input.channel,
    content,
    teamId: input.teamId,
    userId: input.userId,
    resolved,
  })
}

/** One authoritative replay shape for first-pass and insert-race recovery. */
export const replayMessageWithPendingAgentInvites = async (
  prisma: PrismaClient,
  input: {
    channel?: AgentMentionChannel
    message: MessageWithReactions
    teamId: string
    userId: string
  },
) => ({
  kind: 'replayed' as const,
  message: input.message,
  pendingAgentInvites: input.channel && input.message.userId === input.userId
    && input.message.role === 'user'
    ? await findPendingAgentInvitesForStoredMessage(prisma, {
      channel: input.channel,
      message: input.message,
      teamId: input.teamId,
      userId: input.userId,
    })
    : [],
})

export const replayMessageWithoutPendingAgentInvitesIfUnaddressed = (
  message: MessageWithReactions,
) => (readTicketReference(message.metadata) !== undefined
  || (!message.content.includes('@') && storedAgentMentionsOf(message).length === 0))
  ? { kind: 'replayed' as const, message, pendingAgentInvites: [] }
  : null
