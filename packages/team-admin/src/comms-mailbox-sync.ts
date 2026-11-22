import { randomUUID } from 'node:crypto'
import { prepareCommsEndpointMonitor, sharedMailboxIsActive } from './comms-endpoint-monitor.js'
import { CommsSourceAuthorityError, type CommsSourceAuthorityDeps } from './comms-source-authority.js'

import { Prisma, type PrismaClient } from '@prisma/client'
import { commsAttachmentKindOfMime, pendingCommsAttachments, type CommsContactJobOrigin } from '@nessie/schemas'
import {
  evaluateLocalContactEvidence,
  resolveContactIdentity,
} from './comms-contact-identity.js'
import {
  listConnectedMailThreads,
  readConnectedMailConversation,
  ConnectedMailError,
} from './connected-mail.js'
import { isCommsMailboxForwardedCopy } from './comms-mailbox-routing.js'
import type { CommsAgentArrival } from './comms-meta-intake.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { hasPendingCommsAttachment, queueCommsAttachmentSync } from './comms-attachment-queue.js'
import { readCommsMailboxPages, type CommsMailboxSyncWindow } from './comms-mailbox-sync-window.js'
import { recordOutboxDeliveryReport } from './outbox/delivery-report.js'
import { recordNewsletterDeliveryReport } from './newsletter-send-bounce.js'
import { queueCommsCrmSuggestionReview } from './comms-crm-suggestion-queue.js'
import { queueCommsMessageScreening } from './comms-records.js'

export class CommsMailboxReadAuthorizationError extends Error {
  constructor() {
    super('COMMS_MONITOR_REAUTHORIZATION_REQUIRED')
  }
}

export class CommsMailboxReadUnavailableError extends Error {
  constructor() {
    super('COMMS_MONITOR_AUTHORIZATION_UNAVAILABLE')
  }
}

export class CommsMailboxSyncInProgressError extends Error {
  constructor() {
    super('COMMS_ENDPOINT_SYNC_IN_PROGRESS')
  }
}

export class CommsMailboxSyncClaimLostError extends Error {
  constructor() {
    super('COMMS_ENDPOINT_SYNC_CLAIM_LOST')
  }
}

const SYNC_LEASE_MS = 10 * 60 * 1000

type MailDeps = {
  sourceAuthority?: CommsSourceAuthorityDeps
  encryptionSecret: Parameters<typeof listConnectedMailThreads>[3]['encryptionSecret']
  threadTokenSecret?: string
  listThreads?: typeof listConnectedMailThreads
  readThread?: typeof readConnectedMailConversation
  onEligibleInbound?: (tx: Prisma.TransactionClient, arrival: CommsAgentArrival) => Promise<void>
  authorizeRead: () => Promise<'allowed' | 'denied' | 'unavailable'>
  /**
   * What a new sender name's projection needs (contact-identities/
   * suggestions.md §6.2), from a caller that has it: its embedding model and
   * the origin of a sync a person started. A sweep has neither.
   */
  contactNames?: { embeddingModel: string | null; origin?: CommsContactJobOrigin | undefined }
}

const assertReadAuthorized = async (deps: MailDeps): Promise<void> => {
  const decision = await deps.authorizeRead()
  if (decision === 'denied') throw new CommsMailboxReadAuthorizationError()
  if (decision === 'unavailable') throw new CommsMailboxReadUnavailableError()
}

/**
 * Import one bounded live page from an explicitly enrolled shared mailbox.
 * Provider reads finish before a database transaction; each thread is then
 * claimed under an endpoint advisory lock so concurrent refreshes cannot
 * create two operational conversations for one stream.
 */
