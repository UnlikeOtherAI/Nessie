import { withSweepLock } from '@nessie/db'
import type { Pool } from 'pg'

import { mapRealtimeEventRow, type RealtimeEventRow, type RealtimeReplayPage } from './realtime-publish.js'

const MAX_REPLAY_EVENTS = 5_000
const REALTIME_EVENT_RETENTION_MS = 24 * 60 * 60 * 1000
const REALTIME_EVENT_PRUNE_INTERVAL_MS = 60_000

/**
 * The retention sweep's cluster-wide identity. Stable by contract: renaming it
 * during a rolling deploy is the same as taking no lock at all.
 */
const REALTIME_PRUNE_LOCK = 'realtime-events-prune'
/** Single row; the table exists only to hold this one cadence. */
const REALTIME_PRUNE_STATE_ID = 'realtime_events'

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

export const createRealtimePruner = (pool: Pool): (() => Promise<void>) => {
  let nextPruneProbeAt = 0

  /**
   * Delete both replay logs past retention, once a minute for the whole
   * cluster.
   *
   * `thread_stream_events` is retained by this sweep and not by one of its own
   * (audit 2.3: it was never pruned at all). The two tables are the same thing
   * on two lanes — the durable log a reconnecting client replays from — so they
   * get one window, one cadence and one leader rather than a second policy that
   * could drift out of step with this one. A single claim covers both: a
   * cadence row per table would let one lane's retention run while the other's
   * did not, for no benefit.
   *
   * Two guards, because they answer different questions (horizontal-scaling
   * invariant 2, audit 2.3). `withSweepLock` answers *who*: the DELETE has no
   * index on `created_at` alone, so it is a sequential scan, and two replicas
   * running it at once is the contention worth avoiding. The
   * `realtime_prune_state` row answers *whether it is due*, and it has to be a
   * row rather than the field it replaced: `lastPruneAt` was per process, so
   * the "once a minute" was really once a minute *per replica*, and it reset
   * to zero on every restart. The clock is read from `now()` on the server for
   * the same reason — replica clocks are not the cluster's clock.
   *
   * The claim is a single conditional upsert: it returns a row only when it
   * moved the watermark, which is also what creates the row the first time.
   *
   * `nextPruneProbeAt` in front of all of it is a pre-filter, not a second
   * authority. This runs after every durable ws publish, and without it each
   * one would borrow a pooled connection and run a lock probe — a new cost and
   * a new stall point on the realtime hot path, on a pool of about ten
   * connections. With it a replica touches the database about once a minute;
   * whether a prune is actually *due* is still decided by the row, so two
   * replicas whose timers drift apart, or one that just restarted with a zero
   * here, cannot prune more often than the cadence the cluster agrees on.
   */
  return async (): Promise<void> => {
    const now = Date.now()
    if (now < nextPruneProbeAt) {
      return
    }
    // Advanced before the await, so a burst of concurrent publishes probes
    // once rather than once each, and advanced even when the probe finds the
    // prune not due — the answer would be the same a millisecond later.
    nextPruneProbeAt = now + REALTIME_EVENT_PRUNE_INTERVAL_MS

    await withSweepLock(pool, REALTIME_PRUNE_LOCK, async () => {
      const claimed = await pool.query(
        `
          INSERT INTO realtime_prune_state (id, pruned_at)
          VALUES ($1, now())
          ON CONFLICT (id) DO UPDATE SET pruned_at = now()
            WHERE realtime_prune_state.pruned_at < now() - make_interval(secs => $2)
          RETURNING pruned_at
        `,
        [REALTIME_PRUNE_STATE_ID, REALTIME_EVENT_PRUNE_INTERVAL_MS / 1000],
      )
      if (claimed.rowCount === 0) {
        return
      }

      // The cutoff is computed by the server, for the same reason the cadence
      // is: a replica whose clock runs fast would otherwise delete events
      // younger than the retention window, and a client reconnecting inside
      // that window would replay across a gap it cannot detect.
      await pool.query(
        'DELETE FROM realtime_events WHERE created_at < now() - make_interval(secs => $1)',
        [REALTIME_EVENT_RETENTION_MS / 1000],
      )
      // The thread lane, under the same claim, the same window and the same
      // server clock. It is by far the larger of the two — one row per streamed
      // token — which is why the migration beside this change gives it the
      // `created_at` index `realtime_events` does not have: the cadence that
      // makes a sequential scan acceptable there would not make one acceptable
      // here.
      await pool.query(
        'DELETE FROM thread_stream_events WHERE created_at < now() - make_interval(secs => $1)',
        [REALTIME_EVENT_RETENTION_MS / 1000],
      )
    })
  }
}
