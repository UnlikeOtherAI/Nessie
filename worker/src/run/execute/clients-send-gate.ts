import { readClientsRunAuthorityBinding } from '../../control/clients-run-authority-binding.js'
import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_TOOL_ID } from '@nessie/runtime'
import { CLIENTS_AGENT_REPLY_CAPS, CLIENTS_REPLY_PURPOSE, COMMS_SCREENING_ORDINARY_PROBABILITY,
  COMMS_SCREENING_SEND_WAIT_MS } from '@nessie/schemas'
import { prepareCommsAgentEndpointAuthority, findAgentChannelRole, prepareCommsQuestionReplyAuthority,
  prepareCommsServiceReplyAuthority, type CommsSourceAuthorityDeps } from '@nessie/team-admin'

import { decodeClientsReplyToken } from '@nessie/team-admin'
import { liveApproverOrNull } from './approver.js'
import { unlistedLinkHosts } from './customer-link-hosts.js'
import { subtractImpliedScopes, type BasisScope } from './disclosure-basis.js'
import type { RunContext } from './types.js'

/** Send policy depends on customer/run provenance, not the rest of execution setup. */
export type ClientsSendGateContext = Pick<RunContext, 'consumedSources' | 'commsConversationId'> & {
  agent: Pick<RunContext['agent'], 'id'>
  channel: Pick<RunContext['channel'], 'organizationId'>
  run?: Pick<RunContext['run'], 'id'>
}

/**
 * Whether a proposed `clients_reply` needs a person before it reaches a
 * customer (docs/plans/2026-09-28-comms/meta-channel-agents.md §5). The
 * requirement is structural, stated here rather than in `PolicyRule` rows,
 * because the policy evaluator defaults to allow and seeds no rule for it.
 *
 * Ordinary email requires human Send, including legacy `auto` grants. Only
 * the fresh exact Share-answer wake may use its human-released reply authority,
 * and, on every channel, the fresh wake a settled customer service result
 * queued (`prepareCommsServiceReplyAuthority`): the service's standing grant or
 * a manager's Approve is the human release for that exact result, in place of
 * rule 1 (docs/standards/clients-services.md, Decision 1).
 * For other providers, approval is not required only when all four
 * hold, checked in this order:
 *
 *  1. the agent's role on the channel is `auto`, and whoever set it still
 *     manages the channel and is an active member;
 *  2. the run is a customer's wake (`clients.reply`) of the very conversation
 *     the reply token names;
 *  3. the run consumed nothing beyond what its activity room implies — the
 *     organisation, project, team and channel of the room, and its agents,
 *     and on a website chat the folders its page names to answer visitors
 *     from (what a page in them was built from still counts on its own);
 *  4. every customer message the reply answers has a finished screening
 *     (`comms-message-screening.ts`) that found a confident `ordinary`: a
 *     flagged one, an unavailable one, or one still running after a short
 *     wait turns the reply into a draft. A verdict never releases a draft.
 *     Email is not asked: a person already released its reply;
 *  5. every host the reply names is the team's own — a verified email domain
 *     or one of its website chats' Allowed websites (`customer-link-hosts.ts`);
 *  6. the conversation is under both reply limits.
 *
 * The limits are enforced inside the send's claim for every agent-written
 * reply; this count only lets the card say why it was asked.
 */

export type ClientsSendGateDecision = {
  required: boolean
  reason: 'role_needs_approval' | 'not_this_conversations_wake'
    | 'external_disclosure' | 'screened_message' | 'screening_unavailable' | 'screening_pending'
    | 'unlisted_link' | 'limit_reached' | null
  /** What the run read that the customer cannot reach, named for the approver. */
  externalSources: BasisScope[]
  /** Which limit was reached, for the card's sentence. */
  limit?: { window: 'hour' | 'day'; max: number }
  /** The hosts the reply names that are not the team's own, for the card's sentence. */
  unlistedHosts?: string[]
}

