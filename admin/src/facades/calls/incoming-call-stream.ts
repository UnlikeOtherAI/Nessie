// What the shared `/api/events/stream` fan-out means for a ringing phone.
//
// Kept apart from `IncomingCallProvider` so "does a replayed ring make sound?"
// is answerable without a fetch, a token, or a fake DOM — the same reason the
// stream's own subscriber side lives in `realtime/event-stream-fanout.ts`.

import { WsEventSchema, type CallIncomingEvent } from '@nessie/schemas'
import type { SseFrame } from '../../lib/sse'
import type { EventStreamConnection } from '../realtime/event-stream-fanout'
import type { IncomingCallEvent } from './incoming-call-reducer'

export const parseIncomingCallEvent = (frame: SseFrame): IncomingCallEvent | null => {
  if (!frame.data || !frame.event?.startsWith('call.')) return null
  try {
    const parsed = WsEventSchema.safeParse(JSON.parse(frame.data))
    if (!parsed.success || parsed.data.event !== frame.event) return null
    if (parsed.data.event === 'call.incoming') {
      return { data: parsed.data.data, event: 'call.incoming' }
    }
    if (parsed.data.event === 'call.invite.updated') {
      return { data: parsed.data.data, event: 'call.invite.updated' }
    }
    if (parsed.data.event === 'call.updated') {
      return { data: parsed.data.data, event: 'call.updated' }
    }
  } catch {
    // One malformed persisted event must not end a user's ring stream.
  }
  return null
}

/**
 * `ring` makes sound now, `verify` only after the live call route confirms the
 * invite is still ringing, `none` stays silent.
 */
export type RingIntent = 'none' | 'ring' | 'verify'

/**
 * A stream proves delivery, never that a stale ring still deserves attention.
 *
 * Both cold and resumed connections can replay retained history. No incoming
 * notification proves the invite is still current, even if its expiry is ahead.
 */
export const resolveRingIntent = (input: {
  call: CallIncomingEvent
  connection: EventStreamConnection
  now: number
}): RingIntent => {
  return Date.parse(input.call.expiresAt) > input.now ? 'verify' : 'none'
}
