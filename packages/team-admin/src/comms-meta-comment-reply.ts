import { commsMetaSendKey } from './comms-idempotency.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { MetaGraphError, type MetaErrorCode, type MetaGraphClient, type MetaProvider } from '@nessie/comms-meta'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { SOCIAL_COMMENT_REPLY_MAX_CHARS } from '@nessie/schemas'

import { lockCommsMetaPost } from './comms-meta-comment-intake.js'
import { connectionAllowsComments } from './comms-meta-comment-reach.js'
import { openCommsMetaPageToken } from './comms-meta-connections.js'
import { claimCommsEndpointHealth } from './comms-meta-health.js'

/*
 * A public reply under a comment, and hiding one
 * (docs/plans/2026-09-28-comms/event-triggers.md §8). A reply follows the
 * messages' order: claim (the row `pending` under its send key, the post's
 * reply limits counted in the same transaction), open the Page token, mark it
 * `dispatching` under the endpoint and post locks before Meta is called, send,
 * settle. An uncertain outcome settles `delivery_unknown` and is never sent
 * again; the webhook's echo of the account's own comment settles it, by the id
 * Meta returned or, when that answer was lost, by being the one reply in
 * flight under that parent with exactly this text.
 */

export type CommsMetaCommentErrorCode =
  | 'COMMENT_NOT_FOUND' | 'COMMENT_REMOVED' | 'RECONNECT_FOR_COMMENTS' | 'CHANNEL_NOT_SENDING'
  | 'REPLY_TOO_LONG' | 'REPLY_LIMIT_REACHED' | 'REPLY_UNAVAILABLE' | 'CHANNEL_NEEDS_RECONNECTING'
  | 'PROVIDER_REJECTED' | 'DELIVERY_UNKNOWN' | 'SEND_KEY_REUSED'

export class CommsMetaCommentError extends Error {
  constructor(readonly code: CommsMetaCommentErrorCode) {
    super(code)
    this.name = 'CommsMetaCommentError'
  }
}

/** Who a public reply is sent as: an agent — with the person who approved it, if one did — or a person. */
export type CommsMetaCommentAuthor =
  | { kind: 'agent'; agentId: string; approvedByUserId: string | null }
  | { kind: 'person'; userId: string }

export type CommsMetaCommentDeps = {
  encryptionSecret: EncryptionKeyRingInput
  client: MetaGraphClient
  now?: () => Date
}

type Client = PrismaClient | Prisma.TransactionClient

const HOUR_MS = 60 * 60 * 1000

const TARGET_SELECT = {
  id: true, organizationId: true, endpointId: true, externalPostId: true, externalCommentId: true,
  parentCommentId: true, removedAt: true,
  endpoint: { select: {
    id: true, provider: true, status: true, externalAccountId: true, label: true,
    metaPageConnection: { select: { id: true, status: true, grantedScopes: true } },
  } },
} as const

