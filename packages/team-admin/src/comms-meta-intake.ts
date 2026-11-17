import { Prisma, type PrismaClient } from '@prisma/client'
import type { MetaInboundEvent, MetaProvider } from '@nessie/comms-meta'
import {
  CommsStoredAttachmentsSchema,
  pendingCommsAttachments,
  type CommsAttachmentKind,
  type CommsStoredAttachment,
} from '@nessie/schemas'
import { z } from 'zod'
import { queueCommsCrmSuggestionReview } from './comms-crm-suggestion-queue.js'
import { queueCommsMessageScreening } from './comms-records.js'

import { hasPendingCommsAttachment, queueCommsAttachmentSync } from './comms-attachment-queue.js'
import { COMMS_CUSTOMER_PICTURE_REFRESH_MS, type CommsCustomerPictureClaim } from './comms-customer-picture.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { resolveContactIdentity } from './comms-contact-identity.js'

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

/**
 * What a lookup learned about a customer. `pictureUrl` is present only when
 * the provider was asked for a picture: a string to fetch, or null when it
 * shows none. A history import names customers from the conversation list,
 * which carries no picture.
 */
export type CommsMetaCustomerProfile = { name: string | null; pictureUrl?: string | null }

export type CommsMetaIntakeInput = {
  endpointId: string
  events: readonly MetaInboundEvent[]
  mode: 'live' | 'history'
  /** Looks a customer's name and picture up. Absent in tests. */
  lookupCustomer?: (customerId: string) => Promise<CommsMetaCustomerProfile | null>
  /** Runs inside the transaction that stored an eligible message. */
  onEligibleInbound?: (tx: Prisma.TransactionClient, arrival: CommsAgentArrival) => Promise<void>
  /**
   * Runs once the customer's transaction has committed, when this delivery's
   * lookup claimed the picture check (`settleCommsCustomerPicture`). The
   * message is stored and its agent woken before any picture is fetched.
   */
  onCustomerPicture?: (claim: CommsCustomerPictureClaim) => Promise<void>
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
  id: string; organizationId: string; teamId: string; externalAccountId: string
  provider: MetaProvider; label: string
}

type CustomerProfile = {
  looked: boolean
  name: string | null
  pictureUrl?: string | null
  /** The stream's last lookup as this delivery saw it, to claim the picture check against. */
  checkedBefore: Date | null
}

const NOT_LOOKED: CustomerProfile = { looked: false, name: null, checkedBefore: null }

/**
 * The customer's name and picture, looked up outside any transaction: while
 * the name is missing, and weekly for a live customer's picture, but never
 * within a day of the last lookup, so a failure is not retried on every message.
 */
const customerProfileFor = async (
  prisma: PrismaClient,
  input: CommsMetaIntakeInput,
  customerId: string,
  now: Date,
): Promise<CustomerProfile> => {
  if (!input.lookupCustomer) return NOT_LOOKED
  const stream = await prisma.commsStream.findUnique({
    where: { endpointId_externalStreamId: { endpointId: input.endpointId, externalStreamId: customerId } },
    select: { customerDisplayName: true, customerProfileCheckedAt: true, customerPictureCheckedAt: true },
  })
  const checkedBefore = stream?.customerProfileCheckedAt ?? null
  if (checkedBefore && now.getTime() - checkedBefore.getTime() < PROFILE_RECHECK_MS) return NOT_LOOKED
  const pictureDue = input.mode === 'live' && (!stream?.customerPictureCheckedAt
    || now.getTime() - stream.customerPictureCheckedAt.getTime() >= COMMS_CUSTOMER_PICTURE_REFRESH_MS)
  if (stream?.customerDisplayName && !pictureDue) return NOT_LOOKED
  try {
    const profile = await input.lookupCustomer(customerId)
    return {
      looked: true,
      name: profile?.name ?? null,
      ...(profile && profile.pictureUrl !== undefined ? { pictureUrl: profile.pictureUrl } : {}),
      checkedBefore,
    }
  } catch {
    // A failed lookup leaves the name empty; the Inbox says "Facebook customer".
    return { looked: true, name: null, checkedBefore }
  }
}

