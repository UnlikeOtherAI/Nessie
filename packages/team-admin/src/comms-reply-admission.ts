import type { CommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'
import type { CommsSourceAuthorityDeps } from './comms-source-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { commsAttachmentKindOfMime, type ClientsEmailReplyCoverage } from '@nessie/schemas'
import { claimInboundEmailTurns } from './inbound-email-send-claim.js'
import { readCommsEmailCoverage } from './comms-email-coverage.js'
import { outboxFollowupInboundWhere } from './outbox/followup-inbound.js'

/** Who a Clients reply is sent as: a person, or an agent acting on its own. */
export type CommsReplyAuthor =
  | { kind: 'person'; userId: string }
  | { kind: 'agent'; agentId: string }

export type CommsReplyClaimInput = {
  /** Internal Outbox item and reviewed-thread check, repeated at transport admission. */
  admitOutboxClaim?: (tx: Prisma.TransactionClient, channelClaimed: boolean) => Promise<boolean>
  /** Server-owned application admission, never accepted from request JSON. */
  sourceAuthority?: CommsSourceAuthorityDeps
  expectedAuthority?: CommsEndpointAuthorityBinding | null
  organizationId: string
  conversationId: string
  streamId: string
  endpointId: string
  /** Email replies share ownership and unresolved sends across every stream of the conversation. */
  conversationWide?: true
  emailAccount?: { teamId: string; address: string }
  /** The customer message answered; null for a first message that starts the conversation. */
  inReplyToMessageId: string | null
  /** In explicit email mode only these inbound obligations are covered. */
  coveredMessageIds?: readonly string[]
  replyCoverage?: ClientsEmailReplyCoverage
  idempotencyKey: string
  body: string
  emailBodyMediaKey?: string
  additionalTo?: string[]
  cc?: string[]
  expectedRevision: number
  expectedSendFenceRevision: number
  author: CommsReplyAuthor
  /**
   * An agent author's reply limits for this conversation, counted in the
   * claiming transaction so two concurrent runs cannot both take the last
   * slot. Ignored for a person.
   */
  limits?: { perHour: number; perDay: number }
  /**
   * A person's own finished uploads sent with the words, in order. They are
   * linked to the new outbound row inside the claim, which is refused with
   * `CommsReplyAttachmentsError` unless every one still is the author's
   * unlinked, unpublished upload.
   */
  attachments?: ReadonlyArray<{ id: string; mime: string }>
  now?: Date
}

/** A file named in a reply is not the author's own still-unsent upload; nothing was claimed. */
export class CommsReplyAttachmentsError extends Error {
  constructor() {
    super('COMMS_REPLY_ATTACHMENTS_UNAVAILABLE')
    this.name = 'CommsReplyAttachmentsError'
  }
}

/**
 * Link the author's uploads to the reply. Only an upload nothing holds yet —
 * or one the author's own failed reply in this conversation held, so "Edit
 * and try again" sends the same files: a file already on a message, a page,
 * a ticket, a run, or published as an avatar, a logo or feedback stays where
 * it is, since a Clients file is read by the conversation's team alone.
 */
const linkReplyAttachments = async (
  tx: Prisma.TransactionClient,
  input: CommsReplyClaimInput,
  messageId: string,
): Promise<void> => {
  const files = input.attachments ?? []
  if (files.length === 0) return
  if (input.author.kind === 'agent') {
    // Agent callers supplied ACL-admitted bytes before their disclosure gate.
    // Keep the original holder: recording a send must not broaden file access.
    const available = await tx.attachment.count({ where: { id: { in: files.map((file) => file.id) },
      organizationId: input.organizationId, removedAt: null } })
    if (available !== files.length) throw new CommsReplyAttachmentsError()
    return
  }
  const ids = files.map((file) => file.id)
  const held = await tx.attachment.findMany({
    where: { id: { in: ids }, commsMessageId: { not: null } }, select: { commsMessageId: true },
  })
  const failedReplies = held.length === 0 ? [] : await tx.commsMessage.findMany({
    where: {
      id: { in: held.flatMap((row) => row.commsMessageId ? [row.commsMessageId] : []) },
      conversationId: input.conversationId, kind: 'outbound', deliveryState: 'failed',
      authorUserId: input.author.userId,
    },
    select: { id: true },
  })
  const linked = await tx.attachment.updateMany({
    where: {
      id: { in: ids },
      organizationId: input.organizationId,
      uploaderId: input.author.userId,
      OR: [{ commsMessageId: null }, { commsMessageId: { in: failedReplies.map((reply) => reply.id) } }],
      messageId: null, knowledgePageId: null, emailMessageId: null,
      taskId: null, taskCommentId: null, executorCommandId: null,
      logoForOrganizations: { none: {} }, avatarForUsers: { none: {} }, avatarForAgents: { none: {} },
      avatarForProjects: { none: {} }, feedbackItems: { none: {} }, smsDocuments: { none: {} },
      avatarForAgentListings: { none: {} }, avatarForAgentListingVersions: { none: {} },
    },
    data: { commsMessageId: messageId },
  })
  if (linked.count !== files.length) throw new CommsReplyAttachmentsError()
}

const HOUR_MS = 60 * 60 * 1000

/**
 * Every conversation on the endpoint changes revision and send fence, so a
 * reply admitted under the channel's previous settings — its replies switch,
 * its agents, its connection — is refused at dispatch.
 */
export const advanceCommsEndpointFences = (tx: Prisma.TransactionClient, endpointId: string) =>
  tx.commsConversation.updateMany({
    where: { streams: { some: { stream: { endpointId } } } },
    data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
  })

/**
 * Claim the right to send one reply on a stream, for any provider.
 *
 * Under the endpoint lock then the stream lock — the order intake, dispatch
 * admission, settlement and recovery all take — it refuses a stream that
 * already holds a send claim and a conversation whose revision or send fence
 * moved, then in one transaction takes the durable stream claim, writes the
 * `pending` outbound row and stamps every currently unanswered inbound row
 * with this claim. `changed` is a lost claim: a new message, a takeover or
 * another send. `limit` is an agent author at one of its limits; nothing is
 * written.
 */
export const claimCommsReply = async (
  prisma: PrismaClient,
  input: CommsReplyClaimInput,
): Promise<'claimed' | 'changed' | 'limit'> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
  const streams = [...new Set([input.streamId, ...input.replyCoverage?.sources.map((source) => source.s) ?? []])].sort()
  for (const id of streams) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`
  const sources = input.replyCoverage?.sources ?? []
  const conversationIds = [...new Set([...(input.conversationWide ? [input.conversationId] : []),
    ...sources.map(source => source.c)])].sort()
  for (const id of conversationIds) {
    await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${id}::uuid FOR UPDATE`
  }
  const stream = await tx.commsStream.findUnique({
    where: { id: input.streamId },
    select: { sendClaimId: true },
  })
  if (!stream || stream.sendClaimId) return 'changed'
  const agentId = input.author.kind === 'agent' ? input.author.agentId : null
  if (input.conversationWide) {
    const available = await tx.commsConversation.count({ where: { id: { in: conversationIds },
      organizationId: input.organizationId,
      AND: [{ OR: [{ id: { not: input.conversationId } }, {
        revision: input.expectedRevision, sendFenceRevision: input.expectedSendFenceRevision,
      }] }],
      streams: { none: { stream: { sendClaimId: { not: null } } } },
      ...(agentId ? { assignedUserId: null, automationPausedAt: null,
        OR: [{ replyOwnerAgentId: null }, { replyOwnerAgentId: agentId }] } : {}),
    } })
    if (available !== conversationIds.length) return 'changed'
  }
  if (input.admitOutboxClaim && !await input.admitOutboxClaim(tx, false)) return 'changed'
  if (input.replyCoverage) {
    const resolved = await readCommsEmailCoverage(tx, { organizationId: input.organizationId,
      endpointId: input.endpointId, conversationId: input.conversationId, streamId: input.streamId,
      messageId: input.inReplyToMessageId ?? '', messageIds: input.replyCoverage.messageIds, expected: sources })
    if (!resolved || resolved.rows.some((row) => input.author.kind === 'agent'
      && (row.conversation.assignedUserId || row.conversation.automationPausedAt))
      || await tx.commsStream.count({ where: { id: { in: streams }, sendClaimId: { not: null } } }) > 0
      || resolved.rows.some((row) => row.replyClaimId !== null)) return 'changed'
  } else if (input.coveredMessageIds) {
    const ids = [...input.coveredMessageIds]
    if (!input.inReplyToMessageId || !ids.includes(input.inReplyToMessageId)
      || new Set(ids).size !== ids.length || ids.length > 200) return 'changed'
    const count = await tx.commsMessage.count({ where: { id: { in: ids }, kind: 'inbound',
      conversationId: input.conversationId, streamId: input.streamId, providerDeletedAt: null } })
    if (count !== ids.length) return 'changed'
  }
  const now = input.now ?? new Date()
  if (input.author.kind === 'agent' && input.limits) {
    const agentReplies = (since: number) => tx.commsMessage.count({
      where: {
        conversationId: input.conversationId,
        kind: 'outbound',
        authorAgentId: { not: null },
        createdAt: { gt: new Date(now.getTime() - since) },
      },
    })
    const [lastHour, lastDay] = await Promise.all([agentReplies(HOUR_MS), agentReplies(24 * HOUR_MS)])
    if (lastHour >= input.limits.perHour || lastDay >= input.limits.perDay) return 'limit'
  }
  const outboxEmailInbound = input.emailAccount && input.admitOutboxClaim
    ? outboxFollowupInboundWhere({ channel: 'email', conversationId: input.conversationId, streamId: input.streamId })
    : {}
  if (input.emailAccount && input.inReplyToMessageId) {
    const account = input.emailAccount
    const covered = await tx.commsMessage.findMany({ where: {
      kind: 'inbound', providerDeletedAt: null, stream: { endpointId: input.endpointId },
      ...outboxEmailInbound,
      ...(input.coveredMessageIds ? { id: { in: [...input.coveredMessageIds] } } : {
        conversationId: input.conversationId, streamId: input.streamId,
        OR: [{ id: input.inReplyToMessageId }, {
          importedAt: null, repliedAt: null, noReplyNeededAt: null, replyClaimId: null,
        }],
      }),
    }, select: { id: true, rfcMessageId: true, stream: { select: { customerAddress: true } } } })
    const turns = covered.flatMap(row => row.rfcMessageId && row.stream ? [{
      organizationId: input.organizationId, teamId: account.teamId, mailbox: account.address,
      sender: row.stream.customerAddress, messageId: row.rfcMessageId,
    }] : [])
    if (!await claimInboundEmailTurns(tx, turns, { source: 'clients', requestId: input.idempotencyKey })) return 'changed'
  }
  const updated = await tx.commsConversation.updateMany({
    where: {
      id: input.conversationId,
      organizationId: input.organizationId,
      revision: input.expectedRevision,
      sendFenceRevision: input.expectedSendFenceRevision,
    },
    data: { revision: { increment: 1 }, ...(input.conversationWide && agentId ? { replyOwnerAgentId: agentId } : {}) },
  })
  if (updated.count !== 1) return 'changed'
  const otherConversations = [...new Set(sources.map((source) => source.c))].filter((id) => id !== input.conversationId)
  if (otherConversations.length) await tx.commsConversation.updateMany({ where: { id: { in: otherConversations } },
    data: { revision: { increment: 1 }, ...(input.conversationWide && agentId ? { replyOwnerAgentId: agentId } : {}) },
    })
  await tx.commsStream.update({
    where: { id: input.streamId },
    data: {
      sendClaimId: input.idempotencyKey,
      sendClaimedAt: now,
      sendClaimFenceRevision: input.expectedSendFenceRevision,
    },
  })
  for (const id of streams.filter((id) => id !== input.streamId)) {
    await tx.commsStream.update({ where: { id }, data: { sendClaimId: input.idempotencyKey,
      sendClaimedAt: now, sendClaimFenceRevision: sources.find((source) => source.s === id)!.f } })
  }
  const outbound = await tx.commsMessage.create({
    data: {
      conversationId: input.conversationId,
      streamId: input.streamId,
      clientRequestId: input.idempotencyKey,
      replyToMessageId: input.inReplyToMessageId,
      kind: 'outbound',
      body: input.body,
      emailBodyMediaKey: input.emailBodyMediaKey,
      ...(input.additionalTo?.length ? { additionalToAddresses: input.additionalTo } : {}),
      ...(input.cc?.length ? { ccAddresses: input.cc } : {}),
      ...(input.author.kind === 'person'
        ? { authorUserId: input.author.userId }
        : { authorAgentId: input.author.agentId }),
      occurredAt: now,
      deliveryState: 'pending',
      ...(input.replyCoverage ? { replyCoverage: input.replyCoverage } : {}),
      ...(input.attachments?.length ? {
        attachmentSummary: input.attachments.map((file) => ({
          kind: commsAttachmentKindOfMime(file.mime), attachmentId: file.id,
        })),
      } : {}),
    },
    select: { id: true },
  })
  await linkReplyAttachments(tx, input, outbound.id)
  await tx.commsMessage.updateMany({
    where: {
      ...(input.replyCoverage ? { id: { in: input.replyCoverage.messageIds } }
        : { conversationId: input.conversationId, streamId: input.streamId }),
      kind: 'inbound',
      ...(input.emailAccount ? { providerDeletedAt: null } : {}),
      ...outboxEmailInbound,
      importedAt: null,
      repliedAt: null,
      noReplyNeededAt: null,
      replyClaimId: null,
      ...(input.coveredMessageIds ? { id: { in: [...input.coveredMessageIds] } } : {}),
    },
    data: { replyClaimId: input.idempotencyKey },
  })
  return 'claimed'
})

/** One file a person sends with a reply: the upload, and its bytes for the provider. */
export type CommsReplyFile = { id: string; mime: string; filename: string; bytes: Uint8Array }

/** Whether a stored reply carried exactly these uploads, in this order — a replayed send key must not change them. */
export const commsReplySentFiles = (summary: unknown, attachmentIds: readonly string[]): boolean => {
  const stored = Array.isArray(summary)
    ? summary.map((entry: unknown) => (entry as { attachmentId?: unknown } | null)?.attachmentId)
    : []
  return stored.length === attachmentIds.length && stored.every((id, index) => id === attachmentIds[index])
}
