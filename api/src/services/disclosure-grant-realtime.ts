import type { PrismaClient } from '@prisma/client'
import { parseThreadId, type WsScope } from '@nessie/schemas'

import type { RealtimeHub } from '../routes/types.js'

type BuildChannelRealtimeScopes = (input: {
  channelId: string
  organizationId: string
  systemChannelType?: string | null
  visibility?: string
}) => WsScope[]

/**
 * A grant changes only a reader's entitlement, so announce its ids and let the
 * regular message query perform the newly-authorized read. The reply itself
 * never crosses this channel-wide wire event.
 */
export const publishMessageDisclosureChanged = async (input: {
  buildChannelRealtimeScopes: BuildChannelRealtimeScopes
  messageId: string
  prisma: PrismaClient
  realtimeHub: Pick<RealtimeHub, 'publishWs'>
}): Promise<void> => {
  const message = await input.prisma.message.findUnique({
    where: { id: input.messageId },
    select: {
      thread: {
        select: {
          channel: {
            select: {
              id: true,
              organizationId: true,
              systemChannelType: true,
              visibility: true,
            },
          },
          id: true,
        },
      },
    },
  })
  if (!message) return

  const { channel } = message.thread
  await input.realtimeHub.publishWs(
    input.buildChannelRealtimeScopes({
      channelId: channel.id,
      organizationId: channel.organizationId,
      systemChannelType: channel.systemChannelType,
      visibility: channel.visibility,
    }),
    {
      data: {
        messageId: input.messageId,
        threadId: parseThreadId(message.thread.id),
      },
      event: 'message.disclosure.changed',
    },
  )
}

/**
 * Standing scope-grant revocation affects every restricted message in the
 * destination channel. Announce each thread's latest message id so mounted
 * transcripts force-revalidate disclosure projections.
 */
export const publishChannelDisclosureChanged = async (input: {
  buildChannelRealtimeScopes: BuildChannelRealtimeScopes
  channelId: string
  prisma: PrismaClient
  realtimeHub: Pick<RealtimeHub, 'publishWs'>
}): Promise<void> => {
  const channel = await input.prisma.channel.findUnique({
    where: { id: input.channelId },
    select: {
      id: true,
      organizationId: true,
      systemChannelType: true,
      visibility: true,
      threads: {
        select: {
          id: true,
          messages: { take: 1, orderBy: { createdAt: 'desc' }, select: { id: true } },
        },
      },
    },
  })
  if (!channel) return
  const scopes = input.buildChannelRealtimeScopes({
    channelId: channel.id,
    organizationId: channel.organizationId,
    systemChannelType: channel.systemChannelType,
    visibility: channel.visibility,
  })
  for (const thread of channel.threads) {
    const messageId = thread.messages[0]?.id
    if (!messageId) continue
    await input.realtimeHub.publishWs(scopes, {
      data: { messageId, threadId: parseThreadId(thread.id) },
      event: 'message.disclosure.changed',
    })
  }
}