export const syncCommsMailboxEndpoint = async (
  prisma: PrismaClient,
  input: {
    endpointId: string
    organizationId: string
    actorUserId: string
    history: boolean
    monitorOnly: boolean
    reconcile?: boolean
  } & CommsMailboxSyncWindow,
  deps: MailDeps,
) => {
  const include = {
    mailboxConnection: true,
    gmailConnection: { select: { id: true, teamId: true, ownerUserId: true, providerAccountId: true, status: true } },
  } as const
  const enrolled = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId, provider: 'email' },
    include,
  })
  if (!enrolled) throw new Error('COMMS_ENDPOINT_NOT_AVAILABLE')
  const google = enrolled.gmailConnection
  const accountId = google?.id ?? enrolled.mailboxConnectionId
  if (!accountId || (!google && !enrolled.mailboxConnection?.teamId)) throw new Error('COMMS_ENDPOINT_NOT_AVAILABLE')
  if (google && input.folder) throw new Error('COMMS_ENDPOINT_NOT_AVAILABLE')
  const source = google ? 'gmail' : 'mailbox'
  const binding = google ? { gmailConnectionId: accountId, gmailProviderAccountId: google.providerAccountId }
    : { mailboxConnectionId: accountId }
  let endpoint = enrolled
  const actor = {
    organizationId: input.organizationId, teamId: enrolled.teamId, userId: google?.ownerUserId ?? input.actorUserId,
  }
  const claimId = randomUUID()
  const claimTime = new Date()
  const claim = await prisma.commsEndpoint.updateMany({
    where: {
      id: endpoint.id,
      status: { in: ['read_only', 'active'] },
      ...binding,
      OR: [{ syncClaimId: null }, { syncLeaseUntil: { lt: claimTime } }],
    },
    data: {
      ...(input.reconcile ? { lastReconciledAt: claimTime } : {}),
      syncClaimId: claimId,
      syncLeaseUntil: new Date(claimTime.getTime() + SYNC_LEASE_MS),
      ...(input.monitorOnly || endpoint.monitorUserId === input.actorUserId
        ? { lastSyncAttemptAt: claimTime } : {}),
    },
  })
  if (claim.count !== 1) throw new CommsMailboxSyncInProgressError()
  const renewClaim = async (): Promise<void> => {
    const now = new Date()
    const renewed = await prisma.commsEndpoint.updateMany({
      where: {
        id: endpoint.id,
        syncClaimId: claimId,
        syncLeaseUntil: { gt: now },
        status: { in: ['read_only', 'active'] },
        ...binding,
        grants: { some: { userId: input.actorUserId, role: 'manager' } },
        ...(input.monitorOnly ? { monitorUserId: input.actorUserId } : {}),
      },
      data: { syncLeaseUntil: new Date(now.getTime() + SYNC_LEASE_MS) },
    })
    if (renewed.count !== 1) throw new CommsMailboxSyncClaimLostError()
  }
  let consumeGoogleMonitor: Awaited<ReturnType<typeof prepareCommsEndpointMonitor>> | undefined
  const assertGoogleMonitor = async (tx: Prisma.TransactionClient) => {
    if (!consumeGoogleMonitor) return
    const decision = await consumeGoogleMonitor(tx)
    if (decision === 'denied') throw new CommsMailboxReadAuthorizationError()
    if (decision === 'unavailable') throw new CommsMailboxReadUnavailableError()
  }
  const assertAuthorized = async (): Promise<void> => {
    await assertReadAuthorized(deps)
    await assertGoogleMonitor(prisma)
    await renewClaim()
  }
  const mailDeps = {
    ...deps,
    sharedGmailHistory: Boolean(google),
    authorizeSharedMailboxRead: async () => {
      await assertAuthorized()
      return true
    },
  }
  try {
    if (google) consumeGoogleMonitor = await prepareCommsEndpointMonitor(prisma, endpoint.id, deps.sourceAuthority ?? {})
    const claimedEndpoint = await prisma.commsEndpoint.findFirst({ where: { id: endpoint.id, ...binding }, include })
    if (!claimedEndpoint) throw new CommsMailboxSyncClaimLostError()
    endpoint = claimedEndpoint
    if (!sharedMailboxIsActive(endpoint)) throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    await assertAuthorized()
    const { page, pages, liveCursor } = await readCommsMailboxPages(prisma, actor,
      { ...input, accountId, source }, endpoint, mailDeps, assertAuthorized)
    let importedMessages = 0
    let historyTruncated = endpoint.historyTruncated
    // Identities this sync created, for the provider evidence a caller with a
    // CRM reader evaluates once the sync is done.
    const createdIdentityIds: string[] = []
    for (const summary of pages.flatMap((current) => current.items)) {
      await assertAuthorized()
      const remote = await (deps.readThread ?? readConnectedMailConversation)(prisma, actor, {
        source,
        accountId,
        threadId: summary.id,
        ...(input.folder ? { folder: input.folder, uidRange: input.uidRange } : {}),
      }, mailDeps)
      if (remote.messages.length === 0) continue
      if (remote.earlierMessagesMayExist) historyTruncated = true
      await assertAuthorized()
      let heardIdentity: { id: string; created: boolean; relabelled: boolean } | null = null
      importedMessages += await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
        await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${endpoint.id}::uuid FOR UPDATE`
        const claimCurrent = await tx.commsEndpoint.findFirst({
          where: { id: endpoint.id, syncClaimId: claimId,
            syncLeaseUntil: { gt: new Date() } },
          select: { id: true },
        })
        if (!claimCurrent) throw new CommsMailboxSyncClaimLostError()
        const current = await tx.commsEndpoint.findFirst({
          where: {
            id: endpoint.id,
            ...(input.monitorOnly ? { monitorUserId: input.actorUserId } : {}),
            status: { in: ['read_only', 'active'] },
            ...binding,
            grants: { some: { userId: input.actorUserId, role: 'manager' } },
          },
          select: { id: true },
        })
        if (!current) throw new CommsMailboxReadAuthorizationError()
        await assertGoogleMonitor(tx)
        let stream = await tx.commsStream.findUnique({
          where: { endpointId_externalStreamId: {
            endpointId: endpoint.id, externalStreamId: remote.id,
          } },
          include: { conversations: true },
        })
        if (!stream) {
          // A first outgoing email has no IMAP thread token yet. Its customer's
          // reply supplies the RFC parent; bind that exact original stream once.
          const proofs = remote.messages.filter(message => message.from && message.from.toLowerCase() !==
            endpoint.address.toLowerCase()).flatMap(message =>
            message.deliveryReport?.originalMessageId && message.deliveryReport.finalRecipient
              ? [{ reference: message.deliveryReport.originalMessageId,
                sender: message.deliveryReport.finalRecipient.trim().toLowerCase() }]
              : (message.inReplyTo ? [message.inReplyTo] : message.references ?? [])
                .map(reference => ({ reference, sender: message.from!.trim().toLowerCase() })))
          const started = proofs.length ? await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            SELECT DISTINCT s.id FROM jsonb_to_recordset(${JSON.stringify(proofs)}::jsonb)
              AS proof(reference text, sender text)
            JOIN comms_messages m ON m.rfc_message_id = proof.reference AND m.kind = 'outbound'
            JOIN comms_streams s ON s.id = m.stream_id
            WHERE s.endpoint_id = ${endpoint.id}::uuid AND s.external_stream_id LIKE 'outbound:%'
              AND sales_addressed(m, proof.sender)
            LIMIT 2`) : []
          if (started.length === 1) stream = await tx.commsStream.update({ where: { id: started[0]!.id },
            data: { externalStreamId: remote.id, providerFolderId: input.folder ?? 'INBOX',
              mailAutomationExcluded: input.automationExcluded ?? false }, include: { conversations: true } })
        }
        if (!stream) {
          const systemThread = remote.messages.length > 0 && remote.messages.every(message =>
            message.automated || Boolean(message.deliveryReport))
          const firstInbound = remote.messages.find((message) => google ? message.providerSent === false
            : message.from?.toLowerCase() !== endpoint.address.toLowerCase(),
          )
          const customerAddress = firstInbound?.from
            ?? remote.messages[0]?.to.find((address) =>
              address.toLowerCase() !== endpoint.address.toLowerCase(),
            ) ?? 'Unknown sender'
          // The channel identity the customer wrote from, created with its
          // contact on first sight (contact-identities/identity-model.md §2).
          // 'Unknown sender' has no address and so no identity.
          const identity = endpoint.grantRequired ? null : await resolveContactIdentity(tx, {
            id: endpoint.id,
            organizationId: input.organizationId,
            teamId: endpoint.teamId,
            externalAccountId: endpoint.externalAccountId,
          }, { provider: 'email', from: customerAddress }, firstInbound?.receivedAt
            ? new Date(firstInbound.receivedAt) : new Date(), deps.contactNames)
          heardIdentity = identity
          stream = await tx.commsStream.create({
            data: {
              endpointId: endpoint.id,
              externalStreamId: remote.id,
              providerFolderId: input.folder ?? 'INBOX',
              mailAutomationExcluded: input.automationExcluded ?? false,
              customerAddress,
              identityId: identity?.id ?? null,
              subject: remote.messages[0]?.subject ?? summary.subject,
              conversations: { create: {
                conversation: { create: {
                  organizationId: input.organizationId,
                  topic: remote.messages[0]?.subject || summary.subject || 'Email conversation',
                  state: 'resolved', awaitingFirstReply: systemThread,
                } },
              } },
            },
            include: { conversations: true },
          })
        }
        const conversationId = stream.conversations[0]?.conversationId
        if (!conversationId) throw new Error('COMMS_STREAM_WITHOUT_CONVERSATION')
        await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
        let added = 0
        let addedEligibleInbound = 0
        let latestEligibleId: string | null = null
        let reconciled = false
        for (const message of remote.messages) {
          const occurredAt = message.arrivedAt ? new Date(message.arrivedAt)
            : message.receivedAt ? new Date(message.receivedAt) : new Date()
          const sentByMailbox = google ? message.providerSent === true
            : message.from?.toLowerCase() === endpoint.address.toLowerCase()
          const kind = sentByMailbox ? 'outbound' : 'inbound'
          const suppressed = kind === 'inbound' && (message.automated || Boolean(message.deliveryReport)
            || await isCommsMailboxForwardedCopy(tx, endpoint, message))
          const imported = input.history || !message.arrivedAt
            || occurredAt < (endpoint.senderActivatedAt ?? endpoint.createdAt)
          const knownOutbound = kind === 'outbound' && message.messageId
            ? await tx.commsMessage.findFirst({
              where: {
                conversationId, streamId: stream.id,
                rfcMessageId: message.messageId,
                kind: 'outbound',
              },
            }) : null
          const action = !google && kind === 'outbound' && message.messageId
            ? await tx.mailboxSendAction.findFirst({
              where: { connectionId: accountId, messageId: message.messageId },
              select: { id: true, clientRequestId: true, state: true },
            }) : null
          const pendingOutbound = !knownOutbound && action
            ? await tx.commsMessage.findUnique({
              where: { clientRequestId: action.clientRequestId },
            }) : null
          const matchingOutbound = knownOutbound
            ?? (pendingOutbound?.conversationId === conversationId
              && pendingOutbound.streamId === stream.id ? pendingOutbound : null)
          if (matchingOutbound) {
            const key = matchingOutbound.clientRequestId
            const outbox = key && matchingOutbound.deliveryState !== 'sent'
              ? await tx.outboxItem.findUnique({ where: { sendKey: key }, select: { id: true } }) : null
            // From and Message-ID on a received copy cannot establish provider acceptance.
            if (key && matchingOutbound.deliveryState !== 'sent' && (message.providerSent === true || !outbox ||
              (action?.state === 'sent' && action.clientRequestId === key))) {
              await settleCommsReply(tx, {
                clientRequestId: key,
                deliveryState: 'sent',
                sendActionId: action?.id ?? matchingOutbound.sendActionId,
                rfcMessageId: message.messageId,
                providerMessageId: message.id,
              })
              if (action) {
                await tx.mailboxSendAction.updateMany({
                  where: { id: action.id, state: { not: 'sent' } },
                  data: { state: 'sent', sentAt: new Date(), claimedAt: null },
                })
              }
              reconciled = true
            }
            if (!matchingOutbound.clientRequestId
              && JSON.stringify(matchingOutbound.ccAddresses) !== JSON.stringify(message.cc)) {
              await tx.commsMessage.update({ where: { id: matchingOutbound.id },
                data: { ccAddresses: message.cc } })
              if (!endpoint.grantRequired && !imported && !suppressed) await queueCommsCrmSuggestionReview(tx,
                matchingOutbound.id, `cc:${message.id}`)
            }
            continue
          }
          // Every MIME part that is not the text, inline images included; the
          // sync job reads their bytes from the mailbox by the message's UID.
          const attachments = pendingCommsAttachments(message.attachments.map((attachment) =>
            commsAttachmentKindOfMime(attachment.contentType)))
          const inboundFacts = kind === 'inbound' ? {
            salesInboundKind: suppressed ? 'system' : 'customer',
            salesParticipant: message.from?.trim().toLowerCase() ?? null,
            salesTransportAt: message.arrivedAt ? new Date(message.arrivedAt) : null,
            salesInReplyTo: message.inReplyTo,
            salesReferences: message.references ?? [],
          } : null
          const result = await tx.commsMessage.createMany({
            data: [{
              conversationId,
              streamId: stream.id,
              providerMessageId: message.id,
              rfcMessageId: message.messageId,
              kind,
              ...inboundFacts,
              body: message.body,
              ccAddresses: message.cc,
              authorLabel: message.from,
              occurredAt,
              importedAt: imported ? new Date() : null,
              noReplyNeededAt: suppressed ? new Date() : null,
              deliveryState: kind === 'outbound' ? 'sent' : null,
              ...(attachments.length > 0 ? { attachmentSummary: attachments } : {}),
            }],
            skipDuplicates: true,
          })
          if (result.count === 0) {
            // A verified re-read can qualify a pre-migration message. Never infer
            // its original type from a later human disposition in the database.
            if (inboundFacts) await tx.commsMessage.updateMany({
              where: { conversationId, streamId: stream.id, kind: 'inbound', providerMessageId: message.id,
                rfcMessageId: message.messageId, salesInboundKind: null, providerDeletedAt: null },
              data: inboundFacts,
            })
            continue
          }
          added += 1
          const newMessage = await tx.commsMessage.findUniqueOrThrow({
            where: { streamId_providerMessageId: { streamId: stream.id, providerMessageId: message.id } },
            select: { id: true },
          })
          if (!endpoint.grantRequired && !imported && !suppressed) {
            await queueCommsCrmSuggestionReview(tx, newMessage.id)
          }
          if (kind === 'inbound' && !imported && !suppressed) await queueCommsMessageScreening(tx, newMessage.id)
          // A newsletter that came back is settled on its recipient, once: here,
          // where the notification is first stored (docs/standards/newsletter.md).
          if (kind === 'inbound' && message.deliveryReport) {
            await recordOutboxDeliveryReport(tx, { connectionId: accountId, endpointId: endpoint.id,
              teamId: endpoint.teamId, report: message.deliveryReport })
            if (!endpoint.grantRequired) await recordNewsletterDeliveryReport(tx, {
              organizationId: input.organizationId, report: message.deliveryReport, teamId: endpoint.teamId,
            })
          }
          if (hasPendingCommsAttachment(attachments)) {
            const storedMessage = await tx.commsMessage.findUniqueOrThrow({
              where: { streamId_providerMessageId: { streamId: stream.id, providerMessageId: message.id } },
              select: { id: true },
            })
            await queueCommsAttachmentSync(tx, { messageId: storedMessage.id, reason: 'arrival' })
          }
          if (kind === 'inbound' && !imported && !suppressed) addedEligibleInbound += 1
          if (kind === 'inbound' && !imported && !suppressed && message.messageId) {
            latestEligibleId = (await tx.commsMessage.findUniqueOrThrow({
              where: { streamId_providerMessageId: { streamId: stream.id, providerMessageId: message.id } },
              select: { id: true },
            })).id
          }
        }
        if (added > 0 || reconciled) {
          const [oldest, newest, current] = await Promise.all([
            tx.commsMessage.findFirst({
              where: {
                conversationId,
                kind: 'inbound',
                importedAt: null,
                repliedAt: null,
                noReplyNeededAt: null,
              },
              orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
              select: { occurredAt: true },
            }),
            tx.commsMessage.findFirst({
              where: { conversationId },
              orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
              select: { occurredAt: true },
            }),
            tx.commsConversation.findUniqueOrThrow({
              where: { id: conversationId },
              select: { state: true },
            }),
          ])
          await tx.commsConversation.update({
            where: { id: conversationId },
            data: {
              revision: { increment: 1 },
              sendFenceRevision: { increment: 1 },
              latestMessageAt: newest?.occurredAt ?? null,
              oldestNeedsReplyAt: oldest?.occurredAt ?? null,
              ...(current.state !== 'needs_routing' && addedEligibleInbound > 0
                ? { state: 'needs_reply', resolutionOutcome: null } : {}),
            },
          })
        }
        if (latestEligibleId) await deps.onEligibleInbound?.(tx, {
          organizationId: input.organizationId, endpointId: endpoint.id, conversationId,
          streamId: stream.id, messageId: latestEligibleId,
        })
        return added
      })
      // Assigned inside the transaction callback, which control flow cannot see.
      const heard = heardIdentity as { id: string; created: boolean; relabelled: boolean } | null
      if (heard?.created) createdIdentityIds.push(heard.id)
      if (heard && (heard.created || heard.relabelled)) {
        // Suggestions are a convenience: a failure here must not fail the
        // import the transaction above already committed.
        await evaluateLocalContactEvidence(prisma, heard.id).catch((error: unknown) => {
          console.warn('[comms] local contact evidence failed after intake', error)
        })
      }
    }
    await assertAuthorized()
    const complete = !historyTruncated && (input.history ? !page.nextCursor : !liveCursor)
    const healthOwner = endpoint.monitorUserId === input.actorUserId
    const saved = await prisma.commsEndpoint.updateMany({
      where: {
        id: endpoint.id,
        syncClaimId: claimId,
        syncLeaseUntil: { gt: new Date() },
        status: { in: ['read_only', 'active'] },
        ...binding,
        grants: { some: { userId: input.actorUserId, role: 'manager' } },
        ...(healthOwner ? { monitorUserId: input.actorUserId } : {}),
      },
      data: {
        syncClaimId: null,
        syncLeaseUntil: null,
        ...(!input.folder && !input.history && !liveCursor ? { lastSyncedAt: new Date() } : {}),
        ...(healthOwner ? {
          lastSyncError: null,
          syncHealthCode: input.history ? endpoint.syncHealthCode
            : liveCursor ? 'catching_up' as const : 'healthy' as const,
        } : {}),
        ...(!input.folder && !input.history ? { liveCursor: liveCursor ?? null } : {}),
        ...(!input.folder ? { historyTruncated,
          ...(historyTruncated ? { historyCompleteAt: null } : complete ? { historyCompleteAt: new Date() } : {}),
        } : {}),
        ...(input.history ? {
          historyCursor: page.nextCursor ?? null,
          historyCompleteAt: page.nextCursor || historyTruncated ? null : new Date(),
        } : {}),
      },
    })
    if (saved.count !== 1) throw new CommsMailboxSyncClaimLostError()
    return {
      importedThreads: pages.reduce((total, current) => total + current.items.length, 0),
      importedMessages,
      historyComplete: !historyTruncated && (complete || endpoint.historyCompleteAt !== null),
      historyTruncated,
      nextCursor: input.history ? page.nextCursor : liveCursor,
      continuationNeeded: !input.history && Boolean(liveCursor),
      createdIdentityIds,
    }
  } catch (error) {
    // A shared Gmail's owner who lost the team is refused before any read: the same state as a refused monitor.
    const health = error instanceof CommsMailboxReadAuthorizationError
      || (error instanceof CommsSourceAuthorityError && error.status === 'denied') ? 'monitor_needs_reauthorization'
      : error instanceof ConnectedMailError && error.code === 'NEEDS_REAUTHORIZATION'
        ? 'provider_needs_reauthorization' : 'temporarily_unavailable'
    const healthOwner = endpoint.monitorUserId === input.actorUserId
      && !(error instanceof CommsMailboxSyncClaimLostError)
    const released = await prisma.commsEndpoint.updateMany({
      where: {
        id: endpoint.id,
        syncClaimId: claimId,
        ...(healthOwner ? { monitorUserId: input.actorUserId } : {}),
      },
      data: {
        syncClaimId: null,
        syncLeaseUntil: null,
        ...(healthOwner ? {
          syncHealthCode: health,
          lastSyncError: health === 'monitor_needs_reauthorization'
            ? 'The named monitor must reconnect or be replaced.'
            : health === 'provider_needs_reauthorization'
              ? 'Reconnect the shared mailbox.' : 'Mailbox refresh is temporarily unavailable.',
        } : {}),
      },
    })
    if (released.count === 0 && healthOwner) {
      await prisma.commsEndpoint.updateMany({
        where: { id: endpoint.id, syncClaimId: claimId },
        data: { syncClaimId: null, syncLeaseUntil: null },
      })
    }
    throw error
  }
}
