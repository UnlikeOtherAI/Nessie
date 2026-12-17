import type { Prisma } from '@prisma/client'
import { ticketWorkQuestionKey, ticketWorkStuckKey } from '@nessie/executor-manage'
import { derivedUuid, isJsonRecord } from '@nessie/runtime'
import {
  TICKET_WORK_LIVE_STATUSES, TICKET_WORK_NEWS_METADATA_KEY, UiLanguageSchema,
  type TicketWorkNews, type TicketWorkNewsEvent, type TicketWorkNewsJobPayload, type UiLanguage,
} from '@nessie/schemas'

import { persistAgentNoticeMessage } from './agent-notice-message.js'
import { ensureTicketWorkCard, lockTicketWorkCard, ticketTitleSpan } from './ticket-work-card.js'
import { lockTicketWorkRows, type LockedTicketWork } from './ticket-work-card-rows.js'

/**
 * A piece of ticket work's news: a reply under its card in the project
 * conversation (docs/plans/2026-12-17-agent-conversation-organisation.md → D2
 * "The news"). Each state is settled in one place, which queues its news in
 * the same transaction (`enqueueTicketWorkNews`, in `@nessie/executor-manage`
 * beside those writers): a question in `applyTicketWorkAgentComment`, a
 * parking only a person can clear (`stuck`) where it parks, an end in
 * `endTicketWork` unless a bulk teardown ended it. The reply's id is derived
 * from the work and the occurrence, never the conversation, so a retry posts
 * nothing twice even after a move; a move in between gets a fresh card in the
 * new conversation first.
 */

type Tx = Prisma.TransactionClient

/** The news reply's id: one per piece of work and occurrence. */
export const ticketWorkNewsMessageId = (workId: string, key: string): string =>
  derivedUuid(['ticket-work-news', workId, key])

const englishMerged = (ticket: string, href: string) => `Moved ${ticket} to Done after the [pull request](${href}) merged.`
const mergedNotice: Record<UiLanguage, (ticket: string, href: string) => string> = {
  'en-GB': englishMerged,
  'en-US': englishMerged,
  cs: (ticket, href) => `Po sloučení [pull requestu](${href}) je ${ticket} ve sloupci Hotovo.`,
  de: (ticket, href) => `${ticket} steht nach dem Merge des [Pull Requests](${href}) in der Spalte „Erledigt“.`,
  es: (ticket, href) => `${ticket} está en la columna de completados tras la fusión de la [pull request](${href}).`,
  fr: (ticket, href) => `${ticket} est passé dans la colonne Terminés après la fusion de la [pull request](${href}).`,
  it: (ticket, href) => `${ticket} è nella colonna Completati dopo il merge della [pull request](${href}).`,
}

/** How news names a ticket that moved to a project its reader cannot open: no ticket text. */
export const MOVED_TICKET_PHRASE = 'a ticket that moved to another project'

/**
 * What each piece of news says. `title` null with `ticketReadable` false names
 * the ticket only as one that moved away, and a merge then carries no link.
 */
export const ticketWorkNewsText = (input: {
  event: TicketWorkNewsEvent
  title: string | null
  ticketReadable: boolean
  pullRequestUrl: string | null
  language: UiLanguage
}): string => {
  const ticket = input.ticketReadable ? ticketTitleSpan(input.title) : MOVED_TICKET_PHRASE
  switch (input.event) {
    case 'question': return `I asked a question on ${ticket} and I'm waiting for an answer on the ticket.`
    case 'stuck': return `Work on ${ticket} is stuck until a person looks at it. The ticket says why.`
    case 'finished': return `Finished work on ${ticket}.`
    case 'cancelled': return `Stopped work on ${ticket}.`
    case 'merged': return input.pullRequestUrl && input.ticketReadable
      ? mergedNotice[input.language](ticket, input.pullRequestUrl)
      : `Finished work on ${ticket}: its pull request merged.`
  }
}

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

/**
 * Post one piece of news under the work's card, writing the card first when
 * it is missing in the project conversation (quietly: the news is what pushes).
 * `push: 'none'` brings existing work over without waking anyone. Nothing is
 * posted under a card the person deleted, and for a ticket that moved to a
 * project they cannot open only an end is posted, under a card that exists.
 * Whether it is still true, who may read it, its stamp and its words all come
 * from one read of the ticket and the work under their row locks.
 */
export const postTicketWorkNews = async (
  tx: Tx,
  input: TicketWorkNewsJobPayload & { push: 'none' | 'normal'; existing?: 'reuse' | 'skip' },
): Promise<TicketWorkNewsOutcome> => {
  const messageId = ticketWorkNewsMessageId(input.workId, input.key)
  await lockTicketWorkCard(tx, input.workId)
  if (await tx.message.findUnique({ where: { id: messageId }, select: { id: true } })) return 'already_posted'
  const locked = await lockTicketWorkRows(tx, input)
  if (!locked || !stillCurrent(locked.work, input)) return 'skipped'
  const card = await ensureTicketWorkCard(tx, { organizationId: input.organizationId, workId: input.workId,
    push: 'none', existing: input.existing ?? 'reuse', locked })
  if (card.outcome !== 'card') return 'skipped'
  const ended = input.event === 'finished' || input.event === 'cancelled' || input.event === 'merged'
  if (!card.ticketReadable && !ended) return 'skipped'
  const news: TicketWorkNews = { schemaVersion: 1, workId: input.workId, taskId: locked.work.taskId, event: input.event }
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
      language: input.event === 'merged' ? await localLanguage(tx, card.personUserId) : 'en-GB',
    }),
    basis: card.basis,
    privateSources: [],
    metadata: { [TICKET_WORK_NEWS_METADATA_KEY]: news },
    rootMessageId: card.messageId,
    push: input.push,
  })
  return 'posted'
}
