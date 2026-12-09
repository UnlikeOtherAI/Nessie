import type { PrismaClient } from '@prisma/client'
import { normalizeAddress } from '@nessie/agent-mail'
import { GmailApiError, readGmailMessageThreadId } from '@nessie/comms-google'
import {
  commsAttachmentKindOfMime,
  pendingCommsAttachments,
  type ConnectedMailConversation,
} from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

import { loadUserGoogleCommsCredential } from './comms-account-selection.js'
import { hasPendingCommsAttachment, queueCommsAttachmentSync } from './comms-attachment-queue.js'
import { evaluateLocalContactEvidence, resolveContactIdentity } from './comms-contact-identity.js'
import { markCommsConnectionNeedsReauthorization } from './comms-credential-coordinator.js'
import { queueCommsCrmSuggestionReview } from './comms-crm-suggestion-queue.js'
import { queueCommsMessageScreening } from './comms-records.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import {
  ConnectedMailError,
  gmailFetch,
  listConnectedMailThreads,
  readConnectedMailConversation,
  type Actor,
  type ConnectedMailDeps,
} from './connected-mail.js'
import { recordOutboxDeliveryReport } from './outbox/delivery-report.js'
import { isPrivateOutboxBinding, privateOutboxSource } from './outbox/private-email-senders.js'

const MAX_BACKFILL_STREAMS = 25
const MAX_AWAITING_GMAIL_READS = 25
const MAIL_PAGE_SIZE = 50

const normalizeRfcId = (value: string | null | undefined): string | null => {
  const cleaned = value?.replace(/^<|>$/g, '').trim().toLowerCase()
  return cleaned ? cleaned : null
}

type TrackedStream = {
  id: string
  endpointId: string
  externalStreamId: string
  customerAddress: string
  identityId: string | null
  conversations: Array<{ conversationId: string; conversation: { awaitingFirstReply: boolean } }>
  messages: Array<{
    id: string
    providerMessageId: string | null
    rfcMessageId: string | null
    deliveryState: string | null
    clientRequestId: string | null
  }>
}

type SyncDeps = {
  encryptionSecret: ConnectedMailDeps['encryptionSecret']
  threadTokenSecret?: string
  fetchImpl?: ConnectedMailDeps['fetchImpl']
  listThreads?: typeof listConnectedMailThreads
  readThread?: typeof readConnectedMailConversation
  gmailThreadLookup?: (accessToken: string, lookup: {
    providerMessageId?: string | null
    rfcMessageId?: string | null
  }) => Promise<string | null>
}

