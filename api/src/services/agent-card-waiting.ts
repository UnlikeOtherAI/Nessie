import type { Prisma, PrismaClient } from '@prisma/client'
import { AgentCardSpecSchema } from '@nessie/schemas'
import { findTicketWorkThread } from '@nessie/team-admin'
import { canReadCardMessage, cardMessageAccessSelect } from './agent-card-message-access.js'
import { findThreadForUser, type ThreadReader } from './message-read-state.js'

const candidateSelect = {
  id: true,
  spec: true,
  agentId: true,
  channelId: true,
  message: { select: cardMessageAccessSelect },
} satisfies Prisma.AgentCardSelect

type Candidate = Prisma.AgentCardGetPayload<{ select: typeof candidateSelect }>

/** The oldest unanswered card first, so a new question never replaces a form mid-answer. */
export const findWaitingCard = async (prisma: PrismaClient, reader: ThreadReader, scope: {
  channelId: string; threadId: string; rootMessageId?: string
}) => {
  const { channelId, threadId, rootMessageId } = scope
  const thread = await findThreadForUser(prisma, threadId, reader.userId, reader.organizationId,
    reader.teamId, reader.uoaIdentity, undefined, reader.sourceActor)
  if (thread?.channel.id !== channelId) return null
  if (await findTicketWorkThread(prisma, threadId)) return { card: null }

  // Page open cards, independent of transcript pagination. An unreadable card
  // never hides another person's readable question behind it.
  const take = 16
  let cursor: string | undefined
  for (;;) {
    const cards: Candidate[] = await prisma.agentCard.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take,
      where: {
        organizationId: reader.organizationId, channelId, threadId, status: 'open',
        resolvedActionKey: null,
        ...(reader.sourceActor?.actionContext.agentCredentialId || reader.sourceActor?.actionContext.agentId
          ? { clientsQuestionCard: false } : {}),
        message: { threadId, deletedAt: null, role: { not: 'system' },
          OR: [
            { rootMessageId: null, ...(rootMessageId ? { id: rootMessageId } : {}) },
            { rootMessage: { deletedAt: null, ...(rootMessageId ? { id: rootMessageId } : {}) } },
          ],
        },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          { OR: [{ respondentUserIds: { isEmpty: true } }, { respondentUserIds: { has: reader.userId } }] },
        ],
      },
      select: candidateSelect,
    })
    for (const card of cards) {
      const spec = AgentCardSpecSchema.safeParse(card.spec)
      if (!spec.success
        || !spec.data.actions.some(action => !action.href || action.submits || action.collectsValues)) continue
      if (await canReadCardMessage(prisma, card, reader)) {
        return { card: { cardId: card.id, messageId: card.message.id, rootMessageId: card.message.rootMessageId } }
      }
    }
    if (cards.length < take) return { card: null }
    cursor = cards[cards.length - 1]!.id
  }
}
