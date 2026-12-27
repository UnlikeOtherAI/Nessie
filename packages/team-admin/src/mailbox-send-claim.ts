import type { Prisma, PrismaClient } from '@prisma/client'
import type { OutboundAttachment } from '@nessie/agent-mail'
import type { ClientsEmailReplyCoverage, ConnectedMailboxSendInput, SignatureInlineImage } from '@nessie/schemas'

import { findAgentChannelRole } from './comms-channel-responder.js'
import { commsEmailCoverageEqual, readCommsEmailCoverage } from './comms-email-coverage.js'
import { humanMayDispatchReply } from './comms-human-reply.js'
import type { CommsReplyAuthor } from './comms-reply-admission.js'
import { ConnectedMailError, type Actor } from './connected-mail-core.js'
import type { MailboxConnectionRow } from './mailbox-connection-endpoints.js'
import { holdsPrivateOutboxClaim, privateOutboxSource } from './outbox/private-email-senders.js'

/** What a mailbox send is, and the Clients admission it must hold at the send boundary. */

export class ClientsDispatchRequired extends ConnectedMailError {
  constructor() {
    super('CAPABILITY_UNSUPPORTED')
  }
}

export type MailboxSendActionInput = {
  clientRequestId: string
  connection: MailboxConnectionRow
  organizationId: string
  ownerUserId: string
  mail: ConnectedMailboxSendInput
  /**
   * Opt-in Undo Send window. Positive holds the sealed message for the worker;
   * absent or zero sends before returning. Ignored for a send whose permission
   * is a live callback (Clients, `authorizeDispatch`, a retained acceptance).
   */
  holdMs?: number
  /** The person holding the send, rechecked against a shared mailbox when it leaves. */
  holdActor?: Actor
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

export const requireCommsDispatchClaim = async (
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
  if (!claim) throw new ClientsDispatchRequired()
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
      if (source?.source !== 'mailbox' || source.accountId !== input.connection.id) return false
      if (claim.privateOutboxItemId) {
        if (!await holdsPrivateOutboxClaim(tx, claim.privateOutboxItemId, privateId,
          input.clientRequestId, input.ownerUserId)) return false
      } else if ((await tx.commsMessage.count({
        where: {
          clientRequestId: input.clientRequestId,
          conversationId: claim.conversationId,
          streamId: claim.streamId,
          replyToMessageId: { not: null },
          conversation: { awaitingFirstReply: false },
        },
      })) !== 1) {
        return false
      }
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
