import type { CommsConversationDetail } from '@nessie/schemas'

import { isMetaProvider } from '../../../facades/comms/provider-names'
import { isReplyWindowClosed } from './reply-window'

/*
 * The typing bubble a Facebook or Instagram customer sees while the person
 * holding their conversation writes (docs/standards/clients-meta-channels.md,
 * Sending). Pure, so the throttle is pinned by a test; `useCustomerTyping`
 * sends what it decides.
 */

type Stream = CommsConversationDetail['conversation']['streams'][number]

/** Meta drops the bubble after about 20 seconds; a person still typing renews it no sooner. */
export const TYPING_RENEW_MS = 20_000

/** The stream the bubble is up on, and when it was last sent; null while it is down. */
export type TypingState = { streamId: string; sentAt: number } | null
export type TypingSignal = { streamId: string; typing: boolean }

/**
 * Whether this stream's customer may be shown the bubble: Facebook or
 * Instagram, inside Meta's standard 24-hour window. The Human Agent days are
 * for messages, so an extended window shows nothing. The server decides
 * again; this only keeps the composer from asking where it would be refused.
 */
export const typingAllowed = (stream: Stream | undefined, now: Date): stream is Stream =>
  Boolean(stream && isMetaProvider(stream.provider) && stream.replyWindow.state === 'open'
    && !stream.replyWindow.extended && !isReplyWindowClosed(stream.replyWindow, now))

/**
 * What one edit of the draft sends. Text on an allowed stream puts the bubble
 * up, and renews it once it would have lapsed; an empty draft, another
 * stream or no allowed stream takes it down — unless it has already lapsed
 * by itself. `streamId: null` with no text is how sending or leaving ends it.
 */
export const typingStep = (
  state: TypingState,
  draft: { streamId: string | null; hasText: boolean },
  now: number,
): { state: TypingState; signals: TypingSignal[] } => {
  const signals: TypingSignal[] = []
  let next = state
  if (next && (!draft.hasText || draft.streamId !== next.streamId)) {
    if (now - next.sentAt < TYPING_RENEW_MS) signals.push({ streamId: next.streamId, typing: false })
    next = null
  }
  if (draft.hasText && draft.streamId && (!next || now - next.sentAt >= TYPING_RENEW_MS)) {
    signals.push({ streamId: draft.streamId, typing: true })
    next = { streamId: draft.streamId, sentAt: now }
  }
  return { state: next, signals }
}
