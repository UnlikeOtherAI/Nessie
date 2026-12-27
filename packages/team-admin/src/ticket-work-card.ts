import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { derivedUuid, insertMessageBasis, isJsonRecord } from '@nessie/runtime'
import { readTicketProgress, TICKET_WORK_STARTED_METADATA_KEY, type TicketWorkStarted } from '@nessie/schemas'

import { persistAgentNoticeMessage, SCHEDULED_MESSAGE_PUBLISH_TOPIC } from './agent-notice-message.js'
import { ensureBoundConversation } from './agent-source-conversation.js'
import { resolveTaskHomeBoard } from './board-placement.js'
import type { TicketCardAdmission } from './ticket-work-card-room.js'
import { ticketWorkCardRoom, type TicketWorkCardRefusal, type TicketWorkCardRoom } from './ticket-work-card-room.js'
import { lockTicketWorkRows, type LockedTicketWork } from './ticket-work-card-rows.js'

/**
 * A piece of ticket work's "Started work" card in an agent DM
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2;
 * docs/standards/ticket-work.md → "Started-work acknowledgement").
 *
 * The card lives in the DM's project conversation, one per (DM, agent,
 * project), opened by `ensureBoundConversation`. Its id is derived from the work
 * and that conversation, so a retry, a second job or a racing writer finds the
 * one already written, and after a move the next writer posts a fresh card in
 * the new conversation. Only questions get replies under it (`ticket-work-news.ts`).
 *
 * Two cards written before that stay the card:
 * - work started before this change has its card in General with
 *   `id = work.id`: while it is in the same DM and not deleted, news goes
 *   under it and nothing writes a second one;
 * - a card the person deleted mutes that work's news in the DM: no reply under
 *   a deleted root, no new card, no push.
 */

export type { TicketWorkCardRefusal } from './ticket-work-card-room.js'

const TITLE_MAX_CHARS = 120

type Tx = Prisma.TransactionClient

/**
 * A name the card and its news show (a ticket's title, a board's, a
 * project's): data, never markdown. One line, cut short, in a code span (its
 * own backticks become quotes), so it can neither format nor link anything.
 * Null when there is nothing to show.
 */
