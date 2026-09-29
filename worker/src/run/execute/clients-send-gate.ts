import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_TOOL_ID } from '@nessie/runtime'
import { CLIENTS_AGENT_REPLY_CAPS, CLIENTS_REPLY_PURPOSE, type ClientsResponseMode } from '@nessie/schemas'
import { commsAgentRoleAuthorized, listAgentClientChannels, type ClientsReach } from '@nessie/team-admin'

import { clientsReach } from '../clients-reach.js'
import { decodeClientsReplyToken } from '../pa-tools/clients-reply-token.js'
import { liveApproverOrNull } from './approver.js'
import { subtractImpliedScopes, type BasisScope } from './disclosure-basis.js'
import type { RunContext } from './types.js'

/**
 * Whether a proposed `clients_reply` needs a person before it reaches a
 * customer (docs/plans/2026-09-28-comms/event-triggers.md §7). The
 * requirement is structural, stated here rather than in `PolicyRule` rows,
 * because the policy evaluator defaults to allow and seeds no rule for it.
 *
 * Approval is not required only when all four hold, checked in this order:
 *
 *  1. the agent's live trigger on the channel is in `automatic` mode, and
 *     whoever installed it still manages the channel (or is an organisation
 *     owner or admin) and is an active member;
 *  2. the run is a customer's wake (`clients.reply`) of the very conversation
 *     the reply token names;
 *  3. the run consumed nothing beyond what its activity room implies — the
 *     organisation, project, team and channel of the room, and its agents;
 *  4. the conversation is under both reply limits.
 *
 * The limits are enforced inside the send's claim for every agent-written
 * reply; this count only lets the card say why it was asked.
 */

export type ClientsSendGateDecision = {
  required: boolean
  reason: 'role_needs_approval' | 'not_this_conversations_wake'
    | 'external_disclosure' | 'limit_reached' | null
  /** What the run read that the customer cannot reach, named for the approver. */
  externalSources: BasisScope[]
  /** Which limit was reached, for the card's sentence. */
  limit?: { window: 'hour' | 'day'; max: number }
}

const HOUR_MS = 60 * 60 * 1000
const PROVIDER_NAMES: Readonly<Record<string, string>> = { facebook: 'Facebook', instagram: 'Instagram' }

