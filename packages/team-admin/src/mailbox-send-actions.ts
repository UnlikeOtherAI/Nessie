import { holdsPrivateOutboxClaim, privateOutboxSource } from './outbox/private-email-senders.js'
import { humanMayDispatchReply } from './comms-human-reply.js'
import { hasEmailBodyMedia } from './email-body-media.js'
import { createHash, randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import {
  buildOutboundMime,
  normalizeOutboundAddress,
  sendFromMailbox,
  SmtpError,
  type OutboundAttachment,
  type OutboundInlineImage,
} from '@nessie/agent-mail'
import { canonicalDraftFingerprintInput } from '@nessie/comms-google'
import type { ConnectedMailboxSendInput, ClientsEmailReplyCoverage, SignatureInlineImage } from '@nessie/schemas'
import { commsEmailCoverageEqual, readCommsEmailCoverage } from './comms-email-coverage.js'

import {
  ConnectedMailError,
  mailboxForActor,
  type Actor,
  type ConnectedMailDeps,
} from './connected-mail.js'
import {
  MailboxCredentialMissingError,
  mailboxDialOptions,
  mailboxEndpointsFor,
  type MailboxConnectionRow,
} from './mailbox-connection-endpoints.js'
import { findAgentChannelRole } from './comms-channel-responder.js'
import type { CommsReplyAuthor } from './comms-reply-admission.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'
import { mailboxConnectionTestFailure } from './mailbox-connections.js'
import { signOutgoingMail } from './email-signature.js'
import { loadSignatureInlineImages } from './email-signature-inline-images.js'

/** The words, and — only when there are any — each attached file's name, type and bytes. */
export const mailboxSendFingerprint = (
  input: Pick<ConnectedMailboxSendInput, 'to' | 'cc' | 'bcc' | 'subject' | 'body' | 'inReplyTo'>,
  attachments: readonly OutboundAttachment[] = [],
  html?: string,
  inlineImages: readonly SignatureInlineImage[] = [],
  listUnsubscribe?: { url: string },
): string => {
  const hash = createHash('sha256').update(canonicalDraftFingerprintInput(input))
  // Only a signed send has an HTML part, so an unsigned send keeps its old fingerprint.
  if (html !== undefined) hash.update(`\0html\0${html}`)
  // Likewise only a marketing email has a one-click unsubscribe header.
  if (listUnsubscribe) hash.update(`\0unsubscribe\0${listUnsubscribe.url}`)
  // The HTML names each picture by cid; the attachment behind it is immutable, so its bytes need no hash.
  if (inlineImages.length) hash.update(`\0inline\0${JSON.stringify(inlineImages)}`)
  for (const attachment of attachments) {
    hash.update(`\0${attachment.filename}\0${attachment.contentType}\0`)
      .update(createHash('sha256').update(attachment.content).digest('hex'))
  }
  return hash.digest('hex')
}

const normalizeMailboxRecipients = (values: string[] | undefined): string[] | undefined => {
  if (!values) return undefined
  const normalized = values.map((value) => normalizeOutboundAddress(value))
  if (normalized.some((value) => !value)) throw new ConnectedMailError('INVALID_RECIPIENT')
  return normalized as string[]
}

const prepareMailboxSend = (input: ConnectedMailboxSendInput): ConnectedMailboxSendInput => {
  const prepared = {
    ...input,
    bcc: normalizeMailboxRecipients(input.bcc),
    cc: normalizeMailboxRecipients(input.cc),
    to: normalizeMailboxRecipients(input.to) ?? [],
  }
  if (prepared.to.length === 0) throw new ConnectedMailError('INVALID_RECIPIENT')
  return prepared
}

const preflightMailboxMime = (
  connection: MailboxConnectionRow,
  mail: ConnectedMailboxSendInput,
  messageId: string,
  html?: string,
  inlineImages: OutboundInlineImage[] = [],
  listUnsubscribe?: { url: string },
): void => {
  try {
    buildOutboundMime({
      bcc: mail.bcc, cc: mail.cc, fromAddress: connection.address,
      inReplyTo: mail.inReplyTo, messageId,
      references: mail.inReplyTo ? [mail.inReplyTo] : undefined,
      subject: mail.subject, text: mail.body, to: mail.to, ...(html !== undefined ? { html } : {}),
      ...(inlineImages.length ? { inlineImages } : {}),
      ...(listUnsubscribe ? { listUnsubscribe } : {}),
    })
  } catch {
    throw new ConnectedMailError('INVALID_RECIPIENT')
  }
}

const isDeterministicPreDataRejection = (error: unknown): boolean =>
  error instanceof SmtpError
  && !error.deliveryMayHaveStarted
  && (error.kind === 'recipient' || (error.code !== null && error.code >= 500))

/** Abandoned SMTP claims are ambiguous, and must never become sendable again. */
export const MAILBOX_SEND_STALE_CLAIM_WINDOW_MS = 2 * 60 * 1000

export const resolveStaleMailboxSendDispatches = async (
  prisma: PrismaClient,
  deps: { now?: () => Date } = {},
): Promise<Array<{ id: string; organizationId: string; ownerUserId: string; connectionId: string }>> => {
  const now = deps.now?.() ?? new Date()
  const staleAt = new Date(now.getTime() - MAILBOX_SEND_STALE_CLAIM_WINDOW_MS)
  const candidates = await prisma.mailboxSendAction.findMany({
    where: { state: 'dispatching', claimedAt: { lt: staleAt } },
    orderBy: { claimedAt: 'asc' },
    select: { connectionId: true, id: true, organizationId: true, ownerUserId: true },
    take: 50,
  })
  const settled: typeof candidates = []
  for (const candidate of candidates) {
    const result = await prisma.mailboxSendAction.updateMany({
      where: { id: candidate.id, state: 'dispatching', claimedAt: { lt: staleAt } },
      data: { state: 'delivery_unknown', claimedAt: null },
    })
    if (result.count === 1) settled.push(candidate)
  }
  return settled
}

export type MailboxSendActionInput = {
  clientRequestId: string
  connection: MailboxConnectionRow
  organizationId: string
  ownerUserId: string
  mail: ConnectedMailboxSendInput
  /**
   * The HTML alternative of `mail.body`, fixed by the caller together with the
   * body when it appended the company signature — before the fingerprint.
   */
  html?: string
  /**
   * The signature pictures `html` shows by `cid:`, fixed with it. Their bytes
   * are read from the attachments through `deps.files` before the claim.
   */
  inlineImages?: readonly SignatureInlineImage[]
  /** Files sent with a Clients reply, as MIME attachments. */
  attachments?: readonly OutboundAttachment[]
  /** Set only by the server's original-thread automatic reply dispatcher. */
  automaticReply?: true
  /** Trusted consumer retains the provider's final acknowledgement with this exact send. */
  retainAcceptance?: (tx: Prisma.TransactionClient, observation: {
    actionId: string; messageId: string; observedAt: Date; reply: Buffer
  }) => Promise<void>
  /** A marketing email's RFC 8058 one-click way out (docs/standards/outreach.md); part of the content it fixes. */
  listUnsubscribe?: { url: string }
  /** Required when a shared mailbox has been enrolled as a Comms endpoint. */
  commsDispatch?: {
    privateEndpointId?: string
    privateOutboxItemId?: string
    conversationId: string
    streamId: string
    sendFenceRevision: number
    replyCoverage?: ClientsEmailReplyCoverage
    author?: CommsReplyAuthor
    /** Rechecks the requester's live UOA/team entitlement at dispatch. */
    authorizeCurrentActor: () => Promise<boolean>
    admitOutboxClaim?: (tx: Prisma.TransactionClient, channelClaimed: boolean) => Promise<boolean>
    /** Saved Clients delegation prepared before locks, consumed with the same transport claim. */
    authorizeSavedAgent?: (tx: Prisma.TransactionClient) => Promise<boolean>
    authorizeDraftSend?: (tx?: Prisma.TransactionClient) => Promise<boolean>
  }
}

export type MailboxSendActionResult = {
  actionId: string
  messageId: string
  status: 'dispatching' | 'sent'
}

const requireCommsDispatchClaim = async (
  prisma: PrismaClient,
  input: MailboxSendActionInput,
  dispatchMessageId?: string,
): Promise<void> => {
  const privateId = input.commsDispatch?.privateEndpointId
  const enrolled = privateId ? { id: privateId } : await prisma.commsEndpoint.findUnique({
    where: { mailboxConnectionId: input.connection.id },
    select: { id: true },
  })
  if (!enrolled) {
    if (input.commsDispatch) throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
    return
  }
  const claim = input.commsDispatch
  if (!claim) {
    throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
  if (!claim.authorizeCurrentActor || !await claim.authorizeCurrentActor()) {
    throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
  const approvedDraft = claim.author?.kind === 'agent' && await claim.authorizeDraftSend?.() === true
  const admitted = await prisma.$transaction(async (tx) => {
    // Grant changes and ingestion use this endpoint lock. Lock the rows used
    // for the final decision so owner takeover and account disable serialize
    // with admission, then update the durable stream claim in this transaction.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${enrolled.id}))`
    await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${enrolled.id}::uuid FOR UPDATE`
    const sourceIds = [...new Set([claim.conversationId,
      ...claim.replyCoverage?.sources.map((source) => source.c) ?? []])].sort()
    for (const id of sourceIds) {
      await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${id}::uuid FOR UPDATE`
    }
    const [endpoint, stream, conversation, grant] = await Promise.all([
      tx.commsEndpoint.findUnique({
        where: { id: enrolled.id },
          select: { id: true, externalAccountId: true, personalOwnerUserId: true, address: true,
          status: true, teamId: true, organizationId: true, audience: true,
          mailboxConnection: { select: { status: true, teamId: true } } },
      }),
      tx.commsStream.findFirst({
        where: {
          id: claim.streamId,
          endpointId: enrolled.id,
          sendClaimId: input.clientRequestId,
          sendClaimFenceRevision: claim.sendFenceRevision,
          conversations: { some: { conversationId: claim.conversationId } },
        },
        select: { id: true },
      }),
      tx.commsConversation.findFirst({
        where: {
          id: claim.conversationId,
          organizationId: input.organizationId,
          sendFenceRevision: claim.sendFenceRevision,
          ...(claim.author?.kind === 'agent'
            ? { assignedUserId: null, automationPausedAt: null } : {}),
        },
        select: { id: true, assignedUserId: true },
      }),
      tx.commsEndpointGrant.findUnique({
        where: { endpointId_userId: {
          endpointId: enrolled.id, userId: input.ownerUserId,
        } },
        select: { role: true },
      }),
    ])
    if (claim.admitOutboxClaim && !await claim.admitOutboxClaim(tx, true)) return false
    if (endpoint?.status !== 'active' || !stream || !conversation) return false
    if (privateId) {
      if (claim.author?.kind !== 'person' || claim.author.userId !== input.ownerUserId) return false
      const source = await privateOutboxSource(tx, endpoint, input.ownerUserId)
      if (source?.source !== 'mailbox' || source.accountId !== input.connection.id
        || !await holdsPrivateOutboxClaim(tx, claim.privateOutboxItemId, privateId,
          input.clientRequestId, input.ownerUserId)) return false
    } else if (endpoint.mailboxConnection?.status !== 'active'
      || endpoint.mailboxConnection.teamId !== endpoint.teamId) return false
    if (claim.author?.kind !== 'agent' && !await humanMayDispatchReply(tx, enrolled.id,
      input.ownerUserId, conversation.assignedUserId)) return false
    if (claim.author?.kind === 'agent') {
      const role = await findAgentChannelRole(tx, { endpointId: enrolled.id, agentId: claim.author.agentId })
      const agent = await tx.agent.findFirst({ where: { id: claim.author.agentId,
        organizationId: endpoint.organizationId, teamId: endpoint.teamId, visibility: 'team',
        agentKind: 'shared', systemManaged: false, deletedAt: null, executionMode: { not: 'external_mcp' } },
      select: { id: true } })
      if (!agent || !role || role.grantorUserId !== input.ownerUserId || grant?.role !== 'manager') return false
      if (!approvedDraft || !await claim.authorizeDraftSend?.(tx)
        || !await claim.authorizeSavedAgent?.(tx)) return false
    }
    if (claim.replyCoverage) {
      if (claim.author?.kind === 'agent' && !approvedDraft) return false
      const outbound = await tx.commsMessage.findUnique({ where: { clientRequestId: input.clientRequestId },
        select: { replyToMessageId: true, replyCoverage: true } })
      if (!outbound?.replyToMessageId
        || !commsEmailCoverageEqual(outbound.replyCoverage, claim.replyCoverage)) return false
      const resolved = await readCommsEmailCoverage(tx, { organizationId: input.organizationId, endpointId: enrolled.id,
        conversationId: claim.conversationId, streamId: claim.streamId, messageId: outbound.replyToMessageId,
        messageIds: claim.replyCoverage.messageIds })
      if (!resolved || resolved.coverage.sources.length !== claim.replyCoverage.sources.length) return false
      for (const source of claim.replyCoverage.sources) {
        if (!resolved.coverage.sources.some((current) => current.c === source.c && current.s === source.s
          && current.f === source.f)) return false
        const available = await tx.commsConversation.count({ where: { id: source.c,
          organizationId: input.organizationId, sendFenceRevision: source.f,
          ...(claim.author?.kind === 'agent' ? { assignedUserId: null, automationPausedAt: null }
            : endpoint.audience === null ? { assignedUserId: input.ownerUserId } : {}) } })
        const held = await tx.commsStream.count({ where: { id: source.s, endpointId: enrolled.id,
          sendClaimId: input.clientRequestId } })
        if (!available || !held) return false
      }
    }
    if (dispatchMessageId) {
      await tx.commsMessage.update({ where: { clientRequestId: input.clientRequestId }, data: {
        rfcMessageId: dispatchMessageId, dispatchedAt: new Date(),
      } })
      await tx.commsStream.update({
        where: { id: stream.id }, data: { sendClaimedAt: new Date() },
      })
    }
    return true
  })
  if (!admitted) {
    throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
}

export const dispatchMailboxSendAction = async (
  prisma: PrismaClient,
  input: MailboxSendActionInput,
  deps: ConnectedMailDeps,
): Promise<MailboxSendActionResult> => {
  if (!await isPrivateMailboxOwnershipCurrent(prisma, input.connection)) throw new ConnectedMailError('NOT_FOUND')
  await requireCommsDispatchClaim(prisma, input)
  const mail = prepareMailboxSend(input.mail)
  const fingerprint = mailboxSendFingerprint(mail, input.attachments, input.html, input.inlineImages,
    input.listUnsubscribe)
  const id = randomUUID()
  const domain = input.connection.address.split('@')[1]?.toLowerCase() ?? 'localhost'
  const messageId = `nessie-${id}@${domain}`
  // Read before anything is claimed: a picture that cannot be read refuses the send while it is still `ready`.
  const inlineImages = await loadSignatureInlineImages(deps.files, { organizationId: input.organizationId,
    html: input.html, images: input.inlineImages, db: prisma })
  preflightMailboxMime(input.connection, mail, messageId, input.html, inlineImages, input.listUnsubscribe)
  const action = await prisma.mailboxSendAction.upsert({
    where: {
      connectionId_clientRequestId: {
        connectionId: input.connection.id, clientRequestId: input.clientRequestId,
      },
    },
    create: {
      id, organizationId: input.organizationId, ownerUserId: input.ownerUserId,
      connectionId: input.connection.id, clientRequestId: input.clientRequestId,
      sourceRevision: input.connection.ownerUserId ? input.connection.ownershipRevision : null,
      contentFingerprint: fingerprint, messageId,
    },
    update: {},
  })
  if (action.ownerUserId !== input.ownerUserId) throw new ConnectedMailError('NOT_FOUND')
  if (action.contentFingerprint !== fingerprint || action.state === 'delivery_unknown') {
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id)
  }
  if (action.state === 'dispatching') {
    // An overlapping request sees the live claim, not a stale process. It
    // must neither dial SMTP again nor convert a potentially successful send
    // to unknown; the two-minute sweep owns that terminal transition.
    return { status: 'dispatching', actionId: action.id, messageId: action.messageId }
  }
  if (action.state === 'sent') return { status: 'sent', actionId: action.id, messageId: action.messageId }
  if (action.sourceRevision !== null && action.sourceRevision !== input.connection.ownershipRevision) {
    throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
  const claimedAt = new Date()
  const claimed = await prisma.mailboxSendAction.updateMany({
    where: { id: action.id, state: 'ready' }, data: { state: 'dispatching', claimedAt },
  })
  if (claimed.count !== 1) throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id)
  let endpoints
  try {
    endpoints = await mailboxEndpointsFor(prisma, input.connection, deps.encryptionSecret)
  } catch (error) {
    if (error instanceof MailboxCredentialMissingError) {
      await prisma.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching' }, data: { state: 'ready', claimedAt: null },
      })
      await markMailboxNeedsReauthorization(prisma, input.connection.id, input.connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    throw error
  }
  // The durable stream claim is the send boundary. A takeover or a newly
  // arrived message may advance the fence while credentials are resolving.
  try {
    await requireCommsDispatchClaim(prisma, input, action.messageId)
    if (input.connection.ownerUserId) await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${input.connection.id}::uuid FOR UPDATE`
      const current = await tx.mailboxConnection.findFirst({ where: {
        id: input.connection.id, organizationId: input.organizationId, teamId: null, status: 'active',
        ownerUserId: input.ownerUserId, ownershipRevision: input.connection.ownershipRevision,
      }, select: { id: true } })
      if (!current) throw new ConnectedMailError('NOT_FOUND')
    })
  } catch (error) {
    await prisma.mailboxSendAction.updateMany({
      where: { id: action.id, state: 'dispatching' },
      data: { state: 'ready', claimedAt: null },
    })
    throw error
  }
  let providerStarted = false
  let acceptance: { reply: Buffer; observedAt: Date } | undefined
  try {
    const send = async () => {
      providerStarted = true
      await (deps.sendMailbox ?? sendFromMailbox)(endpoints, {
      bcc: mail.bcc, cc: mail.cc, inReplyTo: mail.inReplyTo, messageId: action.messageId,
      references: mail.inReplyTo ? [mail.inReplyTo] : undefined,
      subject: mail.subject, text: mail.body, to: mail.to,
      ...(input.html !== undefined ? { html: input.html } : {}),
      ...(inlineImages.length ? { inlineImages } : {}),
      ...(input.automaticReply || input.commsDispatch?.author?.kind === 'agent'
        ? { autoSubmitted: 'auto-replied' as const } : {}),
      ...(input.attachments?.length ? { attachments: [...input.attachments] } : {}),
      ...(input.listUnsubscribe ? { listUnsubscribe: input.listUnsubscribe } : {}),
      }, { ...mailboxDialOptions(), ...(input.retainAcceptance ? {
        onAccepted: (reply, observedAt) => { acceptance = { reply, observedAt } },
      } : {}) })
    }
    if (deps.authorizeDispatch) await deps.authorizeDispatch(send)
    else await send()
  } catch (error) {
    if (!providerStarted) {
      await prisma.mailboxSendAction.updateMany({ where: { id: action.id, state: 'dispatching' },
        data: { state: 'ready', claimedAt: null } })
      throw error
    }
    if (error instanceof MailboxCredentialMissingError || mailboxConnectionTestFailure(error) === 'credential_rejected') {
      await prisma.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching' }, data: { state: 'ready', claimedAt: null },
      })
      await markMailboxNeedsReauthorization(prisma, input.connection.id, input.connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    if (isDeterministicPreDataRejection(error)) {
      await prisma.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching' }, data: { state: 'ready', claimedAt: null },
      })
      throw new ConnectedMailError('DELIVERY_REJECTED', action.id)
    }
    if (error instanceof SmtpError && !error.deliveryMayHaveStarted) {
      await prisma.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching' }, data: { state: 'ready', claimedAt: null },
      })
      throw new ConnectedMailError('PROVIDER_FAILED', action.id)
    }
    const settled = await prisma.mailboxSendAction.updateMany({
      where: { id: action.id, state: 'dispatching' }, data: { state: 'delivery_unknown', claimedAt: null },
    })
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id, settled.count === 1)
  }
  try {
    const markSent = async (db: Prisma.TransactionClient) => {
      // A stale sweep may have made an in-flight provider call terminally unknown.
      const settled = await db.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching', claimedAt },
        data: { state: 'sent', sentAt: acceptance?.observedAt ?? new Date(), claimedAt: null },
      })
      if (settled.count !== 1) throw new Error('mailbox send claim was terminalized')
    }
    const retain = input.retainAcceptance
    if (retain) {
      const observation = acceptance
      if (!observation) throw new Error('mailbox acknowledgement could not be retained')
      await prisma.$transaction(async tx => {
        await markSent(tx)
        await retain(tx, { actionId: action.id, messageId: action.messageId, ...observation })
      })
    } else await markSent(prisma)
  } catch {
    const settled = await prisma.mailboxSendAction.updateMany({
      where: { id: action.id, state: 'dispatching' }, data: { state: 'delivery_unknown', claimedAt: null },
    })
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id, settled.count === 1)
  }
  return { status: 'sent', actionId: action.id, messageId: action.messageId }
}

export const readMailboxSendAction = async (
  prisma: PrismaClient,
  actor: Actor,
  connectionId: string,
  actionId: string,
): Promise<{ id: string; state: 'ready' | 'held' | 'dispatching' | 'sent' | 'delivery_unknown' | 'cancelled' }> => {
  await mailboxForActor(prisma, actor, connectionId)
  const action = await prisma.mailboxSendAction.findFirst({
    where: { connectionId, id: actionId, organizationId: actor.organizationId, ownerUserId: actor.userId },
    select: { id: true, state: true },
  })
  if (!action) throw new ConnectedMailError('NOT_FOUND')
  return action
}

export const sendConnectedMailboxMail = async (
  prisma: PrismaClient,
  actor: Actor,
  accountId: string,
  input: ConnectedMailboxSendInput,
  deps: ConnectedMailDeps,
  commsDispatch?: MailboxSendActionInput['commsDispatch'],
  attachments?: readonly OutboundAttachment[],
  prepareBodyMedia?: () => Promise<void>,
): Promise<MailboxSendActionResult> => {
  const connection = await mailboxForActor(prisma, actor, accountId)
  if (prepareBodyMedia && hasEmailBodyMedia(input.body) && !await prisma.mailboxSendAction.findUnique({
    where: { connectionId_clientRequestId: { connectionId: connection.id, clientRequestId: input.idempotencyKey } },
    select: { id: true },
  })) await prepareBodyMedia()
  // A person's send: the mailbox's signature switch, or this email's own choice.
  const signed = await signOutgoingMail(prisma, { organizationId: actor.organizationId, kind: 'mailbox',
    mailboxId: connection.id, address: connection.address,
    author: { kind: 'person', userId: actor.userId, include: input.includeSignature }, body: input.body,
    teamId: actor.teamId, documentLinks: deps.emailDocumentLinks, mediaAuthority: deps.emailMediaAuthority ?? 'refuse' })
  return dispatchMailboxSendAction(prisma, {
    clientRequestId: input.idempotencyKey, connection, mail: { ...input, body: signed.text }, html: signed.html,
    inlineImages: signed.inlineImages, organizationId: actor.organizationId, ownerUserId: actor.userId,
    commsDispatch, attachments,
  }, deps)
}
