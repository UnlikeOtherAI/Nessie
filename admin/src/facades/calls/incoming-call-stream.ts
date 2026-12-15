// What the shared `/api/v1/messaging/events/stream` fan-out means for a ringing phone.
//
// Kept apart from `IncomingCallProvider` so "does a replayed ring make sound?"
// is answerable without a fetch, a token, or a fake DOM — the same reason the
// stream's own subscriber side lives in `realtime/event-stream-fanout.ts`.

import { WsEventSchema, type CallIncomingSignal } from '@nessie/schemas'
import type { SseFrame } from '../../lib/sse'
import type { IncomingCallEvent } from './incoming-call-reducer'

export const parseIncomingCallEvent = (frame: SseFrame): Exclude<IncomingCallEvent, { event: 'call.incoming' }>
  | { event: 'call.incoming'; data: CallIncomingSignal } | null => {
  if (!frame.data || !frame.id || !frame.event?.startsWith('call.')) return null
  try {
    const parsed = WsEventSchema.safeParse(JSON.parse(frame.data))
    if (!parsed.success) return null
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
