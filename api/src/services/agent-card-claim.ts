import { tregSessionKey } from '@nessie/runtime'
import type { Prisma } from '@prisma/client'

export { resumeRunWaitingOnCard } from '@nessie/worker/parked-card'

/**
 * Answering a card, in the two halves every way of answering one shares: a
 * press (`respondToAgentCard`) and a person's own words in a one-on-one room
 * (`answerWaitingCardInChat`). One copy of each, so the claim-once discipline
 * cannot be got subtly wrong in a second
 * (docs/standards/agent-cards.md → "One authority, one pointer").
 */

/**
 * The one conditional UPDATE every answer makes. `status = 'open'` in the
 * WHERE is what gives a press racing another press, the expiry sweep or a
 * typed reply exactly one winner: the loser's UPDATE waits on the row lock and
 * then matches nothing. False when somebody else won.
 */
export const claimOpenAgentCard = async (
  tx: Prisma.TransactionClient,
  card: { expiresAt: Date | null; id: string; mailCompose?: unknown; tregConsentKey?: string | null },
  data: Prisma.AgentCardUncheckedUpdateManyInput,
  scope?: Prisma.AgentCardWhereInput,
  sessionId?: string | null,
): Promise<boolean> => {
  const claimed = await tx.agentCard.updateMany({
    data: card.tregConsentKey && data.resolvedActionKey === 'session'
      ? { ...data, tregSessionKey: tregSessionKey(sessionId) } : data,
    where: {
      id: card.id,
      status: 'open',
      ...(scope ? { AND: [scope] } : {}),
      ...(card.mailCompose ? { resolvedActionKey: null } : {}),
      ...(card.expiresAt ? { expiresAt: { gt: new Date() } } : {}),
    },
  })
  return claimed.count === 1
}
