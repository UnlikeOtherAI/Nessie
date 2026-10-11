import type { PrismaClient } from '@prisma/client'
import { MetaGraphError, type MetaGraphClient } from '@nessie/comms-meta'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

import { openCommsMetaPageToken } from './comms-meta-connections.js'
import { claimCommsEndpointHealth } from './comms-meta-health.js'
import { commsReplyWindow } from './comms-reply-window.js'

/**
 * A person who may reply here has the conversation open and sees `messageId`,
 * the customer's newest message on its stream: Meta is told the account saw
 * it (`mark_seen`), once for each batch of customer messages. A conditional
 * update on the stream claims the batch before Meta is called, so two tabs,
 * two replicas or a poll never tell it twice, and a failed call is not tried
 * again until the customer writes. Nothing is told for email or SMS, for a
 * channel whose replies are off or whose connection lapsed, outside Meta's
 * 24-hour window, or for a message that is not the newest. Deciding who may
 * is the caller's: the person's own reply authority, never an agent's, asked
 * once more with the channel's team (`authorize`) before the batch is claimed.
 */
export const markCommsMetaSeen = async (
  prisma: PrismaClient,
  input: {
    organizationId: string; conversationId: string; messageId: string
    authorize: (teamId: string) => Promise<boolean>
  },
  deps: { client: MetaGraphClient; encryptionSecret: EncryptionKeyRingInput; now?: Date },
): Promise<{ marked: boolean }> => {
  const now = deps.now ?? new Date()
  const message = await prisma.commsMessage.findFirst({
    where: {
      id: input.messageId, conversationId: input.conversationId, kind: 'inbound', importedAt: null,
      conversation: { organizationId: input.organizationId },
    },
    select: { streamId: true, occurredAt: true, stream: { select: {
      customerAddress: true,
      endpoint: { select: {
        id: true, teamId: true, provider: true, status: true,
        metaPageConnection: { select: { id: true, status: true, pageId: true } },
      } },
    } } },
  })
  const endpoint = message?.stream?.endpoint
  const connection = endpoint?.metaPageConnection
  if (!message?.streamId || !endpoint || !connection || endpoint.status !== 'active'
    || connection.status !== 'active' || (endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram')) {
    return { marked: false }
  }
  const newest = await prisma.commsMessage.findFirst({
    where: { streamId: message.streamId, kind: 'inbound' },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  })
  const window = commsReplyWindow({
    provider: endpoint.provider, lastInboundAt: message.occurredAt, author: 'person', humanAgentTag: false, now,
  })
  if (newest?.id !== input.messageId || window.state !== 'open') return { marked: false }
  if (!await input.authorize(endpoint.teamId)) return { marked: false }
  const claimed = await prisma.commsStream.updateMany({
    where: {
      id: message.streamId,
      OR: [{ seenMarkedThroughAt: null }, { seenMarkedThroughAt: { lt: message.occurredAt } }],
    },
    data: { seenMarkedThroughAt: message.occurredAt },
  })
  if (claimed.count === 0) return { marked: false }
  const pageToken = await openCommsMetaPageToken(prisma, { connectionId: connection.id }, {
    encryptionSecret: deps.encryptionSecret,
  })
  if (!pageToken) return { marked: false }
  try {
    await deps.client.senderAction({
      pageId: connection.pageId, pageToken, customerId: message.stream!.customerAddress, action: 'mark_seen',
    })
  } catch (error) {
    if (!(error instanceof MetaGraphError)) throw error
    if (error.code === 'NEEDS_REAUTHORIZATION') {
      await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next: 'provider_needs_reauthorization' })
    }
    return { marked: false }
  }
  return { marked: true }
}
