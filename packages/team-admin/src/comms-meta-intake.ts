import { Prisma, type PrismaClient } from '@prisma/client'
import type { MetaInboundEvent, MetaProvider } from '@nessie/comms-meta'
import {
  CommsStoredAttachmentsSchema,
  pendingCommsAttachments,
  type CommsAttachmentKind,
  type CommsStoredAttachment,
} from '@nessie/schemas'
import { z } from 'zod'

import { hasPendingCommsAttachment, queueCommsAttachmentSync } from './comms-attachment-queue.js'
import { settleCommsReply } from './comms-reply-settlement.js'

/*
 * Facebook and Instagram messages into Clients
 * (docs/plans/2026-09-28-comms/meta-channels.md §8). Every decision here is
 * structural — an event's kind, its ids and its time. What a message says is
 * never read, except that an echo of a send still in flight is recognised by
 * carrying exactly the text that send carried.
 */

/** What a customer's new live message hands to whoever wakes an agent for it. */
export type CommsAgentArrival = {
  organizationId: string
  endpointId: string
  conversationId: string
  streamId: string
  messageId: string
}

export type CommsMetaIntakeInput = {
  endpointId: string
  events: readonly MetaInboundEvent[]
  mode: 'live' | 'history'
  /** Looks a new customer's name up. Absent in tests and history. */
  lookupCustomer?: (customerId: string) => Promise<string | null>
  /** Runs inside the transaction that stored an eligible message. */
  onEligibleInbound?: (tx: Prisma.TransactionClient, arrival: CommsAgentArrival) => Promise<void>
  now?: Date
}

/** What an attachment is called where its bytes are not shown: a topic, an agent's transcript. */
export const COMMS_ATTACHMENT_LABELS: Readonly<Record<CommsAttachmentKind, string>> = {
  image: 'Photo',
  video: 'Video',
  audio: 'Voice message',
  file: 'File',
  sticker: 'Sticker',
  share: 'Shared post',
  story_mention: 'Story mention',
  story_reply: 'Story reply',
  reel: 'Reel',
  unsupported: 'Attachment',
}

const TOPIC_LIMIT = 80
const PROFILE_RECHECK_MS = 24 * 60 * 60 * 1000
/** An outside send's echo waits this long before its files are fetched, so a racing Nessie send settles first. */
const ECHO_FILES_DELAY_MS = 2 * 60 * 1000
const SendKeySchema = z.string().uuid()

const topicOf = (provider: MetaProvider, event: MetaInboundEvent): string => {
  const line = event.text.split(/\r?\n/).map((part) => part.trim()).find((part) => part.length > 0)
  if (line) return [...line].slice(0, TOPIC_LIMIT).join('')
  const attachment = event.attachments[0]
  if (attachment) return COMMS_ATTACHMENT_LABELS[attachment]
  return provider === 'facebook' ? 'Facebook conversation' : 'Instagram conversation'
}

/** The entries a new row is stored with; its fetchable files wait for the sync job. */
const attachmentsOf = (event: MetaInboundEvent): CommsStoredAttachment[] =>
  CommsStoredAttachmentsSchema.parse(pendingCommsAttachments(event.attachments))

const summaryOf = (entries: CommsStoredAttachment[]) =>
  entries.length === 0 ? {} : { attachmentSummary: entries }

type Endpoint = {
  id: string; organizationId: string; provider: MetaProvider; label: string
}

type CustomerName = { looked: boolean; name: string | null }

/** The customer's name, looked up outside any transaction and at most once a day. */
const customerNameFor = async (
  prisma: PrismaClient,
  input: CommsMetaIntakeInput,
  customerId: string,
  now: Date,
): Promise<CustomerName> => {
  if (!input.lookupCustomer) return { looked: false, name: null }
  const stream = await prisma.commsStream.findUnique({
    where: { endpointId_externalStreamId: { endpointId: input.endpointId, externalStreamId: customerId } },
    select: { customerDisplayName: true, customerProfileCheckedAt: true },
  })
  if (stream?.customerDisplayName) return { looked: false, name: null }
  if (stream?.customerProfileCheckedAt
    && now.getTime() - stream.customerProfileCheckedAt.getTime() < PROFILE_RECHECK_MS) {
    return { looked: false, name: null }
  }
  try {
    return { looked: true, name: await input.lookupCustomer(customerId) }
  } catch {
    // A failed lookup leaves the name empty; the Inbox says "Facebook customer".
    return { looked: true, name: null }
  }
}

type Stream = { id: string; sendClaimId: string | null; customerDisplayName: string | null; conversationId: string }

