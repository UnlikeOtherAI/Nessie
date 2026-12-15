import { humanMayDispatchReply } from './comms-human-reply.js'
import type { CommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'
import { prepareCommsReplyAgentAuthority } from './comms-reply-agent-authority.js'
import { CommsSourceAuthorityError, prepareCommsSourceAuthority, type CommsSourceAuthorityDeps } from './comms-source-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  MetaGraphError,
  type MetaAttachmentType,
  type MetaErrorCode,
  type MetaGraphClient,
  type MetaProvider,
} from '@nessie/comms-meta'
import { AT_REST_SECRET_PURPOSE, openSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import { commsAttachmentKindOfMime } from '@nessie/schemas'

import {
  claimCommsReply,
  commsReplySentFiles,
  CommsReplyAttachmentsError,
  type CommsReplyAuthor,
  type CommsReplyFile,
} from './comms-reply-admission.js'
import { claimCommsEndpointHealth } from './comms-meta-health.js'
import { openCommsMetaPageToken } from './comms-meta-connections.js'
import { recoverCommsReply } from './comms-reply-recovery.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { commsReplyLength, commsReplyLimit, commsReplyWindow } from './comms-reply-window.js'

/*
 * One Facebook or Instagram reply, for a person or an agent
 * (docs/plans/2026-09-28-comms/meta-channels.md §9). The order is the
 * contract: length and window, the claim, a fresh admission under the endpoint
 * and stream locks that marks the row `dispatching` before Meta is called,
 * the call, then settlement. An uncertain outcome keeps the stream claim and
 * is never sent again.
 */

export type CommsMetaReplyErrorCode =
  | 'REPLY_UNAVAILABLE' | 'REPLY_WINDOW_CLOSED' | 'MESSAGE_TOO_LONG' | 'CONVERSATION_CHANGED'
  | 'CHANNEL_NEEDS_RECONNECTING' | 'RECIPIENT_UNAVAILABLE' | 'PROVIDER_REJECTED' | 'DELIVERY_UNKNOWN'
  | 'REPLY_LIMIT_REACHED' | 'SEND_KEY_REUSED' | 'ATTACHMENTS_UNAVAILABLE' | 'ATTACHMENTS_UNSUPPORTED'

const REFUSALS: Readonly<Record<CommsMetaReplyErrorCode, { status: number; message: string }>> = {
  REPLY_UNAVAILABLE: { status: 409, message: 'This channel cannot send this reply now' },
  REPLY_WINDOW_CLOSED: { status: 409, message: "Meta's reply window for this conversation has closed" },
  MESSAGE_TOO_LONG: { status: 422, message: "The reply is longer than this channel's limit" },
  CONVERSATION_CHANGED: { status: 409, message: 'A new message or send changed this conversation' },
  CHANNEL_NEEDS_RECONNECTING: { status: 422, message: 'This channel must be reconnected' },
  RECIPIENT_UNAVAILABLE: { status: 422, message: 'This person cannot receive messages from the account now' },
  PROVIDER_REJECTED: { status: 422, message: 'Meta refused the reply' },
  DELIVERY_UNKNOWN: { status: 409, message: 'Delivery is uncertain; check the message before sending again' },
  REPLY_LIMIT_REACHED: { status: 409, message: 'The agent has reached its reply limit for this conversation' },
  SEND_KEY_REUSED: { status: 409, message: 'This send request changed' },
  ATTACHMENTS_UNAVAILABLE: { status: 409, message: 'A file is no longer available to send; attach it again' },
  ATTACHMENTS_UNSUPPORTED: { status: 422, message: 'This channel sends words only' },
}

export class CommsMetaReplyError extends Error {
  readonly status: number

  constructor(readonly code: CommsMetaReplyErrorCode) {
    super(REFUSALS[code].message)
    this.name = 'CommsMetaReplyError'
    this.status = REFUSALS[code].status
  }
}

/** A definite refusal Meta sent back, as the error the caller sees. */
const refusalFor = (code: MetaErrorCode | string | null): CommsMetaReplyErrorCode =>
  code === 'NEEDS_REAUTHORIZATION' ? 'CHANNEL_NEEDS_RECONNECTING'
    : code === 'RECIPIENT_UNAVAILABLE' ? 'RECIPIENT_UNAVAILABLE'
      : code === null ? 'REPLY_UNAVAILABLE' : 'PROVIDER_REJECTED'

export type CommsMetaReplyInput = {
  /** Server-owned application admission, never accepted from request JSON. */
  sourceAuthority?: CommsSourceAuthorityDeps
  expectedAuthority?: CommsEndpointAuthorityBinding | null
  organizationId: string
  conversationId: string
  streamId: string
  idempotencyKey: string
  body: string
  expectedRevision: number
  expectedSendFenceRevision: number
  inReplyToMessageId: string
  author: CommsReplyAuthor
  /** Re-asked immediately before the provider call. */
  authorize: () => Promise<boolean>
  /** An agent author's reply limits, counted inside the claim. */
  limits?: { perHour: number; perDay: number }
  /** A person's files, each sent as a message of its own after the words; Facebook only. */
  files?: readonly CommsReplyFile[]
}

export type CommsMetaReplyDeps = {
  encryptionSecret: EncryptionKeyRingInput
  client: MetaGraphClient
  humanAgentTag: boolean
  now?: () => Date
}

type Result = { messageId: string; deliveryState: 'sent' | 'delivery_unknown' }
type MessagingProvider = MetaProvider | 'whatsapp'
type Client = PrismaClient | Prisma.TransactionClient

const windowFor = async (
  client: Client,
  input: CommsMetaReplyInput,
  context: { provider: MessagingProvider; humanAgentTag: boolean; now: Date },
) => {
  const latest = await client.commsMessage.findFirst({
    where: { conversationId: input.conversationId, streamId: input.streamId, kind: 'inbound' },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { occurredAt: true },
  })
  return commsReplyWindow({
    provider: context.provider,
    lastInboundAt: latest?.occurredAt ?? null,
    author: input.author.kind,
    humanAgentTag: context.humanAgentTag,
    now: context.now,
  })
}

const settle = (
  prisma: PrismaClient,
  clientRequestId: string,
  outcome: Omit<Parameters<typeof settleCommsReply>[1], 'clientRequestId'>,
) => prisma.$transaction((tx) => settleCommsReply(tx, { clientRequestId, ...outcome }))

/** The author may still send here: a person owns the conversation, an agent is on the channel. */
const authorStillSends = async (
  tx: Prisma.TransactionClient,
  input: CommsMetaReplyInput,
  endpointId: string,
  conversation: { assignedUserId: string | null; automationPausedAt: Date | null },
  authority?: (tx: Prisma.TransactionClient) => Promise<boolean>,
): Promise<boolean> => {
  if (input.author.kind === 'person') {
    return humanMayDispatchReply(tx, endpointId, input.author.userId, conversation.assignedUserId)
  }
  // A person always wins: an assigned or paused conversation accepts no agent send.
  if (conversation.assignedUserId !== null || conversation.automationPausedAt !== null) return false
  return authority ? authority(tx) : false
}

type Admission = { refused: CommsMetaReplyErrorCode } | { refused: null; humanAgent: boolean;
  whatsAppCredential?: string }

/**
 * Re-read everything the send depends on under the endpoint and stream locks
 * and, in the same transaction, mark the row `dispatching` — before any
 * provider call, so a crash after this point is recovered as uncertain.
 */
const admitDispatch = (
  prisma: PrismaClient,
  input: CommsMetaReplyInput,
  context: { endpointId: string; provider: MessagingProvider; humanAgentTag: boolean; now: Date;
    source?: Awaited<ReturnType<typeof prepareCommsSourceAuthority>>; sourceRevision?: number;
    authority?: (tx: Prisma.TransactionClient) => Promise<boolean> },
): Promise<Admission> => prisma.$transaction(async (tx): Promise<Admission> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${context.endpointId}))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${input.conversationId}::uuid FOR UPDATE`
  const [endpoint, stream, conversation, message] = await Promise.all([
    tx.commsEndpoint.findUnique({
      where: { id: context.endpointId },
      select: { status: true, provider: true, audience: true, monitorAuthorizationOrigin: true,
        monitorAuthorityRevision: true,
        metaPageConnection: { select: { status: true } }, whatsAppConnection: { select: { tokenCiphertext: true,
          subscribedAt: true } } },
    }),
    tx.commsStream.findFirst({
      where: {
        id: input.streamId,
        endpointId: context.endpointId,
        sendClaimId: input.idempotencyKey,
        sendClaimFenceRevision: input.expectedSendFenceRevision,
      },
      select: { id: true },
    }),
    tx.commsConversation.findFirst({
      where: {
        id: input.conversationId,
        organizationId: input.organizationId,
        sendFenceRevision: input.expectedSendFenceRevision,
      },
      select: { assignedUserId: true, automationPausedAt: true },
    }),
    tx.commsMessage.findUnique({
      where: { clientRequestId: input.idempotencyKey },
      select: { deliveryState: true },
    }),
  ])
  const refuse = async (refused: CommsMetaReplyErrorCode): Promise<Admission> => {
    await settleCommsReply(tx, { clientRequestId: input.idempotencyKey, deliveryState: 'failed' })
    return { refused }
  }
  if (endpoint?.status !== 'active' || endpoint.provider !== context.provider) return refuse('REPLY_UNAVAILABLE')
  if (context.provider === 'whatsapp') {
    if (!endpoint.whatsAppConnection?.subscribedAt || !endpoint.whatsAppConnection.tokenCiphertext
      || !endpoint.audience || (endpoint.audience === 'personal' && input.author.kind === 'agent')
      || !context.source || endpoint.monitorAuthorityRevision !== context.sourceRevision) return refuse('REPLY_UNAVAILABLE')
    try { await context.source(tx, endpoint.monitorAuthorizationOrigin) } catch (error) {
      if (error instanceof CommsSourceAuthorityError) return refuse('REPLY_UNAVAILABLE')
      throw error
    }
  } else if (endpoint.metaPageConnection?.status !== 'active') return refuse('REPLY_UNAVAILABLE')
  if (!stream || !conversation || message?.deliveryState !== 'pending') return refuse('CONVERSATION_CHANGED')
  if (!await authorStillSends(tx, input, context.endpointId, conversation, context.authority)) return refuse('REPLY_UNAVAILABLE')
  const window = await windowFor(tx, input, context)
  if (window.state !== 'open') return refuse('REPLY_WINDOW_CLOSED')
  await tx.commsMessage.update({
    where: { clientRequestId: input.idempotencyKey },
    data: { deliveryState: 'dispatching', dispatchedAt: context.now },
  })
  return { refused: null, humanAgent: window.extended,
    whatsAppCredential: endpoint.whatsAppConnection?.tokenCiphertext ?? undefined }
})

/** The send key was used before: report what happened to it, and never send it again. */
const replayed = async (
  prisma: PrismaClient,
  input: CommsMetaReplyInput,
  previous: { id: string; conversationId: string; streamId: string | null; body: string; attachmentSummary: unknown },
): Promise<Result> => {
  if (previous.conversationId !== input.conversationId || previous.streamId !== input.streamId
    || previous.body !== input.body
    || !commsReplySentFiles(previous.attachmentSummary, (input.files ?? []).map((file) => file.id))) {
    throw new CommsMetaReplyError('SEND_KEY_REUSED')
  }
  const state = await recoverCommsReply(prisma, input.idempotencyKey)
  if (state === 'sent') return { messageId: previous.id, deliveryState: 'sent' }
  if (state === 'failed') {
    const row = await prisma.commsMessage.findUniqueOrThrow({
      where: { id: previous.id }, select: { deliveryErrorCode: true },
    })
    throw new CommsMetaReplyError(refusalFor(row.deliveryErrorCode))
  }
  return { messageId: previous.id, deliveryState: 'delivery_unknown' }
}

/**
 * Meta confirmed the send. An echo that raced ahead of this answer may have
 * stored the same message as sent from outside Nessie; that duplicate goes,
 * under the locks intake takes, before this row takes Meta's id.
 */
const settleSent = (
  prisma: PrismaClient,
  input: CommsMetaReplyInput,
  context: { endpointId: string; providerMessageIds: readonly string[] },
) => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${context.endpointId}))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
  await tx.commsMessage.deleteMany({
    where: {
      streamId: input.streamId, providerMessageId: { in: [...context.providerMessageIds] },
      kind: 'outbound', clientRequestId: null,
    },
  })
  await settleCommsReply(tx, {
    clientRequestId: input.idempotencyKey,
    deliveryState: 'sent',
    providerMessageId: context.providerMessageIds[0]!,
  })
})

/** What Meta sends a file as. */
const attachmentTypeOf = (mime: string): MetaAttachmentType => {
  const kind = commsAttachmentKindOfMime(mime)
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'file'
}

const settleFailedCall = async (
  prisma: PrismaClient,
  input: CommsMetaReplyInput,
  context: { endpointId: string; messageId: string },
  error: unknown,
): Promise<Result> => {
  if (!(error instanceof MetaGraphError) || error.uncertain) {
    // Meta may have sent it. Keep the claim; the echo settles it when it comes.
    await settle(prisma, input.idempotencyKey, { deliveryState: 'delivery_unknown' })
    const row = await prisma.commsMessage.findUniqueOrThrow({
      where: { id: context.messageId }, select: { deliveryState: true },
    })
    if (row.deliveryState === 'sent') return { messageId: context.messageId, deliveryState: 'sent' }
    throw new CommsMetaReplyError('DELIVERY_UNKNOWN')
  }
  await settle(prisma, input.idempotencyKey, { deliveryState: 'failed', deliveryErrorCode: error.code })
  if (error.code === 'NEEDS_REAUTHORIZATION') {
    await claimCommsEndpointHealth(prisma, {
      endpointId: context.endpointId, next: 'provider_needs_reauthorization',
    })
  }
  throw new CommsMetaReplyError(refusalFor(error.code))
}

/**
 * Send one text reply to a Facebook or Instagram customer. Throws
 * `CommsMetaReplyError`; every refusal after the claim settles the row
 * `failed` and releases the stream claim, except an uncertain outcome, which
 * settles `delivery_unknown` and keeps it.
 */
export const sendCommsMetaReply = async (
  prisma: PrismaClient,
  input: CommsMetaReplyInput,
  deps: CommsMetaReplyDeps,
): Promise<Result> => {
  const now = () => deps.now?.() ?? new Date()
  const previous = await prisma.commsMessage.findUnique({
    where: { clientRequestId: input.idempotencyKey },
    select: { id: true, conversationId: true, streamId: true, body: true, attachmentSummary: true },
  })
  if (previous) return replayed(prisma, input, previous)
  const files = input.files ?? []
  const stream = await prisma.commsStream.findFirst({
    where: {
      id: input.streamId,
      conversations: { some: { conversationId: input.conversationId } },
      endpoint: { organizationId: input.organizationId },
    },
    select: {
      customerAddress: true, externalStreamId: true,
      endpoint: { select: {
        id: true, provider: true, status: true, teamId: true, audience: true, monitorUserId: true,
        monitorAuthorizationOrigin: true, monitorAuthorityRevision: true,
        whatsAppConnection: { select: { phoneId: true, subscribedAt: true } },
        metaPageConnection: { select: { id: true, status: true, pageId: true } },
      } },
    },
  })
  const endpoint = stream?.endpoint
  const connection = endpoint?.metaPageConnection
  const provider: MessagingProvider | null = endpoint?.provider === 'facebook' || endpoint?.provider === 'instagram' || endpoint?.provider === 'whatsapp'
    ? endpoint.provider : null
  if (!stream || !endpoint || !provider || endpoint.status !== 'active' || (provider === 'whatsapp'
    ? !endpoint.whatsAppConnection?.subscribedAt || !deps.client.sendWhatsAppText || !endpoint.monitorUserId
      || !endpoint.audience || (endpoint.audience === 'personal' && input.author.kind === 'agent') : connection?.status !== 'active')) {
    throw new CommsMetaReplyError('REPLY_UNAVAILABLE')
  }
  if (commsReplyLength(provider, input.body) > commsReplyLimit(provider)!.max) {
    throw new CommsMetaReplyError('MESSAGE_TOO_LONG')
  }
  // Instagram takes a file only by a public link, which Nessie does not mint.
  if (files.length > 0 && provider !== 'facebook') throw new CommsMetaReplyError('ATTACHMENTS_UNSUPPORTED')
  if (!input.body && files.length === 0) throw new CommsMetaReplyError('REPLY_UNAVAILABLE')
  const authority = await prepareCommsReplyAgentAuthority(prisma, input)
  const source = provider === 'whatsapp' && endpoint.monitorUserId
    ? await prepareCommsSourceAuthority(prisma, { organizationId: input.organizationId, teamId: endpoint.teamId,
      userId: endpoint.monitorUserId }, endpoint.monitorAuthorizationOrigin, input.sourceAuthority ?? {}) : undefined
  const context = { endpointId: endpoint.id, provider: provider as MessagingProvider,
    humanAgentTag: deps.humanAgentTag, authority,
    source, sourceRevision: endpoint.monitorAuthorityRevision }
  if ((await windowFor(prisma, input, { ...context, now: now() })).state !== 'open') {
    throw new CommsMetaReplyError('REPLY_WINDOW_CLOSED')
  }
  let claim: Awaited<ReturnType<typeof claimCommsReply>>
  try {
    claim = await claimCommsReply(prisma, {
      ...input, endpointId: endpoint.id, now: now(),
      attachments: files.map((file) => ({ id: file.id, mime: file.mime })),
    })
  } catch (error) {
    if (error instanceof CommsReplyAttachmentsError) throw new CommsMetaReplyError('ATTACHMENTS_UNAVAILABLE')
    throw error
  }
  if (claim === 'changed') throw new CommsMetaReplyError('CONVERSATION_CHANGED')
  if (claim === 'limit') throw new CommsMetaReplyError('REPLY_LIMIT_REACHED')
  const claimed = await prisma.commsMessage.findUniqueOrThrow({
    where: { clientRequestId: input.idempotencyKey }, select: { id: true },
  })
  let authorized: boolean
  try {
    authorized = await input.authorize()
  } catch (error) {
    await settle(prisma, input.idempotencyKey, { deliveryState: 'failed' })
    throw error
  }
  if (provider === 'whatsapp' && authorized && endpoint.whatsAppConnection && deps.client.sendWhatsAppText) {
    const admission = await admitDispatch(prisma, input, { ...context, now: now() })
    if (admission.refused) throw new CommsMetaReplyError(admission.refused)
    const token = openSecret(deps.encryptionSecret, admission.whatsAppCredential!,
      AT_REST_SECRET_PURPOSE.whatsAppCredential)
    let providerId: string
    try {
      providerId = await deps.client.sendWhatsAppText({ phoneId: endpoint.whatsAppConnection.phoneId, token,
        customerId: stream.externalStreamId, sendKey: input.idempotencyKey, body: input.body })
    } catch (error) {
      return settleFailedCall(prisma, input, { endpointId: endpoint.id, messageId: claimed.id }, error)
    }
    const accepted = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
      const row = await tx.commsMessage.findUniqueOrThrow({ where: { id: claimed.id },
        select: { deliveryState: true } })
      if (row.deliveryState === 'failed') return false
      await settleCommsReply(tx, { clientRequestId: input.idempotencyKey, deliveryState: 'sent', providerMessageId: providerId })
      return true
    })
    if (!accepted) throw new CommsMetaReplyError('PROVIDER_REJECTED')
    return { messageId: claimed.id, deliveryState: 'sent' }
  }
  if (!authorized || !connection || provider === 'whatsapp') {
    await settle(prisma, input.idempotencyKey, { deliveryState: 'failed' })
    throw new CommsMetaReplyError('REPLY_UNAVAILABLE')
  }
  const pageToken = await openCommsMetaPageToken(prisma, { connectionId: connection.id }, deps)
  if (!pageToken) {
    await settle(prisma, input.idempotencyKey, { deliveryState: 'failed' })
    throw new CommsMetaReplyError('REPLY_UNAVAILABLE')
  }
  // Files are uploaded to the Page first: an upload sends nothing, so a
  // refused one fails the reply before anything reached the customer.
  const uploaded: Array<{ attachmentId: string; type: MetaAttachmentType }> = []
  try {
    for (const file of files) {
      const type = attachmentTypeOf(file.mime)
      const { attachmentId } = await deps.client.uploadAttachment({
        pageId: connection.pageId, pageToken, type, filename: file.filename, mimeType: file.mime, bytes: file.bytes,
      })
      uploaded.push({ attachmentId, type })
    }
  } catch (error) {
    return settleFailedCall(prisma, input, { endpointId: endpoint.id, messageId: claimed.id }, error)
  }
  const admission = await admitDispatch(prisma, input, { ...context, now: now() })
  if (admission.refused) throw new CommsMetaReplyError(admission.refused)
  const target = {
    provider, pageId: connection.pageId, pageToken, customerId: stream.customerAddress,
    humanAgent: admission.humanAgent, metadata: input.idempotencyKey,
  }
  // The words, then each file as a message of its own, every one carrying
  // the send key so its echo is recognised as this reply.
  const parts = [
    ...(input.body ? [() => deps.client.sendText({ ...target, text: input.body })] : []),
    ...uploaded.map((file) => () => deps.client.sendAttachment({ ...target, ...file })),
  ]
  const providerMessageIds: string[] = []
  for (const send of parts) {
    try {
      providerMessageIds.push((await send()).messageId)
    } catch (error) {
      if (providerMessageIds.length === 0) {
        return settleFailedCall(prisma, input, { endpointId: endpoint.id, messageId: claimed.id }, error)
      }
      // Part of the reply reached the customer: it is never sent again, and a
      // person settles what is missing.
      await settle(prisma, input.idempotencyKey, { deliveryState: 'delivery_unknown' })
      throw new CommsMetaReplyError('DELIVERY_UNKNOWN')
    }
  }
  await settleSent(prisma, input, { endpointId: endpoint.id, providerMessageIds })
  return { messageId: claimed.id, deliveryState: 'sent' }
}
