import type { PrismaClient } from '@prisma/client'
import { parseThreadId, type WsScope } from '@nessie/schemas'

/** A card that left `open`, as its room is told: ids and status only. */
export type ClosedAgentCard = {
  channelId: string
  id: string
  messageId: string
  organizationId: string
  status: 'cancelled' | 'expired' | 'resolved'
  threadId: string
}

type ClosedCardAnnounceDeps = {
  buildChannelRealtimeScopes: (input: {
    channelId: string
    organizationId: string
    systemChannelType?: string | null
    visibility?: string
  }) => WsScope[]
  prisma: Pick<PrismaClient, 'channel'>
  realtimeHub: {
    publishWs: (scopes: WsScope[], input: { data: unknown; event: string }) => Promise<unknown>
  }
}

/**
 * Tell every screen showing these cards that they closed — however they
 * closed: a review settled elsewhere, a typed reply, the expiry sweep, a
 * cancelled run. The close has committed, so this runs after it and is
 * logged, never thrown: a failed notice costs those screens a refresh, never
 * the close. Without it another device kept a live button, and the rest of
 * the room an open card, until they reloaded. The payload is content-free,
 * because the scopes are channel-wide (`card.updated` in `realtime-ws.ts`).
 */
export const announceClosedAgentCards = async (
  deps: ClosedCardAnnounceDeps,
  cards: readonly ClosedAgentCard[],
): Promise<void> => {
  for (const card of cards) {
    try {
      const channel = await deps.prisma.channel.findUnique({
        where: { id: card.channelId },
        select: { systemChannelType: true, visibility: true },
      })
      await deps.realtimeHub.publishWs(
        deps.buildChannelRealtimeScopes({
          channelId: card.channelId,
          organizationId: card.organizationId,
          systemChannelType: channel?.systemChannelType ?? null,
          ...(channel ? { visibility: channel.visibility } : {}),
        }),
        {
          data: {
            cardId: card.id,
            messageId: card.messageId,
            status: card.status,
            threadId: parseThreadId(card.threadId),
          },
          event: 'card.updated',
        },
      )
    } catch (error) {
      console.error('[agent-card] card.updated publish failed after the card closed', {
        cardId: card.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
