import type { PrismaClient } from '@prisma/client'
import { TICKET_WORK_LIVE_STATUSES, type TicketWorkStartedAckJobPayload } from '@nessie/schemas'
import { ensureTicketWorkCard, prepareTicketCardRecipient } from '@nessie/team-admin/ticket-work-conversation'

/**
 * The agent's acknowledgement that ticket work started
 * (docs/standards/ticket-work.md → "Started-work acknowledgement";
 * docs/plans/2026-12-17-agent-conversation-organisation.md → D2).
 *
 * Every pickup queues `ticket-work.started-ack`, and this writes the work's
 * live "Started work" card in the project conversation of the DM that holds
 * it (`ensureTicketWorkCard`): a private agent's home for all its work,
 * whoever or whatever started it; the starter's DM for a shared agent's work;
 * nobody's for work a shared agent picked up unprompted. The card's id is
 * derived from the work and the conversation, so a retry, a second job or
 * news that arrived first leaves one card.
 */

export { ticketWorkStartedText } from '@nessie/team-admin/ticket-work-conversation'

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

export type TicketWorkStartedAckOutcome = 'posted' | 'already_posted' | 'skipped'

export const acknowledgeTicketWorkStarted = async (
  prisma: PrismaClient,
  payload: TicketWorkStartedAckJobPayload,
): Promise<TicketWorkStartedAckOutcome> => {
  const recipient = await prepareTicketCardRecipient(prisma, payload)
  return prisma.$transaction(async (tx): Promise<TicketWorkStartedAckOutcome> => {
    const work = await tx.agentTicketWork.findFirst({
      where: { id: payload.workId, organizationId: payload.organizationId },
      select: { status: true },
    })
    // Work that already ended before this ran has nothing to acknowledge; its end
    // news writes the card if nothing did.
    if (!work || !LIVE.has(work.status)) return 'skipped'
    const card = await ensureTicketWorkCard(tx, { organizationId: payload.organizationId, workId: payload.workId,
      push: 'normal', recipient })
    if (card.outcome !== 'card') return 'skipped'
    return card.created ? 'posted' : 'already_posted'
  })
}
