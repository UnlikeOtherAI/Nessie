import type { Prisma, PrismaClient } from '@prisma/client'
import { canUserReadDisclosureBasis } from '@nessie/runtime'
import type { ThreadReader } from './message-read-state.js'

export const cardMessageAccessSelect = {
  id: true,
  rootMessageId: true,
  basisScopes: { select: { scopeId: true, scopeType: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.MessageSelect

type CardMessage = Prisma.MessageGetPayload<{ select: typeof cardMessageAccessSelect }>

export const canReadCardMessage = (
  prisma: PrismaClient,
  card: { agentId: string; channelId: string; message: CardMessage },
  reader: ThreadReader,
) => !card.message.basisScopes.length || canUserReadDisclosureBasis(prisma, {
  ...reader,
  agentId: card.agentId,
  channelId: card.channelId,
  basis: card.message.basisScopes,
  disclosureSources: card.message.disclosureSources,
  messageId: card.message.id,
})
