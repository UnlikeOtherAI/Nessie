import type { Prisma } from '@prisma/client'
import { ticketWorkQuestionKey, ticketWorkStuckKey } from '@nessie/executor-manage'
import { derivedUuid, isJsonRecord } from '@nessie/runtime'
import {
  TICKET_WORK_LIVE_STATUSES, TICKET_WORK_NEWS_METADATA_KEY, UiLanguageSchema,
  type TicketWorkNews, type TicketWorkNewsJobPayload, type UiLanguage,
} from '@nessie/schemas'

import { persistAgentNoticeMessage } from './agent-notice-message.js'
import { ensureTicketWorkCard, lockTicketWorkCard } from './ticket-work-card.js'
import type { TicketCardAdmission } from './ticket-work-card-room.js'
import { lockTicketWorkRows, type LockedTicketWork } from './ticket-work-card-rows.js'
import { ticketWorkNewsText } from './ticket-work-news-text.js'

export { MOVED_TICKET_PHRASE, ticketWorkNewsText } from './ticket-work-news-text.js'

/**
 * A job records an occurrence, including terminal events that can race pickup.
 * All occurrences ensure the card exists. Only a current question warrants
 * a separate reply. Its id is stable across retries and conversation moves.
 */

type Tx = Prisma.TransactionClient

/** The news reply's id: one per piece of work and occurrence. */
export const ticketWorkNewsMessageId = (workId: string, key: string): string =>
  derivedUuid(['ticket-work-news', workId, key])

/** Hosted identity and its preferences belong to UOA: a local preference is read only in local mode. */
const localLanguage = async (tx: Tx, userId: string): Promise<UiLanguage> => {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { uoaSub: true, preferences: true } })
  const preferred = user?.uoaSub === null && isJsonRecord(user.preferences)
    ? UiLanguageSchema.safeParse(user.preferences['language']).data : undefined
  return preferred ?? 'en-GB'
}

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

/**
 * Whether this news still says something true of the work as locked: a
 * question only while that very question is open (the work is live and its
 * `awaitingAnswerAt` is the key's); a parking only while the work is still in
 * that same parking — parked for a reason only a person can clear, at the
 * instant the key names (`stuckAt`), so a quiet parking since, or another
 * stuck parking, lets no older job post. An end is history and always stands.
 */
const stillCurrent = (work: LockedTicketWork['work'], input: TicketWorkNewsJobPayload): boolean => {
  if (input.event === 'stuck') {
    return work.status === 'parked' && work.stuckAt !== null && ticketWorkStuckKey(work.stuckAt) === input.key
  }
  if (input.event === 'question') {
    return LIVE.has(work.status) && work.awaitingAnswerAt !== null
      && ticketWorkQuestionKey(work.awaitingAnswerAt) === input.key
  }
  return true
}

export type TicketWorkNewsOutcome = 'posted' | 'already_posted' | 'skipped'

/** Recheck the recipient, current question and card under the same locks before posting. */
export const postTicketWorkNews = async (
  tx: Tx,
  input: TicketWorkNewsJobPayload & TicketCardAdmission & { push: 'none' | 'normal'; existing?: 'reuse' | 'skip' },
): Promise<TicketWorkNewsOutcome> => {
  const messageId = ticketWorkNewsMessageId(input.workId, input.key)
  await lockTicketWorkCard(tx, input.workId)
  if (await tx.message.findUnique({ where: { id: messageId }, select: { id: true } })) return 'already_posted'
  const locked = await lockTicketWorkRows(tx, input)
  if (!locked || !stillCurrent(locked.work, input)) return 'skipped'
  const card = await ensureTicketWorkCard(tx, { organizationId: input.organizationId, workId: input.workId,
    push: 'none', existing: input.existing ?? 'reuse', locked, recipient: input.recipient })
  if (card.outcome !== 'card') return 'skipped'
  // The card reads current state and history. A terminal job can beat its start job,
  // so ensure the card even for an end. Only a question opens a reply exchange.
  if (!card.ticketReadable) return 'skipped'
  if (input.event !== 'question') return card.created ? 'posted' : 'already_posted'
  const news: TicketWorkNews = {
    schemaVersion: 1, workId: input.workId, taskId: locked.work.taskId, event: input.event,
  }
  await persistAgentNoticeMessage(tx, {
    messageId,
    agentId: card.agentId,
    channelId: card.channelId,
    threadId: card.threadId,
    organizationId: input.organizationId,
    content: ticketWorkNewsText({
      event: input.event,
      title: card.ticketReadable ? locked.task.title : null,
      ticketReadable: card.ticketReadable,
      pullRequestUrl: locked.work.pullRequestUrl,
      language: await localLanguage(tx, card.personUserId),
    }),
    basis: card.basis,
    privateSources: [],
    metadata: { [TICKET_WORK_NEWS_METADATA_KEY]: news },
    rootMessageId: card.messageId,
    push: input.push,
  })
  return 'posted'
}