/** The comment on this channel, with its channel as a send needs it; refusals in the tools' vocabulary. */
const loadTarget = async (
  client: Client,
  input: { organizationId: string; endpointId: string; commentRowId: string },
) => {
  const row = await client.commsMetaComment.findFirst({
    where: { id: input.commentRowId, endpointId: input.endpointId, organizationId: input.organizationId },
    select: TARGET_SELECT,
  })
  const endpoint = row?.endpoint
  const connection = endpoint?.metaPageConnection
  if (!row || !endpoint || !connection || !row.externalCommentId
    || (endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram')) {
    throw new CommsMetaCommentError('COMMENT_NOT_FOUND')
  }
  if (!connectionAllowsComments(connection, endpoint.provider)) throw new CommsMetaCommentError('RECONNECT_FOR_COMMENTS')
  if (endpoint.status !== 'active' || connection.status !== 'active') throw new CommsMetaCommentError('CHANNEL_NOT_SENDING')
  if (row.removedAt) throw new CommsMetaCommentError('COMMENT_REMOVED')
  return {
    row: { ...row, externalCommentId: row.externalCommentId },
    endpoint: { ...endpoint, provider: endpoint.provider as MetaProvider },
    connection,
  }
}

type Target = Awaited<ReturnType<typeof loadTarget>>

/** A definite refusal Meta sent back, as the error the caller sees. */
const refusalFor = (code: MetaErrorCode | string | null): CommsMetaCommentErrorCode =>
  code === 'NEEDS_REAUTHORIZATION' ? 'CHANNEL_NEEDS_RECONNECTING'
    : code === null ? 'REPLY_UNAVAILABLE' : 'PROVIDER_REJECTED'

const settleRow = (
  client: Client,
  sendKey: string,
  data: { deliveryState: 'failed' | 'delivery_unknown'; deliveryErrorCode?: string | null },
  from: ReadonlyArray<'pending' | 'dispatching'>,
) => client.commsMetaComment.updateMany({
  where: { sendKey, deliveryState: { in: [...from] } },
  data: { deliveryState: data.deliveryState, deliveryErrorCode: data.deliveryErrorCode ?? null },
})

type Previous = {
  endpointId: string; text: string; deliveryState: string | null
  externalCommentId: string | null; deliveryErrorCode: string | null
}

/**
 * The send key was used before — a run resumed, a call replayed: report what
 * happened to it, and never send it again, whatever became of the comment.
 */
const replayed = (
  input: { endpointId: string; text: string },
  previous: Previous,
): { deliveryState: 'sent' | 'delivery_unknown'; commentId: string | null } => {
  if (previous.endpointId !== input.endpointId || previous.text !== input.text) {
    throw new CommsMetaCommentError('SEND_KEY_REUSED')
  }
  if (previous.deliveryState === 'sent') return { deliveryState: 'sent', commentId: previous.externalCommentId }
  if (previous.deliveryState === 'failed') throw new CommsMetaCommentError(refusalFor(previous.deliveryErrorCode))
  // Pending, dispatching or uncertain: whether Meta has it is unknown.
  return { deliveryState: 'delivery_unknown', commentId: null }
}

/**
 * The claim: the post's agent replies counted against its limits, and the
 * `pending` row under its send key, in one transaction under the endpoint and
 * post locks — so two runs cannot both take a post's last reply.
 */
const claim = (
  prisma: PrismaClient,
  target: Target,
  input: { text: string; idempotencyKey: string; author: CommsMetaCommentAuthor
    limits: { perHour: number; perDay: number }; now: Date },
): Promise<'claimed' | 'limit'> => prisma.$transaction(async (tx) => {
  await lockCommsMetaPost(tx, { endpointId: target.endpoint.id, postId: target.row.externalPostId })
  if (input.author.kind === 'agent') {
    const agentReplies = (since: number) => tx.commsMetaComment.count({
      where: {
        endpointId: target.endpoint.id,
        externalPostId: target.row.externalPostId,
        sendKey: { not: null },
        authorAgentId: { not: null },
        createdAt: { gt: new Date(input.now.getTime() - since) },
      },
    })
    const [lastHour, lastDay] = await Promise.all([agentReplies(HOUR_MS), agentReplies(24 * HOUR_MS)])
    if (lastHour >= input.limits.perHour || lastDay >= input.limits.perDay) return 'limit'
  }
  await tx.commsMetaComment.create({ data: {
    organizationId: target.row.organizationId,
    endpointId: target.endpoint.id,
    connectionId: target.connection.id,
    provider: target.endpoint.provider,
    externalPostId: target.row.externalPostId,
    externalCommentId: null,
    // Meta threads comments two deep: a reply to a reply goes under the comment it answers.
    parentCommentId: target.row.parentCommentId ?? target.row.externalCommentId,
    authorExternalId: target.endpoint.externalAccountId,
    authorName: target.endpoint.label,
    text: input.text,
    byPage: true,
    createdAt: input.now,
    receivedAt: input.now,
    sendKey: input.idempotencyKey,
    deliveryState: 'pending',
    ...(input.author.kind === 'agent'
      ? { authorAgentId: input.author.agentId, sentByUserId: input.author.approvedByUserId }
      : { sentByUserId: input.author.userId }),
  } })
  return 'claimed'
})

/** Re-read what the send depends on under the locks, and mark it `dispatching` before Meta is called. */
const admitDispatch = (
  prisma: PrismaClient,
  target: Target,
  input: { idempotencyKey: string; commentRowId: string; now: Date },
): Promise<CommsMetaCommentErrorCode | null> => prisma.$transaction(async (tx) => {
  await lockCommsMetaPost(tx, { endpointId: target.endpoint.id, postId: target.row.externalPostId })
  const refused = async (code: CommsMetaCommentErrorCode) => {
    await settleRow(tx, input.idempotencyKey, { deliveryState: 'failed' }, ['pending'])
    return code
  }
  try {
    await loadTarget(tx, { ...target.row, commentRowId: input.commentRowId })
  } catch (error) {
    if (error instanceof CommsMetaCommentError) return refused(error.code)
    throw error
  }
  const marked = await tx.commsMetaComment.updateMany({
    where: { sendKey: input.idempotencyKey, deliveryState: 'pending' },
    data: { deliveryState: 'dispatching', dispatchedAt: input.now },
  })
  return marked.count === 1 ? null : refused('REPLY_UNAVAILABLE')
})

/**
 * Meta confirmed the reply. An echo that raced ahead of this answer may have
 * stored the same comment as written outside Nessie; that duplicate goes,
 * under the locks intake takes, before this row takes Meta's id.
 */
const settleSent = (
  prisma: PrismaClient,
  target: Target,
  input: { idempotencyKey: string; commentRowId: string; commentId: string; now: Date },
) => prisma.$transaction(async (tx) => {
  await lockCommsMetaPost(tx, { endpointId: target.endpoint.id, postId: target.row.externalPostId })
  await tx.commsMetaComment.deleteMany({
    where: { endpointId: target.endpoint.id, externalCommentId: input.commentId, sendKey: null, byPage: true },
  })
  await tx.commsMetaComment.updateMany({
    where: { sendKey: input.idempotencyKey, deliveryState: { not: 'sent' } },
    data: { externalCommentId: input.commentId, deliveryState: 'sent', deliveryErrorCode: null },
  })
  await tx.commsMetaComment.updateMany({
    where: { id: input.commentRowId, answeredAt: null }, data: { answeredAt: input.now },
  })
})

/**
 * Reply publicly under one stored comment. Throws `CommsMetaCommentError`;
 * every refusal after the claim settles the row `failed`, except an
 * uncertain outcome, which settles `delivery_unknown` and is never sent again.
 */
export const sendCommsMetaCommentReply = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    endpointId: string
    commentRowId: string
    text: string
    idempotencyKey: string
    author: CommsMetaCommentAuthor
    limits: { perHour: number; perDay: number }
    /** Re-asked immediately before the Page token is opened. */
    authorize?: () => Promise<boolean>
  },
  deps: CommsMetaCommentDeps,
): Promise<{ deliveryState: 'sent' | 'delivery_unknown'; commentId: string | null }> => {
  const now = () => deps.now?.() ?? new Date()
  const previous = await prisma.commsMetaComment.findUnique({
    where: commsMetaSendKey(input.idempotencyKey),
    select: { endpointId: true, text: true, deliveryState: true, externalCommentId: true, deliveryErrorCode: true },
  })
  if (previous) return replayed(input, previous)
  const target = await loadTarget(prisma, input)
  if ([...input.text].length > SOCIAL_COMMENT_REPLY_MAX_CHARS[target.endpoint.provider]) {
    throw new CommsMetaCommentError('REPLY_TOO_LONG')
  }
  if (await claim(prisma, target, { ...input, now: now() }) === 'limit') {
    throw new CommsMetaCommentError('REPLY_LIMIT_REACHED')
  }
  const fail = async (code: CommsMetaCommentErrorCode): Promise<never> => {
    await settleRow(prisma, input.idempotencyKey, { deliveryState: 'failed' }, ['pending'])
    throw new CommsMetaCommentError(code)
  }
  let authorized: boolean
  try {
    authorized = input.authorize ? await input.authorize() : true
  } catch (error) {
    await settleRow(prisma, input.idempotencyKey, { deliveryState: 'failed' }, ['pending'])
    throw error
  }
  if (!authorized) return fail('REPLY_UNAVAILABLE')
  const pageToken = await openCommsMetaPageToken(prisma, { connectionId: target.connection.id }, deps)
  if (!pageToken) return fail('REPLY_UNAVAILABLE')
  const refused = await admitDispatch(prisma, target, { ...input, now: now() })
  if (refused) throw new CommsMetaCommentError(refused)
  let commentId: string
  try {
    ({ commentId } = await deps.client.replyToComment({
      provider: target.endpoint.provider,
      commentId: target.row.parentCommentId ?? target.row.externalCommentId,
      pageToken,
      text: input.text,
    }))
  } catch (error) {
    if (!(error instanceof MetaGraphError) || error.uncertain) {
      // Meta may have posted it. The echo settles it when it comes.
      await settleRow(prisma, input.idempotencyKey, { deliveryState: 'delivery_unknown' }, ['dispatching'])
      const row = await prisma.commsMetaComment.findUniqueOrThrow({
        where: commsMetaSendKey(input.idempotencyKey), select: { deliveryState: true, externalCommentId: true },
      })
      if (row.deliveryState === 'sent') return { deliveryState: 'sent', commentId: row.externalCommentId }
      throw new CommsMetaCommentError('DELIVERY_UNKNOWN')
    }
    await settleRow(prisma, input.idempotencyKey, { deliveryState: 'failed', deliveryErrorCode: error.code }, ['dispatching'])
    if (error.code === 'NEEDS_REAUTHORIZATION') {
      await claimCommsEndpointHealth(prisma, { endpointId: target.endpoint.id, next: 'provider_needs_reauthorization' })
    }
    throw new CommsMetaCommentError(refusalFor(error.code))
  }
  await settleSent(prisma, target, { ...input, commentId, now: now() })
  return { deliveryState: 'sent', commentId }
}

