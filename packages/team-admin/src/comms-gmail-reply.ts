import type { Prisma, PrismaClient } from '@prisma/client'
import { holdsPrivateOutboxClaim, privateOutboxSource } from './outbox/private-email-senders.js'
import { buildOutboundMime } from '@nessie/agent-mail'
import { GmailApiError, sendPreparedGmailMessage } from '@nessie/comms-google'
import { capabilityIsGranted, getGoogleCapability } from '@nessie/schemas/google-capabilities'
import { loadUserGoogleCommsCredential } from './comms-account-selection.js'
import { prepareCommsEndpointMonitor } from './comms-endpoint-monitor.js'
import { humanMayDispatchReply } from './comms-human-reply.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import type { CommsMailboxReplyInput } from './comms-mailbox-reply.js'
import { ConnectedMailError, gmailFetch, type ConnectedMailDeps } from './connected-mail.js'
import { loadSignatureInlineImages } from './email-signature-inline-images.js'
import type { SignedOutgoingMail } from './email-signature.js'

type Input = Omit<CommsMailboxReplyInput, 'inReplyToMessageId'> & {
  inReplyToMessageId: string | null; additionalTo?: string[]; cc?: string[]
  admitOutboxClaim?: (tx: Prisma.TransactionClient, channelClaimed: boolean) => Promise<boolean>
}
type Binding = {
  privateEndpoint?: boolean
  privateOutboxItemId?: string
  endpointId: string; teamId: string; connectionId: string; ownerId: string; address: string;
  subjectId: string; revision: number; scopes: Prisma.JsonValue; blocked: Prisma.JsonValue; recipient: string;
  title: string; threadId?: string; replyReference?: string; signed: SignedOutgoingMail;
  agentAuthority?: (tx: Prisma.TransactionClient) => Promise<boolean> }
const grants = (scopes: Prisma.JsonValue, blocked: Prisma.JsonValue, capability: 'gmail.send' | 'gmail.compose' | 'gmail.read') =>
  Array.isArray(scopes) && !(Array.isArray(blocked) && blocked.includes(capability))
    && capabilityIsGranted(capability, scopes.filter((scope): scope is string => typeof scope === 'string'))

