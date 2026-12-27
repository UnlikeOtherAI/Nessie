import { privateOutboxSource } from './outbox/private-email-senders.js'
import { sendSharedGmailReply } from './comms-gmail-reply.js'
import { sharedMailboxIsActive } from './comms-endpoint-monitor.js'
import type { ResolvedEmailBodyMedia } from './email-media-resolve.js'
import type { CommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'
import type { CommsSourceAuthorityDeps } from './comms-source-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { CLIENTS_AGENT_REPLY_CAPS, ClientsEmailReplyCoverageSchema, type ClientsEmailReplyCoverage } from '@nessie/schemas'
import { readCommsEmailCoverage, commsEmailCoverageEqual } from './comms-email-coverage.js'

import { prepareCommsReplyAgentAuthority } from './comms-reply-agent-authority.js'
import { findAgentChannelRole } from './comms-channel-responder.js'
import { ConnectedMailError, type ConnectedMailSendDeps } from './connected-mail.js'
import { dispatchMailboxSendAction } from './mailbox-send-actions.js'
import {
  claimCommsReply, commsReplySentFiles, CommsReplyAttachmentsError,
  type CommsReplyAuthor, type CommsReplyFile,
} from './comms-reply-admission.js'
import { recoverCommsReply } from './comms-reply-recovery.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { emailBodyMediaReplayKey } from './email-body-media.js'
import { EmailMediaError } from './email-media.js'
import { SignatureInlineImageError } from './email-signature-inline-images.js'
import { isStoredBodyOf, signOutgoingMail, withOpenPixel } from './email-signature.js'

export class CommsMailboxReplyError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'CommsMailboxReplyError'
  }
}

export type CommsMailboxReplyInput = {
  /** Server-owned application admission, never accepted from request JSON. */
  sourceAuthority?: CommsSourceAuthorityDeps
  expectedAuthority?: CommsEndpointAuthorityBinding | null
  organizationId: string
  conversationId: string
  streamId: string
  inReplyToMessageId: string
  coveredMessageIds?: readonly string[]
  replyCoverage?: ClientsEmailReplyCoverage
  idempotencyKey: string
  includeSignature?: boolean
  body: string
  expectedRevision: number
  expectedSendFenceRevision: number
  author: CommsReplyAuthor
  authorize: () => Promise<boolean>
  /** Server-only human Send or exact Share-answer proof, repeated under final transport locks. */
  authorizeDraftSend?: (tx?: Prisma.TransactionClient) => Promise<boolean>
  files?: readonly CommsReplyFile[]
  /** A marketing email's one-click unsubscribe address; the body already carries its footer. */
  outboxItemId?: string
  openPixelUrl?: string
  /** Outreach has its own authoring and keeps its existing Markdown. */
  bodyMedia?: false
  resolvedBodyMedia?: ResolvedEmailBodyMedia
  listUnsubscribe?: { url: string }
}

const unavailable = () => new CommsMailboxReplyError(409, 'REPLY_UNAVAILABLE', 'This channel cannot send this reply now')
const changed = () => new CommsMailboxReplyError(409, 'CONVERSATION_CHANGED', 'A new message or send changed this conversation')