const openStream = async (
  tx: Prisma.TransactionClient,
  endpoint: Endpoint,
  context: { customerId: string; first: MetaInboundEvent; name: CustomerName; now: Date },
): Promise<Stream> => {
  const select = {
    id: true, sendClaimId: true, customerDisplayName: true,
    conversations: { select: { conversationId: true }, take: 1 },
  } as const
  const existing = await tx.commsStream.findUnique({
    where: { endpointId_externalStreamId: { endpointId: endpoint.id, externalStreamId: context.customerId } },
    select,
  })
  const profile = context.name.looked
    ? {
      customerProfileCheckedAt: context.now,
      ...(context.name.name ? { customerDisplayName: context.name.name } : {}),
    }
    : {}
  const stream = existing
    ? (context.name.looked
      ? await tx.commsStream.update({ where: { id: existing.id }, data: profile, select })
      : existing)
    : await tx.commsStream.create({
      data: {
        endpointId: endpoint.id,
        externalStreamId: context.customerId,
        // A reply is addressed to the customer's scoped id, so it is the address.
        customerAddress: context.customerId,
        subject: null,
        ...profile,
        conversations: { create: { conversation: { create: {
          organizationId: endpoint.organizationId,
          topic: topicOf(endpoint.provider, context.first),
          state: 'resolved',
        } } } },
      },
      select,
    })
  const conversationId = stream.conversations[0]?.conversationId
  if (!conversationId) throw new Error('COMMS_STREAM_WITHOUT_CONVERSATION')
  return {
    id: stream.id,
    sendClaimId: stream.sendClaimId,
    customerDisplayName: stream.customerDisplayName,
    conversationId,
  }
}

/**
 * The Nessie send an echo reports, if any: by Meta's message id, by the send
 * key a Messenger send carries back as `metadata`, or — for Instagram, whose
 * echoes carry no metadata — the stream's one in-flight or uncertain send with
 * exactly this text.
 */
const matchOutbound = async (
  tx: Prisma.TransactionClient,
  stream: Stream,
  event: MetaInboundEvent,
) => {
  const select = { id: true, kind: true, streamId: true, clientRequestId: true, deliveryState: true } as const
  const byMid = await tx.commsMessage.findFirst({
    where: { streamId: stream.id, providerMessageId: event.messageId }, select,
  })
  if (byMid) return byMid
  const key = SendKeySchema.safeParse(event.metadata)
  if (key.success) {
    const byKey = await tx.commsMessage.findUnique({ where: { clientRequestId: key.data }, select })
    if (byKey?.streamId === stream.id && byKey.kind === 'outbound') return byKey
  }
  if (!stream.sendClaimId) return null
  return tx.commsMessage.findFirst({
    where: {
      streamId: stream.id,
      clientRequestId: stream.sendClaimId,
      kind: 'outbound',
      providerMessageId: null,
      deliveryState: { in: ['dispatching', 'delivery_unknown'] },
      body: event.text,
    },
    select,
  })
}

type Outcome = { stored: number; reconciled: number }

