import type { Pool } from 'pg'
import { mapRealtimeEventRow, type RealtimeEventRow, type RealtimeReplayPage } from './realtime-publish.js'

const MAX_REPLAY_EVENTS = 5_000
const MAX_EVENT_ID = 9_223_372_036_854_775_807n
export const REALTIME_EVENT_RETENTION_MS = 24 * 60 * 60 * 1000

export type RealtimeResumeCursor =
  | { kind: 'cold' }
  | { kind: 'resume'; eventId: bigint }
  | { kind: 'invalid' }

/** Bound work before BigInt construction and reject values PostgreSQL cannot represent. */
export const parseRealtimeResumeCursor = (value: string | undefined): RealtimeResumeCursor => {
  if (value === undefined || value === '') return { kind: 'cold' }
  if (value.length > 32) return { kind: 'invalid' }
  const trimmed = value.trim()
  if (!trimmed) return { kind: 'cold' }
  if (trimmed.length > 19 || !/^\d+$/.test(trimmed)) return { kind: 'invalid' }
  const eventId = BigInt(trimmed)
  if (eventId > MAX_EVENT_ID) return { kind: 'invalid' }
  return eventId === 0n ? { kind: 'cold' } : { kind: 'resume', eventId }
}

/** Compatibility for notification ids; connection admission also retains the invalid/cold distinction. */
export const parseLastRealtimeEventId = (value: string | undefined): bigint => {
  const cursor = parseRealtimeResumeCursor(value)
  return cursor.kind === 'resume' ? cursor.eventId : 0n
}

export type RealtimeReplayInput = {
  afterEventId: bigint
  channelIds: string[]
  organizationId: string
  userId: string
}

/**
 * Cursor validation and MAX+1 replay share one MVCC statement. A prune cannot
 * delete the resume row between an existence probe and the history read.
 * A refused position requests REST recovery plus bounded retained candidates
 * from zero; the API must authorize each candidate before emitting its real id.
 */
export const listRealtimeEventsAfterCursor = async (
  pool: Pick<Pool, 'query'>,
  input: RealtimeReplayInput,
): Promise<RealtimeReplayPage> => {
  const invalid = input.afterEventId < 0n || input.afterEventId > MAX_EVENT_ID
  const safeCursor = invalid ? 0n : input.afterEventId
  type ReplayRow = Omit<RealtimeEventRow, 'id'> & { cursor_valid: boolean; id: string | null }
  // Candidate routing is a superset, never authorization. Secondary original
  // recipients/channels must be resumable too; the old first-scope columns
  // cannot represent every legitimate live recipient. The API rechecks the
  // full original set through the canonical delivery owner before writing.
  const audience = `(channel_id = ANY($3::uuid[]) OR recipient_user_id = $4 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE
      WHEN delivery_routing->>'version' = '1' AND jsonb_typeof(delivery_routing->'scopes') = 'array'
      THEN delivery_routing->'scopes' ELSE '[]'::jsonb END) scope
    WHERE (scope->>'kind' = 'channel' AND scope->>'channelId' = ANY($3::text[]))
      OR (scope->>'kind' = 'user' AND scope->>'organizationId' = $1::text AND scope->>'userId' = $4::text)
  ))`
  const result = await pool.query<ReplayRow>(`
    WITH cursor_state AS (
      SELECT $2::bigint = 0 OR EXISTS (
        SELECT 1 FROM realtime_events
        WHERE id = $2 AND organization_id = $1
          AND ${audience}
          AND created_at >= statement_timestamp() - make_interval(secs => $6)
      ) AS valid
    ), page AS (
      SELECT id, organization_id, channel_id, recipient_user_id, event_type, payload, created_at, delivery_routing
      FROM realtime_events, cursor_state
      WHERE organization_id = $1 AND id > CASE WHEN cursor_state.valid THEN $2 ELSE 0 END
        AND created_at >= statement_timestamp() - make_interval(secs => $6)
        AND ${audience}
      ORDER BY id ASC LIMIT $5
    )
    SELECT cursor_state.valid AS cursor_valid, page.*
    FROM cursor_state LEFT JOIN page ON TRUE ORDER BY page.id ASC
  `, [input.organizationId, safeCursor, input.channelIds, input.userId,
    MAX_REPLAY_EVENTS + 1, REALTIME_EVENT_RETENTION_MS / 1000])
  const rows = result.rows.flatMap((row) => row.id === null ? [] : [{ ...row, id: row.id }])
  return { events: rows.slice(0, MAX_REPLAY_EVENTS).map(mapRealtimeEventRow),
    truncated: rows.length > MAX_REPLAY_EVENTS,
    ...(invalid ? { cursorReset: 'replay_cursor_invalid' as const }
      : !result.rows[0]?.cursor_valid ? { cursorReset: 'replay_cursor_unavailable' as const } : {}) }
}