type Stream = {
  id: string; sendClaimId: string | null; customerDisplayName: string | null; conversationId: string
  /** Set when this delivery's lookup is the one that checks the customer's picture. */
  picture: CommsCustomerPictureClaim | null
}

const openStream = async (
  tx: Prisma.TransactionClient,
  endpoint: Endpoint,
  context: { customerId: string; first: MetaInboundEvent; seenAt: Date;
    profile: CustomerProfile; now: Date },
): Promise<Stream> => {
  const select = {
    id: true, identityId: true, sendClaimId: true, customerDisplayName: true, customerProfileCheckedAt: true,
    conversations: { select: { conversationId: true }, take: 1 },
  } as const
  const existing = await tx.commsStream.findUnique({
    where: { endpointId_externalStreamId: { endpointId: endpoint.id, externalStreamId: context.customerId } },
    select,
  })
  const { profile: looked } = context
  const label = looked.name ?? existing?.customerDisplayName ?? null
  const facts = endpoint.provider === 'facebook'
    ? { provider: 'facebook' as const, psid: context.customerId, profileName: label }
    : { provider: 'instagram' as const, igsid: context.customerId, username: null, profileName: label }
  const identity = await resolveContactIdentity(tx, endpoint, facts, context.seenAt)
  // Under the endpoint's lock: the picture check belongs to the delivery whose
  // lookup started from the stream's current stamp. A delivery that raced
  // another for the same customer finds the stamp moved and leaves it alone.
  const claimsPicture = looked.looked && looked.pictureUrl !== undefined
    && (existing?.customerProfileCheckedAt?.getTime() ?? null) === (looked.checkedBefore?.getTime() ?? null)
  const profile = looked.looked
    ? {
      customerProfileCheckedAt: context.now,
      ...(looked.name ? { customerDisplayName: looked.name } : {}),
    }
    : {}
  const stream = existing
    ? (looked.looked || (!existing.identityId && identity)
      ? await tx.commsStream.update({ where: { id: existing.id },
        data: { ...profile, ...(!existing.identityId && identity ? { identityId: identity.id } : {}) }, select })
      : existing)
    : await tx.commsStream.create({
      data: {
        endpointId: endpoint.id,
        externalStreamId: context.customerId,
        // A reply is addressed to the customer's scoped id, so it is the address.
        customerAddress: context.customerId,
        identityId: identity?.id ?? null,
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
    picture: claimsPicture ? { streamId: stream.id, pictureUrl: looked.pictureUrl ?? null } : null,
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
  context: { customerId: string; events: MetaInboundEvent[]; profile: CustomerProfile; now: Date },
): Promise<Outcome & { picture?: CommsCustomerPictureClaim | null }> => {
  const first = context.events.find((event) => event.kind !== 'unsent')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
  const known = await tx.commsStream.findUnique({
    where: { endpointId_externalStreamId: { endpointId: endpoint.id, externalStreamId: context.customerId } },
    select: { id: true },
  })
  // An unsend of a message never stored has nothing to change.
  if (!known && !first) return { stored: 0, reconciled: 0 }
  const stream = await openStream(tx, endpoint, { ...context, first: first ?? context.events[0]!,
    seenAt: new Date(context.events.at(-1)!.occurredAt) })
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
      if (!history) await queueCommsCrmSuggestionReview(tx, await storedId(event))
      if (!history) await queueCommsMessageScreening(tx, await storedId(event))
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
      if (created.count > 0 && !history) await queueCommsCrmSuggestionReview(tx, await storedId(event))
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
  if (stored === 0 && unsent === 0) return { stored, reconciled, picture: stream.picture }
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
  return { stored, reconciled, picture: stream.picture }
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
    select: { id: true, organizationId: true, teamId: true, provider: true,
      externalAccountId: true, label: true },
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
    const profile = events.some((event) => event.kind !== 'unsent')
      ? await customerProfileFor(prisma, input, customerId, now)
      : NOT_LOOKED
    const outcome = await prisma.$transaction((tx) =>
      importCustomer(tx, input, endpoint, { customerId, events, profile, now }))
    total.stored += outcome.stored
    total.reconciled += outcome.reconciled
    if (outcome.picture && input.onCustomerPicture) await input.onCustomerPicture(outcome.picture)
  }
  return total
}
