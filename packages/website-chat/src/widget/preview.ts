import type { WebsiteChatAvailability, WebsiteChatMessage } from '@nessie/schemas'
import type { WebsiteChatPreviewState } from '../index.js'
import { DEFAULT_DEMO_SCRIPT } from '../transport/demo.js'
import { initialState, type TimelineEntry, type WidgetState } from './state.js'

/*
 * The states a preview jumps to without a transport round-trip. The chat
 * states show the demo script as a conversation that happened over the
 * last few minutes; the preview conversation ref lets the composer keep
 * working against the demo transport afterwards.
 */

export const PREVIEW_CONVERSATION = { conversationId: 'preview', visitorToken: 'preview' }

const scriptMessages = (now: number): WebsiteChatMessage[] =>
  DEFAULT_DEMO_SCRIPT.map((turn, index) => ({
    id: `preview-${index}`,
    author: turn.author,
    authorName: turn.authorName ?? null,
    text: turn.text,
    at: new Date(now - (DEFAULT_DEMO_SCRIPT.length - index) * 60_000).toISOString(),
  }))

export const previewState = (
  preview: WebsiteChatPreviewState,
  availability: WebsiteChatAvailability,
  now: number,
): WidgetState => {
  const base = initialState(availability)
  const timeline: TimelineEntry[] = scriptMessages(now).map((message) => ({ kind: 'message', message }))
  const chat: WidgetState = {
    ...base,
    open: true,
    stage: 'chat',
    conversation: PREVIEW_CONVERSATION,
    timeline,
    handling: 'agent',
  }
  switch (preview) {
    case 'closed':
      return base
    case 'form':
      return { ...base, open: true }
    case 'offline':
      return { ...base, open: true, availability: 'leave_message' }
    case 'chat':
      return chat
    case 'handover':
      return {
        ...chat,
        handling: 'person',
        timeline: [...timeline, { kind: 'system', id: 'preview-handover', line: 'handedOver' }],
      }
    case 'resolved':
      return { ...chat, stage: 'resolved' }
  }
}