/**
 * Hide a stored comment from the post's public view, or show it again. The
 * webhook's own hide or unhide confirms it later; the row is set now.
 */
export const setCommsMetaCommentHidden = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; commentRowId: string; hidden: boolean },
  deps: CommsMetaCommentDeps,
): Promise<void> => {
  const target = await loadTarget(prisma, input)
  const pageToken = await openCommsMetaPageToken(prisma, { connectionId: target.connection.id }, deps)
  if (!pageToken) throw new CommsMetaCommentError('REPLY_UNAVAILABLE')
  try {
    await deps.client.setCommentHidden({
      provider: target.endpoint.provider, commentId: target.row.externalCommentId, pageToken, hidden: input.hidden,
    })
  } catch (error) {
    if (!(error instanceof MetaGraphError) || error.uncertain) throw new CommsMetaCommentError('DELIVERY_UNKNOWN')
    if (error.code === 'NEEDS_REAUTHORIZATION') {
      await claimCommsEndpointHealth(prisma, { endpointId: target.endpoint.id, next: 'provider_needs_reauthorization' })
    }
    throw new CommsMetaCommentError(refusalFor(error.code))
  }
  await prisma.commsMetaComment.update({
    where: { id: target.row.id },
    data: { hiddenAt: input.hidden ? deps.now?.() ?? new Date() : null },
  })
}