/** A shared Clients reply uses only the named sender's Gmail grant. Its receipt belongs to the conversation. */
export const sendSharedGmailReply = async (
  prisma: PrismaClient, input: Input, binding: Binding, deps: ConnectedMailDeps,
) => {
  const refuse = () => new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  const messageId = `${input.idempotencyKey}@${binding.address.split('@').at(-1)}`.toLowerCase()
  const settle = (deliveryState: 'sent' | 'failed' | 'delivery_unknown', providerMessageId?: string) =>
    prisma.$transaction(tx => settleCommsReply(tx, {
      clientRequestId: input.idempotencyKey, deliveryState, providerMessageId, rfcMessageId: messageId,
    }))
  let dispatched = false
  try {
    const capability = grants(binding.scopes, binding.blocked, 'gmail.send') ? 'gmail.send' : 'gmail.compose'
    const monitor = binding.privateEndpoint ? async (db: PrismaClient | Prisma.TransactionClient) => {
      const endpoint = await db.commsEndpoint.findUnique({ where: { id: binding.endpointId } })
      if (!endpoint || input.author.kind !== 'person' || input.author.userId !== binding.ownerId) return 'denied'
      const source = await privateOutboxSource(db, endpoint, input.author.userId)
      return source?.source === 'gmail' && source.accountId === binding.connectionId ? 'allowed' : 'denied'
    } : await prepareCommsEndpointMonitor(prisma, binding.endpointId, input.sourceAuthority ?? {})
    if (!await input.authorize() || await monitor(prisma) !== 'allowed') throw refuse()
    const credential = await loadUserGoogleCommsCredential(prisma, {
      organizationId: input.organizationId, teamId: binding.teamId,
      userId: binding.ownerId, connectionId: binding.connectionId, capabilityId: capability,
      requiredScopes: getGoogleCapability(capability).scopes, encryptionSecret: deps.encryptionSecret })
    const inlineImages = await loadSignatureInlineImages(deps.files, { db: prisma, organizationId: input.organizationId,
      html: binding.signed.html, images: binding.signed.inlineImages })
    const raw = Buffer.from(buildOutboundMime({
      messageId, fromAddress: binding.address, to: [binding.recipient, ...(input.additionalTo ?? [])],
      cc: input.cc, subject: binding.title, text: binding.signed.text, html: binding.signed.html, inlineImages,
      inReplyTo: binding.replyReference, references: binding.replyReference ? [binding.replyReference] : undefined,
      attachments: input.files?.map(file => ({
        filename: file.filename, contentType: file.mime, content: Buffer.from(file.bytes),
      })),
      listUnsubscribe: input.listUnsubscribe, ...(input.author.kind === 'agent' ? { autoSubmitted: 'auto-replied' } : {}) })).toString('base64url')
    if (!await input.authorize()) throw refuse()
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${binding.endpointId}))`
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${binding.connectionId}::uuid FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${input.conversationId}::uuid FOR UPDATE`
      const connection = await tx.commsConnection.findFirst({ where: { id: binding.connectionId, provider: 'google', status: 'active',
        organizationId: input.organizationId, teamId: binding.teamId, ownerUserId: binding.ownerId, transferredAt: null,
        authorizationRevision: binding.revision, providerAccountId: binding.subjectId, externalUserId: binding.address,
        sharedClientsEndpoint: binding.privateEndpoint ? null :
          { id: binding.endpointId, status: 'active', audience: 'team', monitorUserId: binding.ownerId } },
        select: { grantedScopes: true, disabledCapabilities: true } })
      const conversation = await tx.commsConversation.findFirst({ where: {
        id: input.conversationId, organizationId: input.organizationId,
        sendFenceRevision: input.expectedSendFenceRevision, streams: { some: { streamId: input.streamId, stream: {
          endpointId: binding.endpointId, sendClaimId: input.idempotencyKey,
          sendClaimFenceRevision: input.expectedSendFenceRevision,
        } } },
      }, select: { assignedUserId: true, automationPausedAt: true } })
      if (!connection || !conversation || !grants(connection.grantedScopes, connection.disabledCapabilities, capability)
        || (!binding.privateEndpoint &&
          !grants(connection.grantedScopes, connection.disabledCapabilities, 'gmail.read'))
        || await monitor(tx) !== 'allowed') throw refuse()
      const author = input.author
      const mayDispatch = author.kind === 'person'
        ? await humanMayDispatchReply(tx, binding.endpointId, author.userId, conversation.assignedUserId)
        : !conversation.assignedUserId && !conversation.automationPausedAt
          && Boolean(await binding.agentAuthority?.(tx)) && Boolean(await input.authorizeDraftSend?.(tx))
      const validDirectPrivateReply = !binding.privateEndpoint || Boolean(binding.privateOutboxItemId)
        || (input.inReplyToMessageId !== null && (await tx.commsMessage.count({
          where: {
            clientRequestId: input.idempotencyKey,
            conversationId: input.conversationId,
            streamId: input.streamId,
            replyToMessageId: { not: null },
            conversation: { awaitingFirstReply: false },
          },
        })) === 1)
      if (!mayDispatch || !validDirectPrivateReply || (binding.privateOutboxItemId &&
        !await holdsPrivateOutboxClaim(tx, binding.privateOutboxItemId,
        binding.endpointId, input.idempotencyKey, binding.ownerId))) throw refuse()
      if (input.admitOutboxClaim && !await input.admitOutboxClaim(tx, true)) throw refuse()
      const claimed = await tx.commsMessage.updateMany({ where: { clientRequestId: input.idempotencyKey, deliveryState: 'pending' },
        data: { rfcMessageId: messageId, deliveryState: 'dispatching', dispatchedAt: new Date() } })
      if (!claimed.count) throw refuse()
    })
    dispatched = true
    const threadId = binding.threadId && !binding.threadId.startsWith('outbound:') ? binding.threadId : undefined
    const outcome = await sendPreparedGmailMessage(gmailFetch(deps), credential.credential.accessToken,
      { raw, ...(threadId ? { threadId } : {}) })
    await settle('sent', outcome.messageId)
    if (!threadId && outcome.threadId) {
      await prisma.$transaction(async tx => {
        const collision = await tx.commsStream.count({
          where: { endpointId: binding.endpointId, externalStreamId: outcome.threadId, id: { not: input.streamId } },
        })
        if (collision === 0) {
          await tx.commsStream.updateMany({
            where: {
              id: input.streamId,
              endpointId: binding.endpointId,
              externalStreamId: { startsWith: 'outbound:' },
            },
            data: { externalStreamId: outcome.threadId },
          })
        }
      }).catch(() => {})
    }
    return await prisma.commsMessage.findUniqueOrThrow({
      where: { clientRequestId: input.idempotencyKey }, select: { id: true, deliveryState: true },
    })
  } catch (error) {
    const rejected = error instanceof GmailApiError && error.status >= 400 && error.status < 500 && error.status !== 408
    const uncertain = dispatched && !rejected
    await settle(uncertain ? 'delivery_unknown' : 'failed')
    if (!dispatched) throw error
    throw new ConnectedMailError(uncertain ? 'DELIVERY_UNKNOWN' : 'DELIVERY_REJECTED')
  }
}
