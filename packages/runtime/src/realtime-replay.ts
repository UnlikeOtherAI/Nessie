import type { Pool } from 'pg'
import {
  mapRealtimeEventRow, mapThreadStreamEvent,
  type RealtimeEventRow, type RealtimeReplayPage, type ThreadStreamEvent, type ThreadStreamEventRow,
} from './realtime-publish.js'

const MAX_REPLAY_EVENTS = 5_000

export const parseLastRealtimeEventId = (
  value: string | undefined,
): bigint => {
  const trimmed = value?.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return 0n
  }

  return BigInt(trimmed)
}

/**
 * One page of a user connection's replay, oldest first, and whether the cap cut
 * it short.
 *
 * The row after the cap is asked for on purpose — `LIMIT MAX + 1` — because
 * "returned exactly `MAX` rows" cannot tell a replay that ended on the cap from
 * one that happened to end there. The extra row is dropped; only its existence
 * is reported, as `truncated`. See `RealtimeReplayPage` for why a silent cap is
 * the defect and the flag is the fix.
 */
export const listRealtimeEventsAfterCursor = async (
  pool: Pool,
  input: {
    afterEventId: bigint
    channelIds: string[]
    organizationId: string
    userId: string
    teamId?: string
  },
): Promise<RealtimeReplayPage> => {
  const result = await pool.query<RealtimeEventRow>(
    `
      SELECT id, organization_id, channel_id, recipient_user_id, team_id, event_type, payload, created_at
      FROM realtime_events
      WHERE organization_id = $1
        AND id > $2
        AND (
          channel_id = ANY($3::uuid[])
          OR recipient_user_id = $4
          OR team_id = $6::uuid
        )
      ORDER BY id ASC
      LIMIT $5
    `,
    [
      input.organizationId,
      input.afterEventId,
      input.channelIds,
      input.userId,
      MAX_REPLAY_EVENTS + 1,
      input.teamId ?? null,
    ],
  )

  const truncated = result.rows.length > MAX_REPLAY_EVENTS
  return {
    events: result.rows.slice(0, MAX_REPLAY_EVENTS).map(mapRealtimeEventRow),
    truncated,
  }
}

export const listThreadEventsForReplay = async (
  pool: Pool,
  threadId: string,
  afterSequence = 0,
  options: { activeRunsOnly?: boolean } = {},
): Promise<ThreadStreamEvent[]> => {
  // On fresh connects (afterSequence=0), only replay events tied to runs
  // that are still active (pending/running). Historical events from
  // completed/failed/cancelled runs should not come back to life as
  // "pending" stream entries in the client. On reconnect (afterSequence>0)
  // we always replay everything since `afterSequence` so the client can
  // resume state without gaps.
  const shouldFilterToActive = options.activeRunsOnly ?? afterSequence === 0

  if (shouldFilterToActive) {
    const result = await pool.query<ThreadStreamEventRow>(
      `
        SELECT e.id, e.thread_id, e.event_name, e.data, e.created_at
        FROM thread_stream_events e
        WHERE e.thread_id = $1
          AND e.id > $2
          AND (
            (e.data->>'runId') IS NULL
            OR EXISTS (
              SELECT 1 FROM runs r
              WHERE r.id::text = e.data->>'runId'
                AND r.status IN ('pending', 'running')
            )
          )
        ORDER BY e.id ASC
      `,
      [threadId, afterSequence],
    )

    return result.rows.map(mapThreadStreamEvent)
  }

  const result = await pool.query<ThreadStreamEventRow>(
    `
      SELECT id, thread_id, event_name, data, created_at
      FROM thread_stream_events
      WHERE thread_id = $1
        AND id > $2
      ORDER BY id ASC
    `,
    [threadId, afterSequence],
  )

  return result.rows.map(mapThreadStreamEvent)
}

/**
 * Head position for a new page, in the publisher's organization lock scope.
 * A global MAX could jump past this org's still-uncommitted lower id when
 * another organization commits first. No retained payloads are read.
 */
export const readRealtimeHead = async (pool: Pool, organizationId: string): Promise<bigint> => {
  const result = await pool.query<{ id: string }>(
    'SELECT COALESCE(MAX(id), 0)::text AS id FROM realtime_events WHERE organization_id = $1',
    [organizationId],
  )
  return BigInt(result.rows[0]?.id ?? '0')
}

