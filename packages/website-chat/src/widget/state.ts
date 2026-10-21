import type {
  WebsiteChatAvailability,
  WebsiteChatConversation,
  WebsiteChatEvent,
  WebsiteChatHandling,
  WebsiteChatMessage,
} from '@nessie/schemas'
import type { WebsiteChatConversationRef } from '../index.js'

/*
 * Everything the widget draws comes from this one state, and only the
 * reducer changes it. The stages are the visitor's path: `form` before the
 * first message (the pre-chat card, when intake asks for anything), `chat`
 * once a conversation exists, `resolved` when the team closed it.
 */

export type WidgetStage = 'form' | 'chat' | 'resolved'

export type TimelineEntry =
  | { kind: 'message'; message: WebsiteChatMessage }
  | { kind: 'system'; id: string; line: 'handedOver' }
  | { kind: 'system'; id: string; line: 'joined'; name: string }

export type WidgetState = {
  open: boolean
  stage: WidgetStage
  availability: WebsiteChatAvailability
  conversation: WebsiteChatConversationRef | null
  /** Where the conversation's copy ends, so polling starts after it; null before a conversation or a preview. */
  cursor: string | null
  timeline: TimelineEntry[]
  /** Null until a conversation exists. */
  handling: WebsiteChatHandling | null
  typing: boolean
  /** A team message arrived while the panel was closed. */
  unread: boolean
  sending: boolean
  /** The last send failed; the composer keeps the text and offers Retry. */
  failed: boolean
}

export type WidgetAction =
  | { type: 'open' }
  | { type: 'close' }
  | { type: 'toggle' }
  | { type: 'availability'; availability: WebsiteChatAvailability }
  /** A conversation started or resumed: the server's copy replaces the timeline. */
  | { type: 'conversation'; conversation: WebsiteChatConversation }
  | { type: 'sending' }
  | { type: 'sent'; message: WebsiteChatMessage }
  | { type: 'sendFailed' }
  /** The server sent the form back to be answered again: nothing failed, and the composer keeps the text. */
  | { type: 'askAgain' }
  | { type: 'event'; event: WebsiteChatEvent }
  /** "Start a new conversation": back to the form, the panel stays open. */
  | { type: 'reset' }
  /** A preview state, built in preview.ts. */
  | { type: 'replace'; state: WidgetState }

export const initialState = (availability: WebsiteChatAvailability): WidgetState => ({
  open: false,
  stage: 'form',
  availability,
  conversation: null,
  cursor: null,
  timeline: [],
  handling: null,
  typing: false,
  unread: false,
  sending: false,
  failed: false,
})

const hasMessage = (timeline: readonly TimelineEntry[], id: string): boolean =>
  timeline.some((entry) => entry.kind === 'message' && entry.message.id === id)

const personSeen = (timeline: readonly TimelineEntry[], name: string): boolean =>
  timeline.some(
    (entry) => entry.kind === 'message' && entry.message.author === 'person' && entry.message.authorName === name,
  )

/** Appends a message once; a person's first message is preceded by "<name> joined". */
const appendMessage = (timeline: readonly TimelineEntry[], message: WebsiteChatMessage): TimelineEntry[] => {
  if (hasMessage(timeline, message.id)) return [...timeline]
  const next = [...timeline]
  if (message.author === 'person' && message.authorName && !personSeen(timeline, message.authorName)) {
    next.push({ kind: 'system', id: `system-${next.length}`, line: 'joined', name: message.authorName })
  }
  next.push({ kind: 'message', message })
  return next
}

const timelineOf = (messages: readonly WebsiteChatMessage[]): TimelineEntry[] =>
  messages.reduce<TimelineEntry[]>((timeline, message) => appendMessage(timeline, message), [])

const applyEvent = (state: WidgetState, event: WebsiteChatEvent): WidgetState => {
  switch (event.type) {
    case 'message': {
      const fromTeam = event.message.author !== 'visitor'
      const seen = hasMessage(state.timeline, event.message.id)
      return {
        ...state,
        timeline: appendMessage(state.timeline, event.message),
        typing: fromTeam ? false : state.typing,
        unread: state.unread || (fromTeam && !seen && !state.open),
      }
    }
    case 'typing':
      return { ...state, typing: event.typing }
    case 'handling': {
      const handedOver = event.handling === 'person' && state.handling !== 'person'
      return {
        ...state,
        handling: event.handling,
        timeline: handedOver
          ? [...state.timeline, { kind: 'system', id: `system-${state.timeline.length}`, line: 'handedOver' }]
          : state.timeline,
      }
    }
    case 'state':
      return event.state === 'resolved'
        ? { ...state, stage: 'resolved', typing: false, sending: false, failed: false }
        : { ...state, stage: 'chat' }
  }
}

export const reduce = (state: WidgetState, action: WidgetAction): WidgetState => {
  switch (action.type) {
    case 'open':
      return { ...state, open: true, unread: false }
    case 'close':
      return { ...state, open: false }
    case 'toggle':
      return state.open ? { ...state, open: false } : { ...state, open: true, unread: false }
    case 'availability':
      return { ...state, availability: action.availability }
    case 'conversation': {
      const { conversationId, visitorToken, state: conversationState, handling, messages } = action.conversation
      return {
        ...state,
        stage: conversationState === 'resolved' ? 'resolved' : 'chat',
        conversation: { conversationId, visitorToken },
        cursor: action.conversation.cursor,
        timeline: timelineOf(messages),
        handling,
        typing: false,
        sending: false,
        failed: false,
      }
    }
    case 'sending':
      return { ...state, sending: true, failed: false }
    case 'sent':
      return { ...state, timeline: appendMessage(state.timeline, action.message), sending: false, failed: false }
    case 'sendFailed':
      return { ...state, sending: false, failed: true }
    case 'askAgain':
      return { ...state, sending: false, failed: false }
    case 'event':
      return applyEvent(state, action.event)
    case 'reset':
      return {
        ...state,
        stage: 'form',
        conversation: null,
        cursor: null,
        timeline: [],
        handling: null,
        typing: false,
        unread: false,
        sending: false,
        failed: false,
      }
    case 'replace':
      return action.state
  }
}
