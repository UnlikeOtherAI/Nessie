import { z } from 'zod'

/** An id-less control frame: consumers recover by name, including older builds. */
export const REALTIME_GAP_EVENT = 'realtime.gap'
export const RealtimeGapDataSchema = z.object({ reason: z.enum([
  'replay_truncated',
  'replay_cursor_unavailable',
  'replay_cursor_invalid',
  'replay_scope_missing',
  'replay_unavailable',
]) })
export type RealtimeGapData = z.infer<typeof RealtimeGapDataSchema>
