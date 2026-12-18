import type { PrismaClient } from '@prisma/client'
import { ticketWorkQuestionKey } from '@nessie/executor-manage'
import { TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'

import { prepareTicketCardRecipient } from './ticket-work-card-room.js'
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
 * Work that already has a card anywhere in that DM — the General card written
 * before this change, or a card left behind by a move — gets nothing here,
 * neither a card nor its question; its next news goes under the General card,
 * or writes the fresh card after a move (`existing: 'skip'`).
 *
 * Idempotent: the card and the question have derived ids, so a second run
 * writes nothing. Bounded batches in id order, one transaction per record.
 * `organizationIds` limits it to those organisations (a test's own rows).
 */
export const reconcileTicketWorkCards = async (
  prisma: PrismaClient,
  options: { organizationIds?: readonly string[] } = {},
): Promise<{ examined: number; cards: number; questions: number }> => {
  let examined = 0
  let cards = 0
  let questions = 0
  let after: string | undefined
  for (;;) {
    const batch = await prisma.agentTicketWork.findMany({
      where: { status: { in: [...TICKET_WORK_LIVE_STATUSES] }, agent: { visibility: 'private', deletedAt: null },
        ...(options.organizationIds ? { organizationId: { in: [...options.organizationIds] } } : {}),
        ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' }, take: BATCH, select: { id: true, organizationId: true },
    })
    if (!batch.length) break
    for (const work of batch) {
      examined += 1
      const recipient = await prepareTicketCardRecipient(prisma,
        { organizationId: work.organizationId, workId: work.id })
      const written = await prisma.$transaction(async (tx) => {
        const card = await ensureTicketWorkCard(tx, { organizationId: work.organizationId, workId: work.id,
          push: 'none', existing: 'skip', recipient })
        // A card that was there already, wherever it is in the DM, means this work is not new to it.
        if (card.outcome !== 'card' || !card.created) return { card: false, question: false }
        // Read under the card's lock, so a question settled meanwhile is either seen here or queued as news.
        const current = await tx.agentTicketWork.findUnique({ where: { id: work.id },
          select: { status: true, awaitingAnswerAt: true } })
        const open = current?.awaitingAnswerAt
          && (TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(current.status)
          ? current.awaitingAnswerAt : null
        const question = open ? await postTicketWorkNews(tx, { organizationId: work.organizationId, workId: work.id,
          event: 'question', key: ticketWorkQuestionKey(open), push: 'none', existing: 'skip', recipient,
        }) === 'posted' : false
        return { card: true, question }
      })
      if (written.card) cards += 1
      if (written.question) questions += 1
    }
    after = batch[batch.length - 1]!.id
    if (batch.length < BATCH) break
  }
  return { examined, cards, questions }
}