export const syncPrivateOutboxEndpointReplies = async (
  prisma: PrismaClient,
  input: { endpointId: string; organizationId: string },
  deps: SyncDeps,
): Promise<{ importedThreads: number; importedMessages: number; createdIdentityIds: string[] }> => {
  const empty = { importedThreads: 0, importedMessages: 0, createdIdentityIds: [] as string[] }
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId, provider: 'email', status: 'active' },
  })
  if (!endpoint || !isPrivateOutboxBinding(endpoint.externalAccountId) || !endpoint.personalOwnerUserId) {
    return empty
  }
  const source = await privateOutboxSource(prisma, endpoint, endpoint.personalOwnerUserId).catch(() => null)
  if (!source) return empty
  const streams: TrackedStream[] = await prisma.commsStream.findMany({
    where: { endpointId: endpoint.id },
    include: {
      conversations: { select: { conversationId: true, conversation: { select: { awaitingFirstReply: true } } } },
      messages: {
        where: { kind: 'outbound' },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: 5,
        select: { id: true, providerMessageId: true, rfcMessageId: true, deliveryState: true, clientRequestId: true },
      },
    },
  })
  if (streams.length === 0) {
    await prisma.commsEndpoint.update({
      where: { id: endpoint.id },
      data: { lastSyncedAt: new Date(), lastReconciledAt: new Date(), syncHealthCode: 'healthy', lastSyncError: null },
    })
    return empty
  }

  const actor: Actor = {
    organizationId: endpoint.organizationId,
    teamId: endpoint.teamId,
    userId: endpoint.personalOwnerUserId,
  }
  const mailDeps: ConnectedMailDeps = {
    encryptionSecret: deps.encryptionSecret,
    ...(deps.threadTokenSecret ? { threadTokenSecret: deps.threadTokenSecret } : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    sharedGmailHistory: true,
  }
  const listThreads = deps.listThreads ?? listConnectedMailThreads
  const readThread = deps.readThread ?? readConnectedMailConversation
  const matches: Array<{ stream: TrackedStream; remote: ConnectedMailConversation }> = []

  const upgradeStreamThreadId = async (stream: TrackedStream, threadId: string): Promise<boolean> => {
    if (streams.some((other) => other.id !== stream.id && other.externalStreamId === threadId)) return false
    const updated = await prisma.commsStream.updateMany({
      where: { id: stream.id, endpointId: endpoint.id, externalStreamId: stream.externalStreamId },
      data: { externalStreamId: threadId },
    })
    if (updated.count === 1) stream.externalStreamId = threadId
    return updated.count === 1
  }

  if (source.source === 'gmail') {
    const outboundStreams = streams.filter((s) => s.externalStreamId.startsWith('outbound:')).slice(0, MAX_BACKFILL_STREAMS)
    if (outboundStreams.length > 0) {
      let accessToken: string | null = null
      if (!deps.gmailThreadLookup) {
        try {
          const cred = await loadUserGoogleCommsCredential(prisma, {
            organizationId: endpoint.organizationId,
            teamId: endpoint.teamId,
            userId: endpoint.personalOwnerUserId,
            connectionId: source.accountId,
            capabilityId: 'gmail.read',
            requiredScopes: getGoogleCapability('gmail.read').scopes,
            encryptionSecret: deps.encryptionSecret,
          })
          accessToken = cred.credential.accessToken
        } catch {
          accessToken = null
        }
      }
      for (const stream of outboundStreams) {
        const outbound = stream.messages.find((m) => m.providerMessageId || m.rfcMessageId)
        if (!outbound) continue
        try {
          let threadId: string | null = null
          if (deps.gmailThreadLookup) {
            threadId = await deps.gmailThreadLookup(accessToken ?? '', {
              providerMessageId: outbound.providerMessageId,
              rfcMessageId: outbound.rfcMessageId,
            })
          } else if (accessToken && outbound.providerMessageId) {
            threadId = await readGmailMessageThreadId(gmailFetch(mailDeps), accessToken, outbound.providerMessageId)
          } else if (outbound.rfcMessageId) {
            const cleaned = outbound.rfcMessageId.replace(/^<|>$/g, '').trim()
            if (cleaned) {
              const found = await listThreads(prisma, actor, {
                source: 'gmail', accountId: source.accountId, query: `rfc822msgid:${cleaned}`, pageSize: 5,
              }, mailDeps)
              if (found.items.length === 1) threadId = found.items[0]!.id
            }
          }
          if (threadId) await upgradeStreamThreadId(stream, threadId)
        } catch (error) {
          if (error instanceof GmailApiError && error.status === 401) {
            await markCommsConnectionNeedsReauthorization(prisma, source.accountId)
            throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
          }
          if (!(error instanceof GmailApiError && error.status === 404)) throw error
        }
      }
    }

    const byThreadId = new Map(
      streams.filter((s) => !s.externalStreamId.startsWith('outbound:')).map((s) => [s.externalStreamId, s]),
    )
    if (byThreadId.size > 0) {
      const candidateIds = new Set<string>()
      const inbox = await listThreads(prisma, actor, {
        source: 'gmail', accountId: source.accountId, folder: 'INBOX', pageSize: MAIL_PAGE_SIZE,
      }, mailDeps)
      for (const item of inbox.items) {
        if (byThreadId.has(item.id)) candidateIds.add(item.id)
      }
      let awaitingReads = 0
      for (const [threadId, stream] of byThreadId) {
        if (awaitingReads >= MAX_AWAITING_GMAIL_READS) break
        if (!candidateIds.has(threadId) && stream.conversations.some((c) => c.conversation.awaitingFirstReply)) {
          candidateIds.add(threadId)
          awaitingReads += 1
        }
      }
      for (const threadId of candidateIds) {
        const stream = byThreadId.get(threadId)
        if (!stream) continue
        try {
          const remote = await readThread(prisma, actor, {
            source: 'gmail', accountId: source.accountId, threadId,
          }, mailDeps)
          matches.push({ stream, remote })
        } catch (error) {
          if (error instanceof ConnectedMailError && error.code === 'NOT_FOUND') continue
          throw error
        }
      }
    }
  } else {
    const byThreadId = new Map(
      streams.filter((s) => !s.externalStreamId.startsWith('outbound:')).map((s) => [s.externalStreamId, s]),
    )
    const outboundByAddress = new Map<string, TrackedStream[]>()
    for (const stream of streams) {
      if (!stream.externalStreamId.startsWith('outbound:')) continue
      const addr = stream.customerAddress.trim().toLowerCase()
      const list = outboundByAddress.get(addr) ?? []
      list.push(stream)
      outboundByAddress.set(addr, list)
    }
    const inbox = await listThreads(prisma, actor, {
      source: 'mailbox', accountId: source.accountId, folder: 'INBOX', pageSize: MAIL_PAGE_SIZE,
    }, mailDeps)
    for (const item of inbox.items) {
      const fromAddr = normalizeAddress(item.from)
      const known = byThreadId.get(item.id)
      if (!known && (!fromAddr || !outboundByAddress.has(fromAddr))) continue
      const remote = await readThread(prisma, actor, {
        source: 'mailbox', accountId: source.accountId, threadId: item.id, folder: 'INBOX',
      }, mailDeps).catch((error: unknown) => {
        if (error instanceof ConnectedMailError && error.code === 'NOT_FOUND') return null
        throw error
      })
      if (!remote) continue
      if (known) {
        matches.push({ stream: known, remote })
        continue
      }
      const refs = new Set<string>()
      for (const message of remote.messages) {
        const sender = normalizeAddress(message.from)
        if (sender && sender !== endpoint.address.toLowerCase()) {
          const allRefs = [
            message.inReplyTo,
            ...(message.references ?? []),
            message.deliveryReport?.originalMessageId,
          ]
          for (const ref of allRefs) {
            const norm = normalizeRfcId(ref)
            if (norm) refs.add(norm)
          }
        }
      }
      const candidates = (outboundByAddress.get(fromAddr!) ?? []).filter((s) =>
        s.messages.some((m) => {
          const rfc = normalizeRfcId(m.rfcMessageId)
          return rfc !== null && refs.has(rfc)
        }))
      if (candidates.length === 1 && await upgradeStreamThreadId(candidates[0]!, remote.id)) {
        matches.push({ stream: candidates[0]!, remote })
      }
    }
  }

  let importedThreads = 0
  let importedMessages = 0
  const createdIdentityIds: string[] = []
  const ownerEmail = endpoint.address.trim().toLowerCase()

  for (const { stream, remote } of matches) {
    const conversationId = stream.conversations[0]?.conversationId
    if (!conversationId) continue
    let heardIdentity: { id: string; created: boolean; relabelled: boolean } | null = null
    const addedInThread = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
      await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
      if (!stream.identityId) {
        const customerMsg = remote.messages.find((m) => {
          const addr = normalizeAddress(m.from)
          return addr && addr !== ownerEmail && !m.automated && !m.deliveryReport
        })
        if (customerMsg?.from) {
          const seenAt = customerMsg.arrivedAt
            ? new Date(customerMsg.arrivedAt)
            : customerMsg.receivedAt ? new Date(customerMsg.receivedAt) : new Date()
          const resolved = await resolveContactIdentity(tx, {
            id: endpoint.id, organizationId: endpoint.organizationId,
            teamId: endpoint.teamId, externalAccountId: endpoint.externalAccountId,
          }, { provider: 'email', from: customerMsg.from }, seenAt)
          if (resolved) {
            heardIdentity = resolved
            await tx.commsStream.update({ where: { id: stream.id }, data: { identityId: resolved.id } })
          }
        }
      }

      let added = 0
      let addedEligibleInbound = 0
      let reconciled = false
      for (const message of remote.messages) {
        const fromAddr = normalizeAddress(message.from)
        const sentByOwner = source.source === 'gmail'
          ? message.providerSent === true || fromAddr === ownerEmail
          : fromAddr === ownerEmail
        const kind = sentByOwner ? 'outbound' : 'inbound'
        const suppressed = kind === 'inbound' && Boolean(message.automated || message.deliveryReport)
        const occurredAt = message.arrivedAt ? new Date(message.arrivedAt)
          : message.receivedAt ? new Date(message.receivedAt) : new Date()

        if (kind === 'outbound' && message.messageId) {
          const normId = normalizeRfcId(message.messageId)
          const rfcCandidates = normId ? [normId, `<${normId}>`, message.messageId] : [message.messageId]
          const matchingOutbound = await tx.commsMessage.findFirst({
            where: { conversationId, streamId: stream.id, kind: 'outbound', rfcMessageId: { in: rfcCandidates } },
            select: {
              id: true, clientRequestId: true, deliveryState: true, sendActionId: true, providerMessageId: true,
            },
          })
          if (matchingOutbound) {
            if (matchingOutbound.clientRequestId && matchingOutbound.deliveryState !== 'sent'
              && (message.providerSent === true || source.source === 'mailbox')) {
              await settleCommsReply(tx, {
                clientRequestId: matchingOutbound.clientRequestId,
                deliveryState: 'sent',
                sendActionId: matchingOutbound.sendActionId,
                rfcMessageId: message.messageId,
                providerMessageId: message.id,
              })
              reconciled = true
            } else if (!matchingOutbound.providerMessageId) {
              await tx.commsMessage.update({
                where: { id: matchingOutbound.id },
                data: { providerMessageId: message.id },
              })
            }
            continue
          }
        }

        const attachments = pendingCommsAttachments(
          message.attachments.map((a) => commsAttachmentKindOfMime(a.contentType)),
        )
        const created = await tx.commsMessage.createMany({
          data: [{
            conversationId,
            streamId: stream.id,
            providerMessageId: message.id,
            rfcMessageId: message.messageId,
            kind,
            ...(kind === 'inbound' ? {
              salesInboundKind: suppressed ? 'system' : 'customer',
              salesParticipant: fromAddr,
              salesTransportAt: occurredAt,
              salesInReplyTo: message.inReplyTo,
              salesReferences: message.references ?? [],
            } : {}),
            body: message.body,
            ccAddresses: message.cc,
            authorLabel: message.from,
            occurredAt,
            deliveryState: kind === 'outbound' ? 'sent' : null,
            ...(attachments.length > 0 ? { attachmentSummary: attachments } : {}),
          }],
          skipDuplicates: true,
        })
        if (created.count === 0) continue
        added += 1
        const stored = await tx.commsMessage.findUniqueOrThrow({
          where: { streamId_providerMessageId: { streamId: stream.id, providerMessageId: message.id } },
          select: { id: true },
        })
        if (!suppressed) await queueCommsCrmSuggestionReview(tx, stored.id)
        if (kind === 'inbound' && !suppressed) {
          await queueCommsMessageScreening(tx, stored.id)
          addedEligibleInbound += 1
        }
        if (kind === 'inbound' && message.deliveryReport && source.source === 'mailbox') {
          await recordOutboxDeliveryReport(tx, {
            connectionId: source.accountId, endpointId: endpoint.id,
            teamId: endpoint.teamId, report: message.deliveryReport,
          })
        }
        if (hasPendingCommsAttachment(attachments)) {
          await queueCommsAttachmentSync(tx, { messageId: stored.id, reason: 'arrival' })
        }
      }

      if (added > 0 || reconciled) {
        const [oldest, newest, current] = await Promise.all([
          tx.commsMessage.findFirst({
            where: { conversationId, kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
            orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: { occurredAt: true },
          }),
          tx.commsMessage.findFirst({
            where: { conversationId }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true },
          }),
          tx.commsConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { state: true } }),
        ])
        await tx.commsConversation.update({
          where: { id: conversationId },
          data: {
            revision: { increment: 1 },
            sendFenceRevision: { increment: 1 },
            latestMessageAt: newest?.occurredAt ?? null,
            oldestNeedsReplyAt: oldest?.occurredAt ?? null,
            ...(addedEligibleInbound > 0
              ? {
                  awaitingFirstReply: false,
                  ...(current.state !== 'needs_routing' ? { state: 'needs_reply', resolutionOutcome: null } : {}),
                }
              : {}),
          },
        })
      }
      return added
    })
    if (addedInThread > 0) importedThreads += 1
    importedMessages += addedInThread
    const identity = heardIdentity as { id: string; created: boolean; relabelled: boolean } | null
    if (identity?.created) createdIdentityIds.push(identity.id)
    if (identity && (identity.created || identity.relabelled)) {
      await evaluateLocalContactEvidence(prisma, identity.id).catch((error: unknown) => {
        console.warn('[comms] local contact evidence failed after private outbox sync', error)
      })
    }
  }

  await prisma.commsEndpoint.update({
    where: { id: endpoint.id },
    data: { lastSyncedAt: new Date(), lastReconciledAt: new Date(), syncHealthCode: 'healthy', lastSyncError: null },
  })
  return { importedThreads, importedMessages, createdIdentityIds }
}
