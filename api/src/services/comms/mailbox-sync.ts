import type { PrismaClient } from '@prisma/client'
import {
  listConnectedMailThreads,
  readConnectedMailConversation,
  settleCommsReply,
} from '@nessie/team-admin'

type MailDeps = {
  encryptionSecret: Parameters<typeof listConnectedMailThreads>[3]['encryptionSecret']
  threadTokenSecret: string
  listThreads?: typeof listConnectedMailThreads
  readThread?: typeof readConnectedMailConversation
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
  },
  deps: MailDeps,
) => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId, provider: 'email' },
    include: { mailboxConnection: true },
  })
  if (!endpoint?.mailboxConnection || !endpoint.mailboxConnection.teamId) {
    throw new Error('COMMS_ENDPOINT_NOT_AVAILABLE')
  }
  const accountId = endpoint.mailboxConnection.id
  const actor = { organizationId: input.organizationId, userId: input.actorUserId }
  try {
    const page = await (deps.listThreads ?? listConnectedMailThreads)(prisma, actor, {
      source: 'mailbox',
      accountId,
      pageSize: 25,
      ...(input.history && endpoint.historyCursor ? { cursor: endpoint.historyCursor } : {}),
    }, deps)
    let importedMessages = 0
    let historyTruncated = endpoint.historyTruncated
    for (const summary of page.items) {
      const remote = await (deps.readThread ?? readConnectedMailConversation)(prisma, actor, {
        source: 'mailbox',
        accountId,
        threadId: summary.id,
      }, deps)
      if (remote.earlierMessagesMayExist) historyTruncated = true
      importedMessages += await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
        let stream = await tx.commsStream.findUnique({
          where: { endpointId_externalStreamId: {
            endpointId: endpoint.id, externalStreamId: remote.id,
          } },
          include: { conversations: true },
        })
        if (!stream) {
          const firstInbound = remote.messages.find((message) =>
            message.from?.toLowerCase() !== endpoint.address.toLowerCase(),
          )
          stream = await tx.commsStream.create({
            data: {
              endpointId: endpoint.id,
              externalStreamId: remote.id,
              customerAddress: firstInbound?.from
                ?? remote.messages[0]?.to.find((address) =>
                  address.toLowerCase() !== endpoint.address.toLowerCase(),
                ) ?? 'Unknown sender',
              subject: remote.messages[0]?.subject ?? summary.subject,
              conversations: { create: {
                conversation: { create: {
                  organizationId: input.organizationId,
                  topic: remote.messages[0]?.subject || summary.subject || 'Email conversation',
                  state: 'resolved',
                } },
              } },
            },
            include: { conversations: true },
          })
        }
        const conversationId = stream.conversations[0]?.conversationId
        if (!conversationId) throw new Error('COMMS_STREAM_WITHOUT_CONVERSATION')
        let added = 0
        let reconciled = false
        for (const message of remote.messages) {
          const occurredAt = message.receivedAt ? new Date(message.receivedAt) : new Date()
          const kind = message.from?.toLowerCase() === endpoint.address.toLowerCase()
            ? 'outbound' : 'inbound'
          const imported = !message.receivedAt || occurredAt < endpoint.createdAt
          const knownOutbound = kind === 'outbound' && message.messageId
            ? await tx.commsMessage.findFirst({
              where: {
                conversationId,
                rfcMessageId: message.messageId,
                kind: 'outbound',
              },
            }) : null
          const action = kind === 'outbound' && message.messageId
            ? await tx.mailboxSendAction.findFirst({
              where: { connectionId: accountId, messageId: message.messageId },
              select: { id: true, clientRequestId: true },
            }) : null
          const pendingOutbound = !knownOutbound && action
            ? await tx.commsMessage.findUnique({
              where: { clientRequestId: action.clientRequestId },
            }) : null
          const matchingOutbound = knownOutbound
            ?? (pendingOutbound?.conversationId === conversationId
              && pendingOutbound.streamId === stream.id ? pendingOutbound : null)
          if (matchingOutbound) {
            if (matchingOutbound.deliveryState !== 'sent' && matchingOutbound.clientRequestId) {
              await settleCommsReply(tx, {
                clientRequestId: matchingOutbound.clientRequestId,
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
            continue
          }
          const result = await tx.commsMessage.createMany({
            data: [{
              conversationId,
              streamId: stream.id,
              providerMessageId: message.id,
              rfcMessageId: message.messageId,
              kind,
              body: message.body,
              authorLabel: message.from,
              occurredAt,
              importedAt: imported ? new Date() : null,
              deliveryState: kind === 'outbound' ? 'sent' : null,
            }],
            skipDuplicates: true,
          })
          if (result.count === 0) continue
          added += 1
        }
        if (added > 0 || reconciled) {
          const [oldest, newest, latestExternal, current] = await Promise.all([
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
            tx.commsMessage.findFirst({
              where: {
                conversationId,
                kind: { in: ['inbound', 'outbound'] },
                importedAt: null,
              },
              orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
              select: { kind: true },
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
              ...(current.state === 'needs_routing' ? {}
                : oldest ? { state: 'needs_reply' }
                  : latestExternal?.kind === 'outbound' ? { state: 'waiting_on_customer' }
                    : {}),
            },
          })
        }
        return added
      })
    }
    await prisma.commsEndpoint.update({
      where: { id: endpoint.id },
      data: {
        lastSyncedAt: new Date(),
        lastSyncError: null,
        historyTruncated,
        ...(historyTruncated ? { historyCompleteAt: null } : {}),
        ...(input.history ? {
          historyCursor: page.nextCursor ?? null,
          historyCompleteAt: page.nextCursor || historyTruncated ? null : new Date(),
        } : {}),
      },
    })
    return {
      importedThreads: page.items.length,
      importedMessages,
      historyComplete: input.history ? !page.nextCursor && !historyTruncated
        : endpoint.historyCompleteAt !== null,
      historyTruncated,
      nextCursor: input.history ? page.nextCursor : undefined,
    }
  } catch (error) {
    await prisma.commsEndpoint.update({
      where: { id: endpoint.id },
      data: { lastSyncError: 'Mailbox refresh failed. Check the connected account.' },
    })
    throw error
  }
}