const importCustomer = async (
  tx: Prisma.TransactionClient,
  input: CommsMetaIntakeInput,
  endpoint: Endpoint,
  context: { customerId: string; events: MetaInboundEvent[]; name: CustomerName; now: Date },
): Promise<Outcome> => {
  const first = context.events.find((event) => event.kind !== 'unsent')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
  const known = await tx.commsStream.findUnique({
    where: { endpointId_externalStreamId: { endpointId: endpoint.id, externalStreamId: context.customerId } },
    select: { id: true },
  })
  // An unsend of a message never stored has nothing to change.
  if (!known && !first) return { stored: 0, reconciled: 0 }
  const stream = await openStream(tx, endpoint, { ...context, first: first ?? context.events[0]! })
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${stream.conversationId}::uuid FOR UPDATE`
  const history = input.mode === 'history'
  const base = { conversationId: stream.conversationId, streamId: stream.id }
  let stored = 0
  let settled = 0
  let unsent = 0
  let latestInbound: string | null = null
  const storedId = async (event: MetaInboundEvent): Promise<string> => (await tx.commsMessage.findUniqueOrThrow({
    where: { streamId_providerMessageId: { streamId: stream.id, providerMessageId: event.messageId } },
    select: { id: true },
  })).id
  for (const event of context.events) {
    const occurredAt = new Date(event.occurredAt)
    if (event.kind === 'message') {
      const attachments = attachmentsOf(event)
      const created = await tx.commsMessage.createMany({
        data: [{
          ...base, providerMessageId: event.messageId, kind: 'inbound', body: event.text,
          authorLabel: stream.customerDisplayName, occurredAt,
          importedAt: history ? context.now : null, ...summaryOf(attachments),
        }],
        skipDuplicates: true,
      })
      if (created.count === 0) continue
      stored += 1
      const pending = hasPendingCommsAttachment(attachments)
      if (!history || pending) {
        const id = await storedId(event)
        if (!history) latestInbound = id
        if (pending) {
          await queueCommsAttachmentSync(tx, { messageId: id, reason: 'arrival', sources: event.attachmentUrls })
        }
      }
    } else if (event.kind === 'echo') {
      const match = await matchOutbound(tx, stream, event)
      if (match) {
        if (match.clientRequestId && match.deliveryState !== 'sent') {
          await settleCommsReply(tx, {
            clientRequestId: match.clientRequestId, deliveryState: 'sent', providerMessageId: event.messageId,
          })
          settled += 1
        }
        continue
      }
      // Sent from Meta Business Suite, the phone app or another tool.
      const attachments = attachmentsOf(event)
      const created = await tx.commsMessage.createMany({
        data: [{
          ...base, providerMessageId: event.messageId, kind: 'outbound', body: event.text,
          authorLabel: endpoint.label, occurredAt, deliveryState: 'sent',
          importedAt: history ? context.now : null, ...summaryOf(attachments),
        }],
        skipDuplicates: true,
      })
      stored += created.count
      if (created.count > 0 && hasPendingCommsAttachment(attachments)) {
        await queueCommsAttachmentSync(tx, {
          messageId: await storedId(event), reason: 'arrival', sources: event.attachmentUrls,
          delayMs: ECHO_FILES_DELAY_MS,
        })
      }
    } else {
      const target = await tx.commsMessage.findFirst({
        where: { ...base, providerMessageId: event.messageId, kind: 'inbound', providerDeletedAt: null },
        select: { id: true, attachmentSummary: true },
      })
      if (!target) continue
      await tx.commsMessage.update({
        where: { id: target.id },
        data: {
          body: '', attachmentSummary: Prisma.DbNull, providerDeletedAt: occurredAt,
          // A message that no longer exists is owed no reply.
          noReplyNeededAt: context.now,
        },
      })
      // What the customer took back is not kept: its stored files are freed.
      if (target.attachmentSummary !== null) {
        await queueCommsAttachmentSync(tx, { messageId: target.id, reason: 'unsent' })
      }
      unsent += 1
    }
  }
  const reconciled = settled + unsent
  // A settled echo already recomputed the conversation inside settlement.
  if (stored === 0 && unsent === 0) return { stored, reconciled }
  const [oldest, newest, current] = await Promise.all([
    tx.commsMessage.findFirst({
      where: {
        conversationId: stream.conversationId, kind: 'inbound', importedAt: null,
        repliedAt: null, noReplyNeededAt: null,
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { occurredAt: true },
    }),
    tx.commsMessage.findFirst({
      where: { conversationId: stream.conversationId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { occurredAt: true },
    }),
    tx.commsConversation.findUniqueOrThrow({
      where: { id: stream.conversationId }, select: { state: true },
    }),
  ])
  await tx.commsConversation.update({
    where: { id: stream.conversationId },
    data: {
      revision: { increment: 1 },
      sendFenceRevision: { increment: 1 },
      latestMessageAt: newest?.occurredAt ?? null,
      oldestNeedsReplyAt: oldest?.occurredAt ?? null,
      ...(latestInbound && current.state !== 'needs_routing'
        ? { state: 'needs_reply', resolutionOutcome: null } : {}),
    },
  })
  if (latestInbound && input.onEligibleInbound) {
    await input.onEligibleInbound(tx, {
      organizationId: endpoint.organizationId,
      endpointId: endpoint.id,
      conversationId: stream.conversationId,
      streamId: stream.id,
      messageId: latestInbound,
    })
  }
  return { stored, reconciled }
}

/**
 * Store one endpoint's Meta events, one customer per transaction, under the
 * endpoint's advisory lock, then the stream's, then the conversation row — the
 * order `settleCommsReply` takes.
 *
 * `live`: a new customer message makes the conversation `needs_reply` (unless
 * it is `needs_routing`), advances its revision and send fence, and runs
 * `onEligibleInbound` in the same transaction. `history`: rows are stored as
 * imported, a new conversation is `resolved`, and nothing is reopened or
 * woken. `stored` counts new rows; `reconciled` counts echoes that settled a
 * Nessie send and unsends applied to a stored message.
 */
export const importCommsMetaEvents = async (
  prisma: PrismaClient,
  input: CommsMetaIntakeInput,
): Promise<{ stored: number; reconciled: number }> => {
  const now = input.now ?? new Date()
  const row = await prisma.commsEndpoint.findUnique({
    where: { id: input.endpointId },
    select: { id: true, organizationId: true, provider: true, externalAccountId: true, label: true },
  })
  if (!row || (row.provider !== 'facebook' && row.provider !== 'instagram')) {
    return { stored: 0, reconciled: 0 }
  }
  const endpoint: Endpoint = { ...row, provider: row.provider }
  const byCustomer = new Map<string, MetaInboundEvent[]>()
  for (const event of input.events) {
    if (event.provider !== endpoint.provider || event.accountId !== row.externalAccountId) continue
    byCustomer.set(event.customerId, [...(byCustomer.get(event.customerId) ?? []), event])
  }
  const total: Outcome = { stored: 0, reconciled: 0 }
  for (const [customerId, group] of byCustomer) {
    const events = [...group].sort((left, right) =>
      Date.parse(left.occurredAt) - Date.parse(right.occurredAt))
    const name = events.some((event) => event.kind !== 'unsent')
      ? await customerNameFor(prisma, input, customerId, now)
      : { looked: false, name: null }
    const outcome = await prisma.$transaction((tx) =>
      importCustomer(tx, input, endpoint, { customerId, events, name, now }))
    total.stored += outcome.stored
    total.reconciled += outcome.reconciled
  }
  return total
}
