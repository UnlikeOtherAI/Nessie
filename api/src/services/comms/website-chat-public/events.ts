import { setTimeout as sleep } from 'node:timers/promises'

import type { PrismaClient } from '@prisma/client'
import type { WebsiteChatEvent } from '@nessie/schemas'

import {
  encodeWebsiteChatCursor,
  readConversationFacts,
  toWebsiteChatMessages,
  VISITOR_MESSAGE_SELECT,
  type WebsiteChatCursor,
} from './conversation.js'
import { snapshotOf, type AutoAgent } from './responder.js'

/*
 * The widget's long poll (docs/plans/2026-10-16-website-chat/api.md →
 * "Replies and events"). The API runs as N replicas and a reply is sent on
 * whichever one its author reached, so there is nothing in memory to wait on:
 * the request re-reads the store every 1.5 s until there is something to say,
 * the wait runs out, the visitor goes away or this server starts to drain.
 * The cursor carries what the previous answer reported, so the server holds
 * no state between polls.
 */

export const WEBSITE_CHAT_MAX_WAIT_MS = 25_000
const READ_EVERY_MS = 1_500
const EVENTS_PER_ANSWER = 100

export type EventsAnswer = { events: WebsiteChatEvent[]; cursor: string }

type PollInput = {
  prisma: PrismaClient
  conversationId: string
  /** The channel's automatic responder, read once for this request. */
  agent: AutoAgent | null
  /** Null polls from the beginning and reports the handling and state as news. */
  after: WebsiteChatCursor | null
  waitMs: number
  /** Aborted when the visitor's request goes away. */
  signal: AbortSignal
  waitForNextRead?: (ms: number, signal: AbortSignal) => Promise<void>
  /** Answer immediately when the server begins draining. */
  draining: () => boolean
}

const readOnce = async (input: PollInput, afterId: bigint): Promise<{ answer: EventsAnswer; lastId: bigint }> => {
  const [facts, rows] = await Promise.all([
    readConversationFacts(input.prisma, input.conversationId),
    input.prisma.commsWebsiteChatEvent.findMany({
      where: { conversationId: input.conversationId, id: { gt: afterId } },
      orderBy: { id: 'asc' },
      take: EVENTS_PER_ANSWER,
      select: { id: true, message: { select: VISITOR_MESSAGE_SELECT } },
    }),
  ])
  const lastId = rows.at(-1)?.id ?? afterId
  const snapshot = facts ? snapshotOf(facts, input.agent) : { handling: 'waiting' as const, state: 'resolved' as const }
  const messages = await toWebsiteChatMessages(input.prisma, rows.flatMap((row) => (row.message ? [row.message] : [])))
  const events: WebsiteChatEvent[] = messages.map((message) => ({ type: 'message', message }))
  if (input.after?.handling !== snapshot.handling) events.push({ type: 'handling', handling: snapshot.handling })
  if (input.after?.state !== snapshot.state) events.push({ type: 'state', state: snapshot.state })
  return { answer: { events, cursor: encodeWebsiteChatCursor({ eventId: lastId, ...snapshot }) }, lastId }
}

/** Answers as soon as there is a new message or a change of handling or state, or when the wait runs out. */
export const pollWebsiteChatEvents = async (input: PollInput): Promise<EventsAnswer> => {
  const deadline = Date.now() + Math.min(Math.max(input.waitMs, 0), WEBSITE_CHAT_MAX_WAIT_MS)
  const wait = input.waitForNextRead ?? ((ms, signal) => sleep(ms, undefined, { signal }))
  let afterId = input.after?.eventId ?? 0n
  for (;;) {
    const { answer, lastId } = await readOnce(input, afterId)
    afterId = lastId
    const remaining = deadline - Date.now()
    if (answer.events.length > 0 || remaining <= 0 || input.signal.aborted || input.draining()) return answer
    try {
      await wait(Math.min(READ_EVERY_MS, remaining), input.signal)
    } catch (error) {
      if (!input.signal.aborted) throw error
    }
  }
}