const dataSpan = (text: string | null): string | null => {
  const line = (text ?? '').replace(/\s+/g, ' ').replace(/`/g, '\'').trim()
  const cut = line.length > TITLE_MAX_CHARS ? `${line.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…` : line
  return cut ? `\`${cut}\`` : null
}

/** A ticket's title as the card and its news show it (`dataSpan`). */
export const ticketTitleSpan = (title: string | null): string => dataSpan(title) ?? 'an untitled ticket'

/** A ticket's title as its news shows it, or null when it has none: each language names an untitled ticket itself. */
export const ticketTitleDataSpan = (title: string | null): string | null => dataSpan(title)

/** What the card says, and what the agent later reads it as: never words of the agent's own. */
export const ticketWorkStartedText = (input: {
  title: string | null
  externalKey: string | null
  boardName: string | null
  projectName: string
}): string => {
  const key = input.externalKey?.trim()
  const ticket = [ticketTitleSpan(input.title), key ? `(${key})` : null].filter(Boolean).join(' ')
  const project = dataSpan(input.projectName) ?? 'its project'
  const board = dataSpan(input.boardName)
  const place = board ? `on ${board} in ${project}` : `in ${project}`
  return `Started work on ${ticket} ${place}.`
}

// Both the chat writer and the assignment writer take this lock before choosing a pointer.
export const lockProgressCard = async (tx: Tx, threadId: string, agentId: string, taskId: string) => {
  const id = derivedUuid(['ticket-progress', threadId, agentId, taskId])
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`
  return id
}

/** The first assignment creates this id. A later one keeps the original message and its replies. */
export const ticketWorkCardMessageId = (workId: string, threadId: string): string =>
  derivedUuid(['ticket-work-card', workId, threadId])

/**
 * Serialises every writer of one piece of work's card and news, in any DM, for
 * the rest of the transaction: taken before any of them is read. The card's
 * deletion (`softDeleteMessage`) and a person's steer under it
 * (`forwardTicketSteer`, after its own per-message lock) take it too, before
 * any row, so the order is the same everywhere: this lock, then rows.
 */
export const lockTicketWorkCard = async (tx: Tx, workId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ticket-work-card:${workId}`}, 0))`
}

export type TicketWorkCardOutcome =
  | ({ outcome: 'card'; messageId: string; threadId: string; created: boolean } & TicketWorkCardRoom)
  | { outcome: 'none'; reason: TicketWorkCardRefusal }

/** Every card of this work in the DM, the legacy General one and deleted ones included, newest first. */
const cardsInRoom = (tx: Tx, room: TicketWorkCardRoom, workId: string) => tx.message.findMany({
  where: {
    thread: { channelId: room.channelId }, agentId: room.agentId, role: 'assistant', rootMessageId: null,
    metadata: { path: [TICKET_WORK_STARTED_METADATA_KEY, 'workId'], equals: workId },
  },
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  select: { id: true, threadId: true, deletedAt: true },
})

/**
 * The work's card, written in its project conversation if it is missing.
 *
 * - `existing: 'reuse'` (the acknowledgement and news): a card in the current
 *   project conversation, or the legacy General one, is the card; otherwise a
 *   fresh one is written there — after a move, in the new conversation.
 * - `existing: 'skip'` (bringing existing work over): work that has a card
 *   anywhere in the DM gets nothing new; its next news writes the fresh card.
 *
 * Ended work still gets one when news arrives for it, so news never arrives
 * without a card; only the acknowledgement asks for live work first. A ticket
 * the person can no longer open gets no new card: an old card cannot deliver a question about it either.
 *
 * Everything is decided and written from one read of the ticket and the work
 * under their row locks (`lockTicketWorkRows`); news passes the read it made.
 */
export const ensureTicketWorkCard = async (
  tx: Tx,
  input: TicketCardAdmission & { organizationId: string; workId: string; push: 'none'
    existing?: 'reuse' | 'skip'; locked?: LockedTicketWork },
): Promise<TicketWorkCardOutcome> => {
  await lockTicketWorkCard(tx, input.workId)
  const locked = input.locked ?? await lockTicketWorkRows(tx, input)
  if (!locked) return { outcome: 'none', reason: 'nobody' }
  const { work, task } = locked
  const room = await ticketWorkCardRoom(tx, { organizationId: input.organizationId, work,
    ticketProjectId: task.projectId, recipient: input.recipient })
  if ('refusal' in room) return { outcome: 'none', reason: room.refusal }
  const cards = await cardsInRoom(tx, room, work.id)
  if (cards.some((card) => card.deletedAt)) return { outcome: 'none', reason: 'muted' }
  const found = (card: { id: string; threadId: string }) =>
    ({ outcome: 'card' as const, messageId: card.id, threadId: card.threadId, created: false, ...room })
  const legacy = cards.find((card) => card.id === work.id)
  if (legacy) return found(legacy)
  const binding = await tx.agentConversationBinding.findFirst({
    where: { channelId: room.channelId, agentId: room.agentId, kind: 'project', projectId: work.projectId },
    select: { threadId: true },
  })
  const here = binding && cards.find((card) => card.threadId === binding.threadId)
  if (here) return found(here)
  if (cards.length > 0 && input.existing === 'skip') return { outcome: 'none', reason: 'card_elsewhere' }
  if (!room.ticketReadable) {
    const previous = cards[0]
    return previous ? found(previous) : { outcome: 'none', reason: 'ticket_moved_away' }
  }

  const bound = await ensureBoundConversation(tx, {
    channelId: room.channelId, agentId: room.agentId, personUserId: room.personUserId,
    kind: 'project', projectId: work.projectId,
  })
  if (bound.outcome === 'refused') return { outcome: 'none', reason: 'unavailable' }
  await lockProgressCard(tx, bound.threadId, work.agentId, work.taskId)
  const messageId = ticketWorkCardMessageId(work.id, bound.threadId)
  const raced = cards.find((card) => card.id === messageId)
  if (raced) return found(raced)

  // A conversation can mention a ticket before work starts. Bind that pointer in place.
  // A retry from a retired assignment must never take a newer card back.
  const prior = await tx.message.findFirst({
    where: { threadId: bound.threadId, role: 'assistant', agentId: work.agentId,
      rootMessageId: null, deletedAt: null,
      metadata: { path: [TICKET_WORK_STARTED_METADATA_KEY, 'taskId'], equals: task.id } },
    select: { id: true, threadId: true, metadata: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const started: TicketWorkStarted = { schemaVersion: 1, workId: work.id, taskId: work.taskId }
  if (prior && isJsonRecord(prior.metadata)) {
    const pointer = readTicketProgress(prior.metadata)
    if (pointer?.schemaVersion === 1) {
      if (pointer.workId === work.id) return found(prior)
      const previous = await tx.agentTicketWork.findUnique({ where: { id: pointer.workId },
        select: { endedAt: true, projectId: true } })
      if (!previous?.endedAt || previous.projectId !== work.projectId || !await tx.agentTicketWork.findFirst({
        where: { id: work.id, startedAt: { gte: previous.endedAt } }, select: { id: true },
      })) return { outcome: 'none', reason: 'unavailable' }
    }
    const changed = await tx.message.updateMany({
      where: { id: prior.id, deletedAt: null, metadata: { equals: prior.metadata as Prisma.InputJsonObject } },
      data: { metadata: { ...prior.metadata, [TICKET_WORK_STARTED_METADATA_KEY]: started } as Prisma.InputJsonObject,
        createdAt: new Date() },
    })
    if (!changed.count) return { outcome: 'none', reason: 'unavailable' }
    await insertMessageBasis(tx, { messageId: prior.id, organizationId: work.organizationId, basis: room.basis })
    await enqueueQueueJob(tx, { topic: SCHEDULED_MESSAGE_PUBLISH_TOPIC,
      idempotencyKey: `ticket-bound:${prior.id}:${work.id}`, payload: { messageId: prior.id, boundWorkId: work.id } })
    return { ...found(prior), created: true }
  }

  // The place named is the ticket's own, as locked: its board is in its current project.
  const project = await tx.project.findUnique({ where: { id: room.ticketProjectId }, select: { name: true } })
  if (!project) return { outcome: 'none', reason: 'unavailable' }
  const board = await resolveTaskHomeBoard(tx, task)
  const boardName = board
    ? (await tx.board.findUnique({ where: { id: board.id }, select: { name: true } }))?.name
    : null
  await persistAgentNoticeMessage(tx, {
    messageId,
    agentId: work.agentId,
    channelId: room.channelId,
    threadId: bound.threadId,
    organizationId: input.organizationId,
    content: ticketWorkStartedText({
      title: task.title,
      externalKey: task.externalKey,
      boardName: boardName ?? null,
      projectName: project.name,
    }),
    basis: room.basis,
    privateSources: [],
    metadata: { [TICKET_WORK_STARTED_METADATA_KEY]: started },
    push: 'none',
  })
  return { outcome: 'card', messageId, threadId: bound.threadId, created: true, ...room }
}
