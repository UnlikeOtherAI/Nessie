import { createHash } from 'node:crypto'

import { createMetaGraphClient, readMetaAppConfig, type MetaGraphClient } from '@nessie/comms-meta'
import { SOCIAL_COMMENT_REPLY_CAPS, SOCIAL_COMMENT_REPLY_MAX_CHARS } from '@nessie/schemas'
import {
  CommsMetaCommentError,
  listSocialCommentChannels,
  RECONNECT_FOR_COMMENTS,
  sendCommsMetaCommentReply,
  setCommsMetaCommentHidden,
  type CommsMetaCommentErrorCode,
  type SocialCommentChannel,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { socialCommentReachOf } from '../social-comment-reach.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import {
  channelsAllowingComments,
  reachableComment,
  renderSocialComments,
  socialReachFacts,
  stampSocialRead,
} from './social-comment-reads.js'

/*
 * The three public-comment tools (docs/plans/2026-09-28-comms/event-triggers.md
 * §8). What they refuse, they refuse in sentences the model can act on; what
 * decides every refusal is structural — the run's reach, a comment's row, the
 * connection's permissions, a count — and never what a comment says.
 */

const ListSchema = z.object({
  endpointId: z.string().max(100).optional(),
  postId: z.string().max(200).optional(),
  since: z.string().datetime({ offset: true }).optional(),
  unanswered: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional(),
}).strict()

const ReplySchema = z.object({
  commentId: z.string().min(1).max(200),
  text: z.string().trim().min(1).max(SOCIAL_COMMENT_REPLY_MAX_CHARS.facebook),
}).strict()

const HideSchema = z.object({
  commentId: z.string().min(1).max(200),
  hidden: z.boolean(),
}).strict()

type SocialToolResult = { outputPreview: string }

const SENTENCES: Readonly<Record<CommsMetaCommentErrorCode, string>> = {
  COMMENT_NOT_FOUND: 'No comment with that id is on a channel whose comments you answer.',
  COMMENT_REMOVED: 'That comment was removed, so it cannot be answered or hidden.',
  RECONNECT_FOR_COMMENTS,
  CHANNEL_NOT_SENDING: 'This channel is not sending replies now, so nothing can be posted on it.',
  REPLY_TOO_LONG: 'The reply is longer than this channel allows (Facebook 8 000 characters, Instagram 2 200). '
    + 'Shorten it.',
  REPLY_LIMIT_REACHED: `Agents have already replied under this post as often as they may for now (${
    SOCIAL_COMMENT_REPLY_CAPS.perPostPerHour} an hour, ${SOCIAL_COMMENT_REPLY_CAPS.perPostPerDay} a day). `
    + 'Leave the rest to a person.',
  REPLY_UNAVAILABLE: 'The reply could not be posted. Leave it to a person.',
  CHANNEL_NEEDS_RECONNECTING: 'Facebook no longer accepts this channel\'s access. A manager must reconnect it.',
  PROVIDER_REJECTED: 'Meta refused it. Leave it to a person.',
  DELIVERY_UNKNOWN: 'Meta did not confirm it, so it may or may not have happened. Do not send it again.',
  SEND_KEY_REUSED: 'That reply was already sent. List the comments before writing another.',
}

/**
 * The deployment's Graph client. Read from the environment at the call, as
 * the Clients tools read it; a test hands its own in.
 */
const metaClientFor = (context: BuiltinToolRuntimeContext): MetaGraphClient | null => {
  if (context.commsMetaClient !== undefined) return context.commsMetaClient
  const state = readMetaAppConfig(process.env)
  return state.status === 'configured' ? createMetaGraphClient({ config: state.config }) : null
}

/**
 * The send key of one `social_comment_reply` call: a UUID from the SHA-256 of
 * the run and its tool call, so a replayed run that re-issues the same call
 * finds its own row and never posts a second reply.
 */
