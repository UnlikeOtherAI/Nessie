import type { WebsiteChatEvent } from '@nessie/schemas'
import type { WebsiteChatConversationRef, WebsiteChatTransport } from '../index.js'

/*
 * The long poll: `events` with a 25 s wait while the panel is open, and a
 * 20 s wait every 60 s while it is closed. Opening the panel wakes the
 * pause; a failed call is retried after a short rest; stopping, or
 * watching another conversation, lets the in-flight call finish unheard.
 */

/**
 * The API's answer when this browser's conversation is no longer its own: the
 * token was replaced (another tab started a conversation) or the conversation
 * is gone. Retrying cannot help; the widget forgets it and offers a new one.
 */
export const isConversationGone = (detail: unknown): boolean =>
  detail instanceof Error && (detail.message === 'VISITOR_TOKEN_INVALID' || detail.message === 'NOT_FOUND')

export const OPEN_WAIT_MS = 25_000
export const CLOSED_WAIT_MS = 20_000
export const CLOSED_PAUSE_MS = 60_000
export const RETRY_MS = 5_000

export type Poller = {
  /** Polls from `cursor` — where the conversation's copy ends — or from the beginning when null. */
  watch(conversation: WebsiteChatConversationRef, cursor?: string | null): void
  stop(): void
  /** Ends a closed-panel pause early. */
  wake(): void
}

export const createPoller = (input: {
  transport: WebsiteChatTransport
  isOpen(): boolean
  onEvents(events: WebsiteChatEvent[]): void
  onError(detail: unknown): void
  /** The conversation is no longer this browser's; polling has stopped. */
  onGone(): void
}): Poller => {
  let generation = 0
  let current: WebsiteChatConversationRef | null = null
  let wakeSleeper: (() => void) | null = null

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer)
        wakeSleeper = null
        resolve()
      }
      const timer = setTimeout(finish, ms)
      wakeSleeper = finish
    })

  const run = async (
    conversation: WebsiteChatConversationRef,
    mine: number,
    from: string | null,
  ): Promise<void> => {
    let cursor: string | null = from
    while (mine === generation) {
      try {
        const wait = input.isOpen() ? OPEN_WAIT_MS : CLOSED_WAIT_MS
        const result = await input.transport.events(conversation, cursor, wait)
        if (mine !== generation) return
        if (result.cursor) cursor = result.cursor
        if (result.events.length > 0) input.onEvents(result.events)
      } catch (detail) {
        if (mine !== generation) return
        if (isConversationGone(detail)) {
          current = null
          generation += 1
          input.onGone()
          return
        }
        input.onError(detail)
        await sleep(RETRY_MS)
      }
      if (mine === generation && !input.isOpen()) await sleep(CLOSED_PAUSE_MS)
    }
  }

  return {
    watch: (conversation, cursor = null) => {
      if (
        current
        && current.conversationId === conversation.conversationId
        && current.visitorToken === conversation.visitorToken
      ) return
      current = conversation
      generation += 1
      wakeSleeper?.()
      void run(conversation, generation, cursor)
    },
    stop: () => {
      current = null
      generation += 1
      wakeSleeper?.()
    },
    wake: () => wakeSleeper?.(),
  }
}
