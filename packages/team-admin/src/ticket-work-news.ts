import { Prisma } from '@prisma/client'
import { ticketWorkQuestionKey } from '@nessie/executor-manage'
import { derivedUuid, isJsonRecord } from '@nessie/runtime'
import {
  TICKET_WORK_LIVE_STATUSES, TICKET_WORK_NEWS_METADATA_KEY, UiLanguageSchema,
  type TicketWorkNews, type TicketWorkNewsEvent, type TicketWorkNewsJobPayload, type UiLanguage,
} from '@nessie/schemas'

import { persistAgentNoticeMessage } from './agent-notice-message.js'
import { ensureTicketWorkCard, lockTicketWorkCard, ticketTitleSpan } from './ticket-work-card.js'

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
 * Whether this news still says something true, read under the card's lock
 * and the work's row lock: a question only while that very question is open
 * (the work is live and its `awaitingAnswerAt` is the key's), a parking only
 * while the work is still parked. An end is history and always stands.
 */
const stillCurrent = async (tx: Tx, input: TicketWorkNewsJobPayload): Promise<boolean> => {
  if (input.event !== 'question' && input.event !== 'stuck') return true
  const [work] = await tx.$queryRaw<Array<{ status: string; awaiting_answer_at: Date | null }>>(Prisma.sql`
    SELECT status, awaiting_answer_at FROM agent_ticket_work WHERE id = ${input.workId}::uuid FOR SHARE`)
  if (!work) return false
  if (input.event === 'stuck') return work.status === 'parked'
  return LIVE.has(work.status) && work.awaiting_answer_at !== null
    && ticketWorkQuestionKey(work.awaiting_answer_at) === input.key
}

export type TicketWorkNewsOutcome = 'posted' | 'already_posted' | 'skipped'

/**
 * Post one piece of news under the work's card, writing the card first when
 * it is missing in the project conversation (quietly: the news is what pushes).
 * `push: 'none'` brings existing work over without waking anyone. Nothing is
 * posted under a card the person deleted, and for a ticket that moved to a
 * project they cannot open only an end is posted, under a card that exists.
 */
export const postTicketWorkNews = async (
  tx: Tx,
  input: TicketWorkNewsJobPayload & { push: 'none' | 'normal'; existing?: 'reuse' | 'skip' },
): Promise<TicketWorkNewsOutcome> => {
  const messageId = ticketWorkNewsMessageId(input.workId, input.key)
  await lockTicketWorkCard(tx, input.workId)
  if (await tx.message.findUnique({ where: { id: messageId }, select: { id: true } })) return 'already_posted'
  if (!await stillCurrent(tx, input)) return 'skipped'
  const card = await ensureTicketWorkCard(tx, { organizationId: input.organizationId, workId: input.workId,
    push: 'none', existing: input.existing ?? 'reuse' })
  if (card.outcome !== 'card') return 'skipped'
  const ended = input.event === 'finished' || input.event === 'cancelled' || input.event === 'merged'
  if (!card.ticketReadable && !ended) return 'skipped'
  const work = await tx.agentTicketWork.findUniqueOrThrow({
    where: { id: input.workId },
    select: { taskId: true, pullRequestUrl: true, task: { select: { title: true } } },
  })
  const news: TicketWorkNews = { schemaVersion: 1, workId: input.workId, taskId: work.taskId, event: input.event }
  await persistAgentNoticeMessage(tx, {
    messageId,
    agentId: card.agentId,
    channelId: card.channelId,
    threadId: card.threadId,
    organizationId: input.organizationId,
    content: ticketWorkNewsText({
      event: input.event,
      title: card.ticketReadable ? work.task.title : null,
      ticketReadable: card.ticketReadable,
      pullRequestUrl: work.pullRequestUrl,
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