/** One email reply, sharing the human and agent claim, SMTP admission and uncertain-delivery recovery. */
const sendCommsMailboxMessage = async (
  prisma: PrismaClient,
  input: Omit<CommsMailboxReplyInput, 'inReplyToMessageId'> & {
    inReplyToMessageId: string | null; additionalTo?: string[]; cc?: string[]
    reviewedSubject?: string
    reviewedPrimary?: string
    admitOutboxClaim?: (tx: Prisma.TransactionClient, channelClaimed: boolean) => Promise<boolean>
  },
  deps: ConnectedMailSendDeps,
) => {
  const files = input.files ?? []
  const emailBodyMediaKey = input.bodyMedia === false ? undefined : emailBodyMediaReplayKey(input.body)
  const previous = await prisma.commsMessage.findUnique({ where: { clientRequestId: input.idempotencyKey } })
  if (previous) {
    const sameAuthor = input.author.kind === 'agent' ? previous.authorAgentId === input.author.agentId
      : previous.authorUserId === input.author.userId
    if (!sameAuthor || previous.conversationId !== input.conversationId || previous.streamId !== input.streamId
      || !(previous.emailBodyMediaKey ? previous.emailBodyMediaKey === emailBodyMediaKey
        : isStoredBodyOf(previous.body, input.body, false))
      || previous.replyToMessageId !== input.inReplyToMessageId
      || !commsEmailCoverageEqual(previous.replyCoverage, input.replyCoverage)
      || ((input.inReplyToMessageId === null || input.admitOutboxClaim) && (
        JSON.stringify(previous.additionalToAddresses ?? []) !== JSON.stringify(input.additionalTo ?? [])
        || JSON.stringify(previous.ccAddresses ?? []) !== JSON.stringify(input.cc ?? [])))
      || !commsReplySentFiles(previous.attachmentSummary, files.map((file) => file.id))) {
      throw new CommsMailboxReplyError(409, 'SEND_KEY_REUSED', 'This send request changed')
    }
    if (!await input.authorize() || (input.author.kind === 'agent'
      && !await input.authorizeDraftSend?.())) throw unavailable()
    return { messageId: previous.id, deliveryState: await recoverCommsReply(prisma, input.idempotencyKey)
      ?? previous.deliveryState }
  }
  const stream = await prisma.commsStream.findFirst({
    where: { id: input.streamId, conversations: { some: { conversationId: input.conversationId } },
      endpoint: { organizationId: input.organizationId, provider: 'email' } },
    include: { endpoint: { include: { mailboxConnection: true, gmailConnection: { select: { id: true, status: true,
      teamId: true,
      ownerUserId: true, providerAccountId: true, externalUserId: true, authorizationRevision: true,
        grantedScopes: true, disabledCapabilities: true } } } },
      conversations: { where: { conversationId: input.conversationId },
        select: { conversation: { select: { topic: true } } } } },
  })
  const endpoint = stream?.endpoint
  if (input.admitOutboxClaim
    && stream?.customerAddress.toLowerCase() !== input.reviewedPrimary?.toLowerCase()) throw changed()
  const personal = endpoint && input.author.kind === 'person'
    ? await privateOutboxSource(prisma, endpoint, input.author.userId) : null
  if (personal && !input.outboxItemId && input.inReplyToMessageId === null) throw unavailable()
  const connection = personal?.source === 'mailbox'
    ? await prisma.mailboxConnection.findUnique({ where: { id: personal.accountId } }) : endpoint?.mailboxConnection
  const google = personal?.source === 'gmail'
    ? await prisma.commsConnection.findUnique({ where: { id: personal.accountId } }) : endpoint?.gmailConnection
  if (!stream || !endpoint || endpoint.status !== 'active' || (!personal && !sharedMailboxIsActive(endpoint))
    || (!connection && !google) || !await input.authorize()) throw unavailable()
  const standing = await prepareCommsReplyAgentAuthority(prisma, input)
  let ownerUserId: string
  if (input.author.kind === 'agent') {
    if (!standing || !await standing(prisma)) throw unavailable()
    const role = await findAgentChannelRole(prisma, { endpointId: endpoint.id, agentId: input.author.agentId })
    if (!role) throw unavailable()
    if (!await input.authorizeDraftSend?.()) throw unavailable()
    // Durable transport ownership records the delegation's issuer; the run and message remain the agent's.
    ownerUserId = role.grantorUserId
  } else ownerUserId = input.author.userId
  const replyingTo = input.inReplyToMessageId === null ? null : await prisma.commsMessage.findFirst({ where: {
    id: input.inReplyToMessageId, conversationId: input.conversationId, streamId: input.streamId,
    ...(input.admitOutboxClaim ? { kind: { in: ['inbound', 'outbound'] } } : { kind: 'inbound' }),
    providerDeletedAt: null,
    ...(input.author.kind === 'agent' && !input.coveredMessageIds ? { noReplyNeededAt: null, importedAt: null } : {}),
  } })
  if (input.inReplyToMessageId !== null && !replyingTo) throw changed()
  if (replyingTo && !replyingTo.rfcMessageId) throw new CommsMailboxReplyError(409, 'EMAIL_THREADING_UNAVAILABLE',
    'The source message has no reply reference')
  if (input.inReplyToMessageId === null && (input.author.kind !== 'person'
    || await prisma.commsMessage.count({ where: {
      conversationId: input.conversationId, streamId: input.streamId,
    } }))) {
    throw changed()
  }
  const reviewedReply = input.inReplyToMessageId !== null && input.admitOutboxClaim
  const latest = input.coveredMessageIds || reviewedReply ? null : await prisma.commsMessage.findFirst({
    where: { conversationId: input.conversationId, streamId: input.streamId, kind: 'inbound',
      ...(input.author.kind === 'agent' ? { noReplyNeededAt: null, importedAt: null } : {}) },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { id: true },
  })
  if (!reviewedReply && !input.coveredMessageIds && latest?.id !== replyingTo?.id) throw changed()
  if (input.coveredMessageIds) {
    if (!replyingTo || !input.coveredMessageIds.includes(replyingTo.id)
      || new Set(input.coveredMessageIds).size !== input.coveredMessageIds.length) throw changed()
    if (input.replyCoverage) {
      const valid = ClientsEmailReplyCoverageSchema.safeParse(input.replyCoverage)
      if (!valid.success || JSON.stringify(input.replyCoverage.messageIds) !== JSON.stringify(input.coveredMessageIds)
        || !await readCommsEmailCoverage(prisma, { organizationId: input.organizationId, endpointId: endpoint.id,
          conversationId: input.conversationId, streamId: input.streamId, messageId: replyingTo.id,
          messageIds: input.coveredMessageIds, expected: input.replyCoverage.sources })) throw changed()
    } else {
      const covered = await prisma.commsMessage.count({ where: { id: { in: [...input.coveredMessageIds] },
        conversationId: input.conversationId, streamId: input.streamId, kind: 'inbound', providerDeletedAt: null } })
      if (covered !== input.coveredMessageIds.length) throw changed()
    }
    if (input.author.kind === 'agent' && !await input.authorizeDraftSend?.()) throw unavailable()
  }
  // The signature is fixed once, here, before the claim stores the body and the send fingerprints it.
  const signed = await signOutgoingMail(prisma, { organizationId: input.organizationId, kind: google ? 'comms' : 'mailbox',
    mailboxId: google?.id ?? connection!.id, address: endpoint.address, body: input.body,
    teamId: endpoint.teamId, documentLinks: deps.emailDocumentLinks,
    mediaAuthority: deps.emailMediaAuthority ?? 'refuse', personName: deps.signaturePersonName,
    bodyMedia: input.bodyMedia, resolvedBodyMedia: input.resolvedBodyMedia,
    author: input.author.kind === 'agent' ? { kind: 'agent', agentId: input.author.agentId }
      : { kind: 'person', userId: input.author.userId, include: input.includeSignature } })
  const claim = await claimCommsReply(prisma, { ...input, body: signed.text, emailBodyMediaKey, endpointId: endpoint.id,
    conversationWide: true, emailAccount: { teamId: endpoint.teamId, address: endpoint.address },
    ...(input.author.kind === 'agent' ? { limits: { perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour,
      perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay } } : {}),
    attachments: files.map((file) => ({ id: file.id, mime: file.mime })),
  }).catch((error: unknown) => {
    if (error instanceof CommsReplyAttachmentsError) throw new CommsMailboxReplyError(409, 'ATTACHMENTS_UNAVAILABLE',
      'A file is no longer available to send; attach it again')
    throw error
  })
  if (claim === 'limit') throw new CommsMailboxReplyError(409, 'REPLY_LIMIT_REACHED', 'The agent reached its reply limit')
  if (claim !== 'claimed') throw changed()
  if (google?.providerAccountId && (personal || (endpoint.monitorUserId && endpoint.audience === 'team'))) {
    try {
      const outcome = await sendSharedGmailReply(prisma, input, {
        endpointId: endpoint.id,
        teamId: endpoint.teamId,
        privateEndpoint: Boolean(personal),
        ...(personal && input.outboxItemId ? { privateOutboxItemId: input.outboxItemId } : {}),
        connectionId: google.id,
        ownerId: google.ownerUserId,
        subjectId: google.providerAccountId,
        address: endpoint.address,
        revision: google.authorizationRevision,
        scopes: google.grantedScopes,
        blocked: google.disabledCapabilities,
        recipient: stream.customerAddress,
        title: input.reviewedSubject ?? (stream.subject || stream.conversations[0]?.conversation.topic || ''),
        ...(input.inReplyToMessageId && !stream.externalStreamId.startsWith('outbound:')
          ? { threadId: stream.externalStreamId } : {}),
        replyReference: replyingTo?.rfcMessageId ?? undefined,
        signed: { ...signed, html: input.openPixelUrl ? withOpenPixel(signed, input.openPixelUrl) : signed.html },
        agentAuthority: standing,
      }, deps)
      return { messageId: outcome.id, deliveryState: outcome.deliveryState }
    } catch (error) {
      throw new CommsMailboxReplyError(409, error instanceof ConnectedMailError ? error.code : 'REPLY_UNAVAILABLE',
        'The shared Gmail reply could not be confirmed')
    }
  }
  if (!connection) throw unavailable()
  let result
  try {
    result = await dispatchMailboxSendAction(prisma, {
      clientRequestId: input.idempotencyKey, connection, organizationId: input.organizationId, ownerUserId,
      mail: { idempotencyKey: input.idempotencyKey, to: [stream.customerAddress, ...(input.additionalTo ?? [])],
        ...(input.cc?.length ? { cc: input.cc } : {}),
        subject: input.reviewedSubject ?? (stream.subject || stream.conversations[0]?.conversation.topic || ''),
        body: signed.text, ...(replyingTo?.rfcMessageId ? { inReplyTo: replyingTo.rfcMessageId } : {}) },
      html: input.openPixelUrl ? withOpenPixel(signed, input.openPixelUrl) : signed.html,
      inlineImages: signed.inlineImages,
      commsDispatch: {
        ...(personal ? {
          privateEndpointId: endpoint.id,
          ...(input.outboxItemId ? { privateOutboxItemId: input.outboxItemId } : {}),
        } : {}),
        conversationId: input.conversationId, streamId: input.streamId,
        ...(input.replyCoverage ? { replyCoverage: input.replyCoverage } : {}),
        sendFenceRevision: input.expectedSendFenceRevision, author: input.author,
        authorizeDraftSend: input.authorizeDraftSend,
        admitOutboxClaim: input.admitOutboxClaim,
        authorizeSavedAgent: standing,
        authorizeCurrentActor: async () => await input.authorize() && (input.author.kind === 'person'
          || standing !== undefined && await standing(prisma)) },
      attachments: files.map((file) => ({ filename: file.filename, contentType: file.mime,
        content: Buffer.from(file.bytes) })),
      ...(input.listUnsubscribe ? { listUnsubscribe: input.listUnsubscribe } : {}),
    }, deps)
  } catch (error) {
    const action = await prisma.mailboxSendAction.findUnique({ where: { connectionId_clientRequestId: {
      connectionId: connection.id, clientRequestId: input.idempotencyKey,
    } }, select: { id: true, messageId: true, state: true } })
    const uncertain = action?.state === 'delivery_unknown' || action?.state === 'dispatching'
      || (error instanceof ConnectedMailError && error.code === 'DELIVERY_UNKNOWN')
    await prisma.$transaction((tx) => settleCommsReply(tx, {
      clientRequestId: input.idempotencyKey, deliveryState: uncertain ? 'delivery_unknown' : 'failed',
      sendActionId: action?.id ?? null, rfcMessageId: action?.messageId ?? null,
    }))
    if (error instanceof SignatureInlineImageError && error.image?.cid.startsWith('img-')) {
      throw new EmailMediaError([{ code: 'EMAIL_PICTURE_UNAVAILABLE', attachmentId: error.image.attachmentId }])
    }
    throw new CommsMailboxReplyError(uncertain ? 409 : 422,
      error instanceof ConnectedMailError ? error.code : uncertain ? 'DELIVERY_UNKNOWN' : 'PROVIDER_FAILED',
      uncertain ? 'Delivery is uncertain; check the message before sending again' : 'The reply could not be sent')
  }
  await prisma.$transaction((tx) => settleCommsReply(tx, {
    clientRequestId: input.idempotencyKey, deliveryState: result.status === 'sent' ? 'sent' : 'dispatching',
    sendActionId: result.actionId, providerMessageId: result.messageId, rfcMessageId: result.messageId,
  }))
  const message = await prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey },
    select: { id: true, deliveryState: true } })
  return { messageId: message.id, deliveryState: message.deliveryState }
}

