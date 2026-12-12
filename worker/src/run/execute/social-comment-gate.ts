import type { PrismaClient } from '@prisma/client'
import { SOCIAL_COMMENT_HIDE_TOOL_ID, SOCIAL_COMMENT_REPLY_TOOL_ID } from '@nessie/runtime'
import {
  SOCIAL_COMMENT_REPLY_CAPS,
  SOCIAL_PAGE_COMMENT_EVENT,
  SocialCommentModeSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  findLiveInternalEventTriggers,
  listSocialCommentChannels,
  managesCommsMetaEndpoint,
  type SocialCommentChannel,
} from '@nessie/team-admin'

import { socialCommentReachOf } from '../social-comment-reach.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { liveApproverOrNull } from './approver.js'
import { unlistedLinkHosts } from './customer-link-hosts.js'
import { commsRoomImpliedScopes } from './comms-room-scopes.js'
import { subtractImpliedScopes, type BasisScope } from './disclosure-basis.js'
import type { RunContext } from './types.js'

/**
 * Whether a proposed public reply or hide needs a person first
 * (docs/plans/2026-09-28-comms/event-triggers.md §8 "Suggest mode"). There is
 * no comment interface in the admin: in `suggest` — the default — the approval
 * card in the post's thread is the interface. Stated here rather than in
 * `PolicyRule` rows, because the policy evaluator defaults to allow and seeds
 * no rule for it.
 *
 * Approval is not required only when all four hold, checked in this order:
 *
 *  1. the agent's live comment trigger on the channel is `automatic`, and the
 *     person who installed it still manages the channel;
 *  2. the run is that trigger's wake of the very post the comment is on;
 *  3. the run consumed nothing beyond what the activity room implies;
 *  4. for a reply, every host it names is the team's own: the link rule of
 *     the Clients send gate (`customer-link-hosts.ts`,
 *     docs/standards/clients-records.md → "Links");
 *  5. for a reply, the post is under both reply limits (enforced again in the
 *     send's claim; counted here so the card can say why it was asked).
 */

export type SocialCommentGateReason =
  | 'role_needs_approval' | 'not_this_posts_wake' | 'external_disclosure' | 'unlisted_link' | 'limit_reached'

export type SocialCommentGateDecision = {
  required: boolean
  reason: SocialCommentGateReason | null
  externalSources: BasisScope[]
  limit?: { window: 'hour' | 'day'; max: number }
  unlistedHosts?: string[]
}

const HOUR_MS = 60 * 60 * 1000
const PROVIDER_NAMES = { facebook: 'Facebook', instagram: 'Instagram' } as const

type Target = {
  channel: SocialCommentChannel
  comment: { id: string; externalCommentId: string; externalPostId: string; permalink: string | null }
}

