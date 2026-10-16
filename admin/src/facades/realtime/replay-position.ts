import { REALTIME_GAP_EVENT, RealtimeGapDataSchema } from '@nessie/schemas'
import type { SseFrame } from '../../lib/sse'

/** Only an explicitly refused resume invalidates position; a capped replay made real progress. */
export const isRealtimeCursorReset = (frame: SseFrame): boolean => {
  if (frame.event !== REALTIME_GAP_EVENT) return false
  try {
    const parsed = RealtimeGapDataSchema.safeParse(JSON.parse(frame.data ?? '{}'))
    return parsed.success && (parsed.data.reason === 'replay_cursor_unavailable'
      || parsed.data.reason === 'replay_cursor_invalid')
  } catch { return false }
}
