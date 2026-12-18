import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { TICKET_WORK_NEWS_TOPIC, type TicketWorkNewsJobPayload } from '@nessie/schemas'

/**
 * Queue a piece of ticket work's news (`ticket-work.news`) in the transaction
 * that settled the state it reports, so it is posted once that commits and
 * never when it rolls back. The worker posts it under the work's card in its
 * project conversation (`postTicketWorkNews` in `@nessie/team-admin`).
 */
export const enqueueTicketWorkNews = async (
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  payload: TicketWorkNewsJobPayload,
): Promise<void> => {
  await enqueueQueueJob(tx, {
    topic: TICKET_WORK_NEWS_TOPIC,
    idempotencyKey: `ticket-work-news:${payload.workId}:${payload.key}`,
    payload,
  })
}

/** The occurrence key of a question asked at `at` (the comment's own time); an end's is `end`. */
export const ticketWorkQuestionKey = (at: Date): string => `question:${at.getTime()}`

/** The occurrence key of work parked at `at` for a reason only a person can clear. */
export const ticketWorkStuckKey = (at: Date): string => `stuck:${at.getTime()}`