/** Why the person is being asked, in their words. */
export const clientsGateReason = (decision: ClientsSendGateDecision): string => {
  switch (decision.reason) {
    case 'role_needs_approval':
      return 'This agent’s replies on this channel are approved by a person.'
    case 'not_this_conversations_wake':
      return 'Nobody’s message woke the agent for this reply, so a person approves it.'
    case 'external_disclosure':
      return 'This reply was built from material the customer cannot reach: '
        + decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`).join(', ')
    case 'limit_reached':
      return decision.limit?.window === 'day'
        ? `The agent has already replied ${decision.limit.max} times to this conversation in the last day.`
        : `The agent has already replied ${decision.limit?.max ?? CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour} `
          + 'times to this conversation in the last hour.'
    default:
      return 'This reply needs your approval before it reaches the customer.'
  }
}

export type ClientsSendTarget = {
  conversationId: string
  assignedUserId: string | null
  /** The customer's name at the provider: customer-controlled text. */
  customerLabel: string
  endpoint: {
    id: string; organizationId: string; teamId: string; label: string; provider: string
    monitorUserId: string | null; roomChannelId: string | null
  }
  /** The agent's live trigger on the channel; null when it answers a person there. */
  access: { mode: ClientsResponseMode; installedByUserId: string } | null
}

/**
 * The conversation the token names, when every stream of it is on a channel
 * the run reaches — its wake's, or its person's — with the agent's own
 * trigger there if it has one; null otherwise, and the tool refuses it.
 */
const loadTarget = async (
  prisma: PrismaClient,
  context: RunContext,
  conversationId: string,
  reach: ClientsReach | null,
): Promise<ClientsSendTarget | null> => {
  const channels = await listAgentClientChannels(prisma, {
    organizationId: context.channel.organizationId, agentId: context.agent.id, reach,
  })
  const byEndpoint = new Map(channels.map((channel) => [channel.endpointId, channel]))
  const conversation = await prisma.commsConversation.findFirst({
    where: { id: conversationId, organizationId: context.channel.organizationId },
    select: {
      id: true, assignedUserId: true,
      streams: {
        orderBy: { streamId: 'asc' },
        select: { stream: { select: { endpointId: true, customerDisplayName: true } } },
      },
    },
  })
  const first = conversation?.streams[0]?.stream
  const channel = first ? byEndpoint.get(first.endpointId) : undefined
  if (!conversation || !first || !channel
    || conversation.streams.some(({ stream }) => !byEndpoint.has(stream.endpointId))) return null
  return {
    conversationId: conversation.id,
    assignedUserId: conversation.assignedUserId,
    customerLabel: first.customerDisplayName ?? `${PROVIDER_NAMES[channel.provider] ?? channel.provider} customer`,
    endpoint: {
      id: channel.endpointId, organizationId: channel.organizationId, teamId: channel.teamId,
      label: channel.label, provider: channel.provider,
      monitorUserId: channel.monitorUserId, roomChannelId: channel.roomChannelId,
    },
    access: channel.role ? { mode: channel.role.mode, installedByUserId: channel.role.installedByUserId } : null,
  }
}

/** What the activity room already implies: its organisation, project, team, channel and agents. */
const roomImpliedScopes = async (
  prisma: PrismaClient,
  endpoint: ClientsSendTarget['endpoint'],
): Promise<BasisScope[]> => {
  const room = endpoint.roomChannelId
    ? await prisma.channel.findUnique({
      where: { id: endpoint.roomChannelId },
      select: { id: true, projectId: true, teamId: true, agentBindings: { select: { agentId: true } } },
    })
    : null
  return [
    { scopeId: endpoint.organizationId, scopeType: 'organization' },
    { scopeId: endpoint.teamId, scopeType: 'team' },
    ...(room ? [
      { scopeId: room.projectId, scopeType: 'project' },
      { scopeId: room.teamId, scopeType: 'team' },
      { scopeId: room.id, scopeType: 'channel' },
      ...room.agentBindings.map((binding) => ({ scopeId: binding.agentId, scopeType: 'agent' })),
    ] : []),
  ]
}

const agentRepliesSince = (prisma: PrismaClient, conversationId: string, since: Date) =>
  prisma.commsMessage.count({
    where: { conversationId, kind: 'outbound', authorAgentId: { not: null }, createdAt: { gt: since } },
  })

/** The run a reply is proposed in: its purpose, and the person behind it, if any. */
type GateRun = { purpose: string | null | undefined; requesterUserId: string | null }

const assess = async (
  prisma: PrismaClient,
  context: RunContext,
  input: { args: Record<string, unknown>; run: GateRun; now?: Date },
): Promise<{ decision: ClientsSendGateDecision; target: ClientsSendTarget | null }> => {
  const token = decodeClientsReplyToken(input.args.replyToken)
  const reach = await clientsReach(prisma, {
    purpose: input.run.purpose,
    effectiveUserId: input.run.requesterUserId,
    commsConversationId: context.commsConversationId ?? null,
  })
  // A token this worker did not write, or a conversation off the run's
  // channels: the tool refuses it, so there is nothing to approve.
  const target = token ? await loadTarget(prisma, context, token.c, reach) : null
  if (!token || !target) return { decision: { externalSources: [], reason: null, required: false }, target }
  const externalSources = subtractImpliedScopes(
    context.consumedSources.list(),
    await roomImpliedScopes(prisma, target.endpoint),
  )
  const ask = (reason: NonNullable<ClientsSendGateDecision['reason']>, extra: Partial<ClientsSendGateDecision> = {}) =>
    ({ decision: { externalSources, reason, required: true, ...extra }, target })
  const authorized = target.access?.mode === 'automatic' && await commsAgentRoleAuthorized(prisma, {
    endpointId: target.endpoint.id,
    grantedByUserId: target.access.installedByUserId,
    organizationId: target.endpoint.organizationId,
  })
  if (!authorized) return ask('role_needs_approval')
  if (input.run.purpose !== CLIENTS_REPLY_PURPOSE || context.commsConversationId !== token.c) {
    return ask('not_this_conversations_wake')
  }
  if (externalSources.length > 0) return ask('external_disclosure')
  const now = (input.now ?? new Date()).getTime()
  const [lastHour, lastDay] = await Promise.all([
    agentRepliesSince(prisma, token.c, new Date(now - HOUR_MS)),
    agentRepliesSince(prisma, token.c, new Date(now - 24 * HOUR_MS)),
  ])
  if (lastHour >= CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour) {
    return ask('limit_reached', { limit: { window: 'hour', max: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour } })
  }
  if (lastDay >= CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay) {
    return ask('limit_reached', { limit: { window: 'day', max: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay } })
  }
  return { decision: { externalSources, reason: null, required: false }, target }
}

export const evaluateClientsSendGate = async (
  prisma: PrismaClient,
  context: RunContext,
  input: {
    args: Record<string, unknown>
    purpose: string | null | undefined
    requesterUserId?: string | null
    now?: Date
  },
): Promise<ClientsSendGateDecision> => (await assess(prisma, context, {
  args: input.args,
  run: { purpose: input.purpose, requesterUserId: input.requesterUserId ?? null },
  ...(input.now ? { now: input.now } : {}),
})).decision

/**
 * Who is asked, the first of these who is live: the conversation's assignee;
 * the run's requester when they hold a responder or manager grant on the
 * channel; the channel's monitor; else one of its managers, as an attention
 * alert falls back to them. Null only when nobody on the channel is live.
 */
export const clientsReplyApprover = async (
  prisma: PrismaClient,
  input: { target: ClientsSendTarget; requesterUserId: string | null },
): Promise<string | null> => {
  const { endpoint } = input.target
  const organizationId = endpoint.organizationId
  const requesterGrant = input.requesterUserId
    ? await prisma.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: endpoint.id, userId: input.requesterUserId } },
      select: { role: true },
    })
    : null
  for (const userId of [
    input.target.assignedUserId,
    requesterGrant ? input.requesterUserId : null,
    endpoint.monitorUserId,
  ]) {
    const live = await liveApproverOrNull(prisma, { organizationId, userId })
    if (live) return live
  }
  const managers = await prisma.commsEndpointGrant.findMany({
    where: { endpointId: endpoint.id, role: 'manager' },
    orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
    select: { userId: true },
  })
  for (const manager of managers) {
    const live = await liveApproverOrNull(prisma, { organizationId, userId: manager.userId })
    if (live) return live
  }
  return null
}

/**
 * The `structuralGate` hook for `clients_reply`. It owns the tool: approval
 * not required still answers `{ escalate: false }`, never null, so the reply
 * never falls through to the send-as-you standing-consent path — nobody's
 * account is being borrowed here. Every other tool returns null.
 */
export const buildClientsReplyApprovalHook = (
  prisma: PrismaClient,
  context: RunContext,
  run: GateRun,
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== CLIENTS_REPLY_TOOL_ID) return null
    const { decision, target } = await assess(prisma, context, { args: input.args, run })
    if (!decision.required || !target) return { escalate: false }
    // The card lands in this run's room. In the channel's own activity room —
    // whose audience is exactly the people who may read the conversation — it
    // carries the customer's name and the draft; anywhere else neither, and
    // the conversation is read where it lives.
    const inActivityRoom = target.endpoint.roomChannelId !== null
      && context.channel.id === target.endpoint.roomChannelId
    const draft = typeof input.args.text === 'string' ? input.args.text : null
    return {
      escalate: true,
      reason: clientsGateReason(decision),
      contextExtra: {
        commsConversationId: target.conversationId,
        commsEndpointId: target.endpoint.id,
        clientsChannel: `${target.endpoint.label} on ${PROVIDER_NAMES[target.endpoint.provider] ?? target.endpoint.provider}`,
        externalDisclosureSources: decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`),
        ...(inActivityRoom ? { clientsCustomer: target.customerLabel, ...(draft ? { clientsDraft: draft } : {}) } : {}),
      },
      requiredApproverUserId: await clientsReplyApprover(prisma, { target, requesterUserId: run.requesterUserId }),
    }
  }
