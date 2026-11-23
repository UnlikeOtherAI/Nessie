import { deleteSpentSecureEntries } from '@nessie/browser-cloud'
import type { PrismaClient } from '@prisma/client'
import { drainPendingThreadMessagesBestEffort } from '@nessie/db'

import { announceClosedAgentCards, type ClosedAgentCard } from './agent-card-closed-announce.js'
import { endRunWaitingOnExpiredCard, type EndedCardRun } from './agent-card-expiry.js'
import { publishMessageNew, publishMessageReply } from './message-delivery.js'

export type CardSweepDeps = Parameters<typeof announceClosedAgentCards>[0] & {
  prisma: PrismaClient
}

const CLOSED_CARD_SELECT = {
  channelId: true,
  id: true,
  messageId: true,
  organizationId: true,
  threadId: true,
} as const

/** The run's notice, told to the room after commit — logged, never thrown. */
export const announceEndedRun = async (deps: CardSweepDeps, card: ClosedAgentCard, ended: EndedCardRun) => {
  try {
    const channel = await deps.prisma.channel.findUniqueOrThrow({
      where: { id: card.channelId },
      select: { id: true, organizationId: true, systemChannelType: true, visibility: true },
    })
    const message = { agentId: ended.agentId, ...ended.notice, role: 'assistant' }
    if (ended.replyRootMessageId) {
      await publishMessageReply(deps, {
        channel, message, rootMessageId: ended.replyRootMessageId, threadId: ended.threadId,
      })
    } else await publishMessageNew(deps, { channel, message, threadId: ended.threadId })
  } catch (error) {
    console.error('[agent-card-sweep] the expiry notice was not announced', {
      cardId: card.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * A card with an expiry stops accepting answers when it lapses, and a run
 * waiting on it ends (`endRunWaitingOnExpiredCard`), so the conversation's
 * slot is free and the messages that pended behind it are answered.
 *
 * The transition is the same conditional UPDATE a press uses, so a sweep and
 * a person pressing at the same moment still have exactly one winner, and the
 * run ends in that same transaction. Self-healing: the select also picks up an
 * expired card whose run is still parked, so a card expired before its run
 * could end with it is finished on the next tick; the conditional
 * `waiting_input → failed` update admits exactly one replica. Expiry posts no
 * message of its own for a card nobody waits on: the frozen card and its
 * context note are the record.
 */
export const sweepExpiredAgentCards = async (deps: CardSweepDeps): Promise<string[]> => {
  const now = new Date()
  await deleteSpentSecureEntries(deps.prisma, now)
  const lapsed = await deps.prisma.agentCard.findMany({
    select: { id: true },
    take: 200,
    where: {
      OR: [
        { expiresAt: { lte: now, not: null }, status: 'open' },
        { status: 'open', waitRun: { is: { status: 'cancelled' } } },
        { waitRun: { is: { status: 'waiting_input', cancelRequestedAt: { not: null } } } },
        { status: 'cancelled', responseMessageId: null, waitRun: { is: { status: 'waiting_input' } } },
        { status: 'expired', waitRun: { is: { status: 'waiting_input' } } },
      ],
    },
  })

  const expired: string[] = []
  for (const candidate of lapsed) {
    if (await settleLapsedAgentCard(deps, candidate.id, now)) expired.push(candidate.id)
  }
  return expired
}

export const settleLapsedAgentCard = async (
  deps: CardSweepDeps, id: string, now: Date,
): Promise<boolean> => {
  const outcome = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM agent_cards WHERE id = ${id}::uuid FOR UPDATE`
    const card = await tx.agentCard.findUnique({
      where: { id },
      select: { ...CLOSED_CARD_SELECT, spec: true, waitRunId: true, status: true, responseMessageId: true,
        expiresAt: true, waitRun: { select: { status: true, cancelRequestedAt: true } } },
    })
    if (!card) return null
    const stopped = card.waitRun?.status === 'cancelled' || !!card.waitRun?.cancelRequestedAt
    let status = card.status
    if (status === 'open') {
      if (stopped) status = 'cancelled'
      else if (card.expiresAt && card.expiresAt <= now) status = 'expired'
      else return null
      await tx.agentCard.update({ where: { id }, data: { status } })
    }
    // A typed message can close a card and still continue its run.
    // Only an unanswered cancellation or an explicit Stop ends it.
    if (!stopped && status === 'cancelled' && card.responseMessageId) return null
    const reason = stopped ? 'cancelled' : status
    if (reason === 'resolved') return null
    const ended = card.waitRunId
      ? await endRunWaitingOnExpiredCard(tx, { ...card, waitRunId: card.waitRunId }, reason)
      : null
    if (status === card.status && !ended) return null
    return { card, ended, status }
  })
  if (!outcome) return false
  // After commit: a rolled-back expiry must not leave a drain or a notice
  // pointing at a run it never ended.
  const closed: ClosedAgentCard = { ...outcome.card, status: outcome.status }
  if (outcome.ended) {
    await drainPendingThreadMessagesBestEffort(deps.prisma, {
      agentId: outcome.ended.agentId,
      ...(outcome.ended.principalUserId ? { principalUserId: outcome.ended.principalUserId } : {}),
      threadId: outcome.ended.threadId,
    })
    await announceEndedRun(deps, closed, outcome.ended)
  }
  await announceClosedAgentCards(deps, [closed])
  return true
}

/**
 * Cancelling a run cancels the card it was waiting on: the person can no
 * longer answer a run that will never read the answer. Mirrors
 * `expirePendingToolApprovalsForRun`. Returns the cards it closed, for the
 * caller to announce once its own writes have committed.
 */
export const cancelAgentCardsForRun = async (
  prisma: Pick<PrismaClient, 'agentCard'>,
  runId: string,
): Promise<ClosedAgentCard[]> => {
  const cancelled = await prisma.agentCard.updateManyAndReturn({
    data: { status: 'cancelled' },
    select: CLOSED_CARD_SELECT,
    where: { status: 'open', waitRunId: runId },
  })
  return cancelled.map((card) => ({ ...card, status: 'cancelled' as const }))
}