export const socialCommentSendKey = (runId: string, toolCallId: string): string => {
  const bytes = createHash('sha256')
    .update('nessie:social_comment_reply:v1\0')
    .update(`${runId}:${toolCallId}`)
    .digest()
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const refusal = (error: unknown): never => {
  if (error instanceof CommsMetaCommentError) throw new Error(SENTENCES[error.code])
  throw error
}

/** The run still reaches this channel, re-asked just before the Page token is opened. */
const stillReaches = async (context: BuiltinToolRuntimeContext, channel: SocialCommentChannel): Promise<boolean> => {
  const { reach } = await socialCommentReachOf(context.prisma, {
    actorContext: context.actorContext, agentId: context.agentId,
  })
  if (!reach) return false
  const channels = await listSocialCommentChannels(context.prisma, {
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context), reach,
  })
  return channels.some((candidate) => candidate.endpointId === channel.endpointId)
}

export const runSocialCommentsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<SocialToolResult> => {
  const args = ListSchema.parse(input)
  const facts = await socialReachFacts(context)
  const named = args.endpointId
    ? facts.channels.filter((channel) => channel.endpointId === args.endpointId)
    : facts.channels
  if (named.length === 0) throw new Error('That is not a channel whose comments you answer.')
  const selected = channelsAllowingComments(named)
  // A comment's wake reads its own post unless it asks for another.
  const postId = args.postId ?? (args.endpointId ? undefined : facts.wake?.postId)
  stampSocialRead(context, facts, selected)
  return {
    outputPreview: await renderSocialComments(context, selected, {
      ...(postId ? { postId } : {}),
      ...(args.since ? { since: new Date(args.since) } : {}),
      ...(args.unanswered ? { unanswered: true } : {}),
      limit: args.limit ?? 20,
    }),
  }
}

export const runSocialCommentReplyTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<SocialToolResult> => {
  const args = ReplySchema.parse(input)
  const facts = await socialReachFacts(context)
  const { comment, channel } = await reachableComment(context, facts, args.commentId)
  stampSocialRead(context, facts, [channel])
  if (!context.toolCallId) throw new Error(SENTENCES.REPLY_UNAVAILABLE)
  const client = metaClientFor(context)
  if (!client) throw new Error('Facebook and Instagram are not configured on this deployment, so nothing can be posted.')
  const sent = await sendCommsMetaCommentReply(context.prisma, {
    organizationId: context.channel.organizationId,
    endpointId: channel.endpointId,
    commentRowId: comment.id,
    text: args.text,
    idempotencyKey: socialCommentSendKey(context.run.id, context.toolCallId),
    // The person who approved the card, when a person did: the run resumes as their answer.
    author: { kind: 'agent', agentId: context.agentId, approvedByUserId: context.run.resumedByUserId ?? null },
    limits: { perHour: SOCIAL_COMMENT_REPLY_CAPS.perPostPerHour, perDay: SOCIAL_COMMENT_REPLY_CAPS.perPostPerDay },
    authorize: () => stillReaches(context, channel),
  }, {
    encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
    client,
  }).catch(refusal)
  return {
    outputPreview: sent.deliveryState === 'sent'
      ? `Posted publicly under the comment${sent.commentId ? ` (reply ${sent.commentId})` : ''}.`
      : SENTENCES.DELIVERY_UNKNOWN,
  }
}

export const runSocialCommentHideTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<SocialToolResult> => {
  const args = HideSchema.parse(input)
  const facts = await socialReachFacts(context)
  const { comment, channel } = await reachableComment(context, facts, args.commentId)
  stampSocialRead(context, facts, [channel])
  const client = metaClientFor(context)
  if (!client) throw new Error('Facebook and Instagram are not configured on this deployment, so nothing can change.')
  await setCommsMetaCommentHidden(context.prisma, {
    organizationId: context.channel.organizationId,
    endpointId: channel.endpointId,
    commentRowId: comment.id,
    hidden: args.hidden,
  }, {
    encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
    client,
  }).catch(refusal)
  return { outputPreview: args.hidden ? 'The comment is hidden from the post.' : 'The comment is visible again.' }
}