/** Replies and first human emails share exactly one claim, SMTP admission and recovery path. */
export const sendCommsMailboxReply = (
  prisma: PrismaClient,
  input: CommsMailboxReplyInput,
  deps: ConnectedMailSendDeps,
) => sendCommsMailboxMessage(prisma, input, deps)

/** Only a reviewed Outbox claim may continue a sent email before a customer replies. */
export const sendOutboxMailboxReply = (prisma: PrismaClient, input: CommsMailboxReplyInput & {
  author: { kind: 'person'; userId: string }; reviewedSubject: string; reviewedPrimary: string
  additionalTo?: string[]; cc?: string[]
  admitOutboxClaim: (tx: Prisma.TransactionClient, channelClaimed: boolean) => Promise<boolean>
}, deps: ConnectedMailSendDeps) => sendCommsMailboxMessage(prisma, input, deps)

export const sendCommsMailboxFirstMessage = (prisma: PrismaClient,
  input: Omit<CommsMailboxReplyInput, 'inReplyToMessageId' | 'coveredMessageIds' | 'replyCoverage' | 'author'> & {
    author: { kind: 'person'; userId: string }
    additionalTo?: string[]
    cc?: string[]
    reviewedPrimary?: string
    admitOutboxClaim?: (tx: Prisma.TransactionClient, channelClaimed: boolean) => Promise<boolean>
  }, deps: ConnectedMailSendDeps) => sendCommsMailboxMessage(prisma, { ...input, inReplyToMessageId: null }, deps)
