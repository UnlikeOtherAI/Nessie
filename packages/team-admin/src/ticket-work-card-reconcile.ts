import type { PrismaClient } from '@prisma/client'
import { ticketWorkQuestionKey } from '@nessie/executor-manage'
import { TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'

import { ensureTicketWorkCard } from './ticket-work-card.js'
import { postTicketWorkNews } from './ticket-work-news.js'

const BATCH = 100

/**
 * Existing ticket work gets the card new work would
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Data, "Existing
 * triggers and tickets"): each live piece of work of a private agent gets its
 * card in its owner's home's project conversation, and its open question as
 * news under it, without a push. A shared agent's work is left alone: its card
 * belongs to whoever started it, and today's General card already told them.
 *
 * Idempotent: the card and the question have derived ids, so a second run
 * writes nothing. Bounded batches in id order, one transaction per record.
 */
export const reconcileTicketWorkCards = async (
  prisma: PrismaClient,
): Promise<{ examined: number; cards: number; questions: number }> => {
  let examined = 0
  let cards = 0
  let questions = 0
  let after: string | undefined
  for (;;) {
    const batch = await prisma.agentTicketWork.findMany({
      where: { status: { in: [...TICKET_WORK_LIVE_STATUSES] }, agent: { visibility: 'private', deletedAt: null },
        ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' }, take: BATCH, select: { id: true, organizationId: true },
    })
    if (!batch.length) break
    for (const work of batch) {
      examined += 1
      const written = await prisma.$transaction(async (tx) => {
        const card = await ensureTicketWorkCard(tx, { organizationId: work.organizationId, workId: work.id, push: 'none' })
        if (card.outcome !== 'card') return { card: false, question: false }
        // Read under the card's lock, so a question settled meanwhile is either seen here or queued as news.
        const current = await tx.agentTicketWork.findUnique({ where: { id: work.id },
          select: { status: true, awaitingAnswerAt: true } })
        const open = current?.awaitingAnswerAt && (TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(current.status)
          ? current.awaitingAnswerAt : null
        const question = open ? await postTicketWorkNews(tx, { organizationId: work.organizationId, workId: work.id,
          event: 'question', key: ticketWorkQuestionKey(open), push: 'none' }) === 'posted' : false
        return { card: card.created, question }
      })
      if (written.card) cards += 1
      if (written.question) questions += 1
    }
    after = batch[batch.length - 1]!.id
    if (batch.length < BATCH) break
  }
  return { examined, cards, questions }
}