/** Why the person is being asked, in their words. Never the commenter's name or the draft. */
export const socialGateReason = (decision: SocialCommentGateDecision): string => {
  switch (decision.reason) {
    case 'role_needs_approval':
      return 'A person approves this agent’s public replies on this channel.'
    case 'not_this_posts_wake':
      return 'No comment on this post woke the agent for it, so a person approves it.'
    case 'external_disclosure':
      return 'This reply was built from material the post’s readers cannot reach: '
        + decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`).join(', ')
    case 'unlisted_link':
      return `This reply links to a site that is not the team’s own: ${(decision.unlistedHosts ?? []).join(', ')}`
    case 'limit_reached':
      return decision.limit?.window === 'day'
        ? `Agents have already replied ${decision.limit.max} times under this post in the last day.`
        : `Agents have already replied ${decision.limit?.max ?? SOCIAL_COMMENT_REPLY_CAPS.perPostPerHour} `
          + 'times under this post in the last hour.'
    default:
      return 'This needs your approval before it is public.'
  }
}

type Run = { actorContext: AuthorizedActionContext; requesterUserId: string | null }

/** The comment the call names, on a channel the run reaches; null when the tool will refuse it anyway. */
const loadTarget = async (
  prisma: PrismaClient,
  context: RunContext,
  run: Run,
  commentId: unknown,
): Promise<Target | null> => {
  if (typeof commentId !== 'string' || commentId.length === 0 || commentId.length > 200) return null
  const { reach } = await socialCommentReachOf(prisma, { actorContext: run.actorContext, agentId: context.agent.id })
  if (!reach) return null
  const channels = await listSocialCommentChannels(prisma, {
    organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId({ channel: context.channel, actorContext: run.actorContext }), reach,
  })
  const comment = await prisma.commsMetaComment.findFirst({
    where: {
      organizationId: context.channel.organizationId,
      endpointId: { in: channels.map((channel) => channel.endpointId) },
      externalCommentId: commentId,
    },
    select: { id: true, endpointId: true, externalCommentId: true, externalPostId: true, permalink: true },
  })
  const channel = comment ? channels.find((candidate) => candidate.endpointId === comment.endpointId) : undefined
  return comment?.externalCommentId && channel
    ? { channel, comment: { ...comment, externalCommentId: comment.externalCommentId } }
    : null
}

/** The agent's live comment trigger on the channel stands at `automatic`, and its installer still manages it. */
const automaticWithStanding = async (prisma: PrismaClient, context: RunContext, target: Target): Promise<boolean> => {
  const [trigger] = await findLiveInternalEventTriggers(prisma, {
    event: SOCIAL_PAGE_COMMENT_EVENT.name,
    scopeKind: 'comms_endpoint',
    scopeRef: target.channel.endpointId,
    agentId: context.agent.id,
  })
  const config = trigger?.config && typeof trigger.config === 'object' ? trigger.config as Record<string, unknown> : {}
  const mode = SocialCommentModeSchema.safeParse(config['mode'])
  const installer = config['installedByUserId']
  return mode.success && mode.data === 'automatic' && typeof installer === 'string'
    && managesCommsMetaEndpoint(prisma, {
      organizationId: target.channel.organizationId, endpointId: target.channel.endpointId, userId: installer,
    })
}

const agentRepliesSince = (prisma: PrismaClient, target: Target, since: Date) =>
  prisma.commsMetaComment.count({
    where: {
      endpointId: target.channel.endpointId,
      externalPostId: target.comment.externalPostId,
      sendKey: { not: null },
      authorAgentId: { not: null },
      createdAt: { gt: since },
    },
  })

const assess = async (
  prisma: PrismaClient,
  context: RunContext,
  run: Run,
  input: { toolName: string; args: Record<string, unknown>; now?: Date },
): Promise<{ decision: SocialCommentGateDecision; target: Target | null }> => {
  const target = await loadTarget(prisma, context, run, input.args.commentId)
  if (!target) return { decision: { externalSources: [], reason: null, required: false }, target }
  const externalSources = subtractImpliedScopes(
    context.consumedSources.list(),
    await commsRoomImpliedScopes(prisma, target.channel),
  )
  const ask = (reason: SocialCommentGateReason, extra: Partial<SocialCommentGateDecision> = {}) =>
    ({ decision: { externalSources, reason, required: true, ...extra }, target })
  if (!await automaticWithStanding(prisma, context, target)) return ask('role_needs_approval')
  const { wake } = await socialCommentReachOf(prisma, { actorContext: run.actorContext, agentId: context.agent.id })
  if (!wake?.live || wake.endpointId !== target.channel.endpointId || wake.postId !== target.comment.externalPostId) {
    return ask('not_this_posts_wake')
  }
  if (externalSources.length > 0) return ask('external_disclosure')
  if (input.toolName === SOCIAL_COMMENT_REPLY_TOOL_ID) {
    const unlistedHosts = await unlistedLinkHosts(prisma, { organizationId: target.channel.organizationId,
      teamId: target.channel.teamId, text: input.args.text })
    if (unlistedHosts.length > 0) return ask('unlisted_link', { unlistedHosts })
    const now = (input.now ?? new Date()).getTime()
    const [lastHour, lastDay] = await Promise.all([
      agentRepliesSince(prisma, target, new Date(now - HOUR_MS)),
      agentRepliesSince(prisma, target, new Date(now - 24 * HOUR_MS)),
    ])
    const { perPostPerHour, perPostPerDay } = SOCIAL_COMMENT_REPLY_CAPS
    if (lastHour >= perPostPerHour) return ask('limit_reached', { limit: { window: 'hour', max: perPostPerHour } })
    if (lastDay >= perPostPerDay) return ask('limit_reached', { limit: { window: 'day', max: perPostPerDay } })
  }
  return { decision: { externalSources, reason: null, required: false }, target }
}

export const evaluateSocialCommentGate = async (
  prisma: PrismaClient,
  context: RunContext,
  run: Run,
  input: { toolName: string; args: Record<string, unknown>; now?: Date },
): Promise<SocialCommentGateDecision> => (await assess(prisma, context, run, input)).decision

/**
 * Who is asked, the first of these who is live: the run's requester when they
 * manage the channel; the channel's monitor; else one of its managers. Null
 * only when nobody on the channel is live.
 */
export const socialCommentApprover = async (
  prisma: PrismaClient,
  input: { channel: SocialCommentChannel; requesterUserId: string | null },
): Promise<string | null> => {
  const { channel } = input
  const organizationId = channel.organizationId
  const requester = input.requesterUserId && await managesCommsMetaEndpoint(prisma, {
    organizationId, endpointId: channel.endpointId, userId: input.requesterUserId,
  }) ? input.requesterUserId : null
  for (const userId of [requester, channel.monitorUserId]) {
    const live = await liveApproverOrNull(prisma, { organizationId, userId })
    if (live) return live
  }
  const managers = await prisma.commsEndpointGrant.findMany({
    where: { endpointId: channel.endpointId, role: 'manager' },
    orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
    select: { userId: true },
  })
  for (const manager of managers) {
    const live = await liveApproverOrNull(prisma, { organizationId, userId: manager.userId })
    if (live) return live
  }
  return null
}

const headlineOf = (toolName: string, args: Record<string, unknown>, channel: string): string =>
  toolName === SOCIAL_COMMENT_REPLY_TOOL_ID
    ? `Reply publicly to a comment on ${channel}`
    : args.hidden === false ? `Show a hidden comment again on ${channel}` : `Hide a comment on ${channel}`

/**
 * The `structuralGate` hook for `social_comment_reply` and
 * `social_comment_hide`. It owns both: approval not required still answers
 * `{ escalate: false }`, never null, so neither falls through to the
 * send-as-you standing-consent path — nobody's account is borrowed here.
 * Every other tool returns null.
 */
export const buildSocialCommentApprovalHook = (prisma: PrismaClient, context: RunContext, run: Run) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== SOCIAL_COMMENT_REPLY_TOOL_ID && input.toolName !== SOCIAL_COMMENT_HIDE_TOOL_ID) return null
    const { decision, target } = await assess(prisma, context, run, input)
    if (!decision.required || !target) return { escalate: false }
    const channel = `${target.channel.label} on ${PROVIDER_NAMES[target.channel.provider]}`
    return {
      escalate: true,
      reason: socialGateReason(decision),
      // The card's words: the post and the comment by id and address. The
      // draft is read through the pinned preview of the frozen invocation.
      contextExtra: {
        headline: headlineOf(input.toolName, input.args, channel),
        audience: 'Everyone who can see the post will see it',
        commsEndpointId: target.channel.endpointId,
        socialPostId: target.comment.externalPostId,
        socialCommentId: target.comment.externalCommentId,
        socialPostPermalink: target.comment.permalink,
        externalDisclosureSources: decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`),
      },
      requiredApproverUserId: await socialCommentApprover(prisma, {
        channel: target.channel, requesterUserId: run.requesterUserId,
      }),
    }
  }
