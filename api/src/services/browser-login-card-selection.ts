import type { PrismaClient } from '@prisma/client'
import { AgentCardSpecSchema } from '@nessie/schemas'

import { loadReadableCard, readBrowserSignIn, type LoadedAgentCard } from './agent-cards.js'

/**
 * The open agent sign-in cards that a person's Done in their own browser
 * finishes: addressed to them, naming this browser session, waiting on a run,
 * and readable by them in the request's team — in whichever conversation the
 * agent asked. The JSON marker is only a candidate: the card's audience,
 * clock and Done action are checked before it is pressed.
 */
export const findSignInCardsForSession = async (
  prisma: PrismaClient,
  input: { agentBrowserId: string; organizationId: string; teamId: string; userId: string; agentId?: string | null },
): Promise<LoadedAgentCard[]> => {
  const candidates = await prisma.agentCard.findMany({
    select: { id: true },
    where: {
      organizationId: input.organizationId,
      status: 'open',
      ...(input.agentId ? { agentId: input.agentId } : {}),
      waitRunId: { not: null },
      respondentUserIds: { has: input.userId },
      browserLogin: { path: ['agentBrowserId'], equals: input.agentBrowserId },
    },
    orderBy: { createdAt: 'asc' },
    take: 20,
  })
  const cards: LoadedAgentCard[] = []
  for (const candidate of candidates) {
    const card = await loadReadableCard(prisma, {
      cardId: candidate.id,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
    })
    if (!card || (card.expiresAt !== null && card.expiresAt.getTime() <= Date.now())) continue
    const spec = AgentCardSpecSchema.safeParse(card.spec)
    if (
      readBrowserSignIn(card.browserLogin)?.agentBrowserId === input.agentBrowserId
      && spec.success
      && spec.data.actions.some((action) => action.key === 'done')
    ) cards.push(card)
  }
  return cards
}