const HOUR_MS = 60 * 60 * 1000
const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  facebook: 'Facebook', instagram: 'Instagram', whatsapp: 'WhatsApp', web: 'Website chat',
}

/** Why the person is being asked, in their words. Never the customer's name or the draft. */
export const clientsGateReason = (decision: ClientsSendGateDecision): string => {
  switch (decision.reason) {
    case 'role_needs_approval':
      return 'This agent’s replies on this channel are approved by a person.'
    case 'not_this_conversations_wake':
      return 'Nobody’s message woke the agent for this reply, so a person approves it.'
    case 'external_disclosure':
      return 'This reply was built from material the customer cannot reach: '
        + decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`).join(', ')
    case 'screened_message':
      return 'A message this reply answers did not read as an ordinary customer message, so a person approves it.'
    case 'screening_unavailable':
      return 'A message this reply answers could not be checked, so a person approves it.'
    case 'screening_pending':
      return 'A message this reply answers was still being checked, so a person approves it.'
    case 'unlisted_link':
      return `This reply links to a site that is not the team’s own: ${(decision.unlistedHosts ?? []).join(', ')}`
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
  endpoint: {
    id: string; organizationId: string; teamId: string; label: string; provider: string
    monitorUserId: string | null; roomChannelId: string | null
  }
  access: { mode: string; grantedByUserId: string }
}

/** The conversation the token names, on a channel this agent was added to; null otherwise. */
const loadTarget = async (
  prisma: PrismaClient,
  context: ClientsSendGateContext,
  conversationId: string,
  streamId: string,
): Promise<ClientsSendTarget | null> => {
  const conversation = await prisma.commsConversation.findFirst({
    where: { id: conversationId, organizationId: context.channel.organizationId },
    select: {
      id: true, assignedUserId: true,
      streams: { where: { streamId }, take: 1, select: { stream: { select: { endpoint: { select: {
        id: true, organizationId: true, teamId: true, label: true, provider: true,
        monitorUserId: true, roomChannelId: true,
      } } } } } },
    },
  })
  const endpoint = conversation?.streams[0]?.stream.endpoint
  if (!conversation || !endpoint) return null
  const role = await findAgentChannelRole(prisma, { endpointId: endpoint.id, agentId: context.agent.id })
  // A `read` role answers nothing, so the tool refuses it and there is nothing to approve.
  return role && role.mode !== 'read'
    ? { conversationId: conversation.id, assignedUserId: conversation.assignedUserId, endpoint,
      access: { mode: role.mode, grantedByUserId: role.grantorUserId } }
    : null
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
      ...(room.projectId ? [{ scopeId: room.projectId, scopeType: 'project' }] : []),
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

/** Why the messages a reply answers keep it from going out on its own, or null when every one is clear. */
export type CoveredScreeningBlock = 'screened_message' | 'screening_unavailable' | 'screening_pending'

/** How the gate waits for a screening still running; a test hands in a short wait. */
export type ScreeningWait = { totalMs: number; intervalMs: number; sleep?: (ms: number) => Promise<void> }
const DEFAULT_WAIT: ScreeningWait = { totalMs: COMMS_SCREENING_SEND_WAIT_MS, intervalMs: 500 }

/**
 * The screenings of every customer message the reply answers — each one since
 * the last reply to the conversation — counted, never sampled: a flood of
 * ordinary messages cannot push a flagged one out of view. Flagged first, then
 * unavailable (no model, no payer, a failure, a malformed answer, or skipped),
 * then a message with no finished screening yet.
 *
 * A reply that failed answered nothing, and the reply being sent is not a
 * reply yet: the send's claim writes its `pending` row before asking again, so
 * that row (`claimId`, its send key) is not "the last reply" — counting it
 * covered no message at all and let every unscreened one through.
 */
export const coveredScreeningBlock = async (
  prisma: PrismaClient,
  conversationId: string,
  claimId?: string,
): Promise<CoveredScreeningBlock | null> => {
  const lastReply = await prisma.commsMessage.findFirst({ where: { conversationId, kind: 'outbound',
    AND: [{ OR: [{ deliveryState: null }, { deliveryState: { not: 'failed' } }] },
      ...(claimId ? [{ OR: [{ clientRequestId: null }, { clientRequestId: { not: claimId } }] }] : [])] },
  orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true } })
  const covered = { conversationId, kind: 'inbound' as const, importedAt: null, providerDeletedAt: null,
    ...(lastReply ? { occurredAt: { gte: lastReply.occurredAt } } : {}) }
  const [flagged, unavailable, unfinished] = await Promise.all([
    prisma.commsMessageScreening.count({ where: { conversationId, state: 'done', message: covered,
      OR: [{ verdict: { not: 'ordinary' } }, { verdict: null }, { probability: null },
        { probability: { lt: COMMS_SCREENING_ORDINARY_PROBABILITY } }] } }),
    prisma.commsMessageScreening.count({ where: { conversationId, state: 'unavailable', message: covered } }),
    prisma.commsMessage.count({ where: { ...covered,
      OR: [{ screening: { is: null } }, { screening: { is: { state: 'pending' } } }] } }),
  ])
  if (flagged > 0) return 'screened_message'
  if (unavailable > 0) return 'screening_unavailable'
  return unfinished > 0 ? 'screening_pending' : null
}

/** The same question, waiting a few seconds for a screening that is still running to finish. */
const awaitCoveredScreening = async (
  prisma: PrismaClient,
  conversationId: string,
  wait: ScreeningWait,
): Promise<CoveredScreeningBlock | null> => {
  const sleep = wait.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  let block = await coveredScreeningBlock(prisma, conversationId)
  for (let waited = 0; block === 'screening_pending' && waited < wait.totalMs; waited += wait.intervalMs) {
    await sleep(wait.intervalMs)
    block = await coveredScreeningBlock(prisma, conversationId)
  }
  return block
}

const assess = async (
  prisma: PrismaClient,
  context: ClientsSendGateContext,
  input: { args: Record<string, unknown>; purpose: string | null | undefined; now?: Date
    screeningWait?: ScreeningWait },
  deps: CommsSourceAuthorityDeps = {},
): Promise<{ decision: ClientsSendGateDecision; target: ClientsSendTarget | null }> => {
  const token = decodeClientsReplyToken(input.args.replyToken)
  // A token this worker did not write, or a conversation off the agent's
  // channels: the tool refuses it, so there is nothing to approve.
  const target = token ? await loadTarget(prisma, context, token.c, token.s) : null
  if (!token || !target) return { decision: { externalSources: [], reason: null, required: false }, target }
  const externalSources = subtractImpliedScopes(
    context.consumedSources.list(),
    await roomImpliedScopes(prisma, target.endpoint),
  )
  const ask = (reason: NonNullable<ClientsSendGateDecision['reason']>, extra: Partial<ClientsSendGateDecision> = {}) =>
    ({ decision: { externalSources, reason, required: true, ...extra }, target })
  const questionReply = target.endpoint.provider === 'email' && context.run?.id
    ? await prepareCommsQuestionReplyAuthority(prisma, {
      organizationId: context.channel.organizationId, agentId: context.agent.id, runId: context.run.id,
      purpose: input.purpose, conversationId: context.commsConversationId ?? undefined, receipt: token,
    }, deps) : null
  const binding = input.purpose === CLIENTS_REPLY_PURPOSE && context.run?.id
    ? await readClientsRunAuthorityBinding(prisma, { runId: context.run.id, agentId: context.agent.id,
      organizationId: context.channel.organizationId }) : undefined
  const standing = target.endpoint.provider !== 'email'
    ? await prepareCommsAgentEndpointAuthority(prisma, { endpointId: target.endpoint.id,
      organizationId: target.endpoint.organizationId, teamId: target.endpoint.teamId,
      agentId: context.agent.id, sending: true, expectedBinding: binding }, deps) : null
  // A settled service result's fresh wake carries its own human release on every channel.
  const serviceReply = context.run?.id ? await prepareCommsServiceReplyAuthority(prisma, {
    organizationId: context.channel.organizationId, agentId: context.agent.id, runId: context.run.id,
    purpose: input.purpose, conversationId: context.commsConversationId ?? undefined, receipt: token,
  }, deps) : null
  const authorized = (serviceReply !== null && await serviceReply(prisma)) || (target.endpoint.provider === 'email'
    ? questionReply !== null && await questionReply(prisma)
    : target.access.mode === 'auto' && standing !== null && await standing(prisma))
  if (!authorized) return ask('role_needs_approval')
  if (token.e || input.purpose !== CLIENTS_REPLY_PURPOSE || context.commsConversationId !== token.c) {
    return ask('not_this_conversations_wake')
  }
  if (externalSources.length > 0) return ask('external_disclosure')
  // An email reply is always released by a person (a Send or a Share answer), so screening never holds it.
  const screening = target.endpoint.provider === 'email' ? null
    : await awaitCoveredScreening(prisma, token.c, input.screeningWait ?? DEFAULT_WAIT)
  if (screening) return ask(screening)
  const unlistedHosts = await unlistedLinkHosts(prisma, { organizationId: target.endpoint.organizationId,
    teamId: target.endpoint.teamId, text: input.args.text })
  if (unlistedHosts.length > 0) return ask('unlisted_link', { unlistedHosts })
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
  context: ClientsSendGateContext,
  input: { args: Record<string, unknown>; purpose: string | null | undefined; now?: Date
    screeningWait?: ScreeningWait },
  deps: CommsSourceAuthorityDeps = {},
): Promise<ClientsSendGateDecision> => (await assess(prisma, context, input, deps)).decision

/**
 * Who is asked, the first of these who is live: the conversation's assignee;
 * the run's requester when they hold a responder or manager grant on the
 * channel; the channel's monitor; else one of its managers, as an attention
 * alert falls back to them. Null only when nobody on the channel is live.
 *
 * `managersOnly` is a batch's rule (docs/standards/outreach.md → "Agent
 * tools"): only somebody who manages the channel approves one, the requester
 * when they do, else the first live manager; never a responder or the monitor.
 */
export const clientsReplyApprover = async (
  prisma: PrismaClient,
  input: { target: Pick<ClientsSendTarget, 'assignedUserId' | 'endpoint'>; requesterUserId: string | null
    managersOnly?: boolean },
): Promise<string | null> => {
  const { endpoint } = input.target
  const organizationId = endpoint.organizationId
  const requesterGrant = input.requesterUserId
    ? await prisma.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: endpoint.id, userId: input.requesterUserId } },
      select: { role: true },
    })
    : null
  const requesterAsks = requesterGrant !== null && (!input.managersOnly || requesterGrant.role === 'manager')
  for (const userId of [
    input.target.assignedUserId,
    requesterAsks ? input.requesterUserId : null,
    input.managersOnly ? null : endpoint.monitorUserId,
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
  run: { purpose: string | null | undefined; requesterUserId: string | null },
  deps: CommsSourceAuthorityDeps = {},
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== CLIENTS_REPLY_TOOL_ID) return null
    const { decision, target } = await assess(prisma, context, { args: input.args, purpose: run.purpose }, deps)
    if (!decision.required || !target) return { escalate: false }
    return {
      escalate: true,
      reason: clientsGateReason(decision),
      // The conversation and the scopes that forced the ask — never the
      // customer's name or the draft, which is read at read time by a viewer
      // who may read the conversation.
      contextExtra: {
        commsConversationId: target.conversationId,
        commsEndpointId: target.endpoint.id,
        clientsChannel: `${target.endpoint.label} on ${PROVIDER_NAMES[target.endpoint.provider] ?? target.endpoint.provider}`,
        externalDisclosureSources: decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`),
      },
      requiredApproverUserId: await clientsReplyApprover(prisma, { target, requesterUserId: run.requesterUserId }),
    }
  }
