import type { Pool } from 'pg'
import { mapRealtimeEventRow, type RealtimeEventRow, type RealtimeReplayPage } from './realtime-publish.js'

export type TeamDirectoryReplayScope = { organizationId: string; teamId: string }

/** A new socket starts at the current directory head; its REST bootstrap owns earlier state. */
export const readTeamDirectoryCursor = async (pool: Pool, scope: TeamDirectoryReplayScope): Promise<bigint> => {
  const result = await pool.query<{ id: string }>(`SELECT COALESCE(max(id),0)::text AS id FROM realtime_events
    WHERE organization_id=$1 AND team_id=$2 AND event_type='directory.updated'`, [scope.organizationId, scope.teamId])
  return BigInt(result.rows[0]?.id ?? '0')
}

/** Only pure-team directory rows qualify: private/mixed audiences never enter this replay. */
export const readTeamDirectoryReplay = async (
  pool: Pool,
  input: TeamDirectoryReplayScope & { afterEventId: bigint },
): Promise<RealtimeReplayPage> => {
  const result = await pool.query<RealtimeEventRow>(`SELECT id,organization_id,channel_id,recipient_user_id,
    team_id,event_type,payload,created_at FROM realtime_events WHERE organization_id=$1 AND team_id=$2
    AND event_type='directory.updated' AND id>$3 ORDER BY id LIMIT 501`,
  [input.organizationId, input.teamId, input.afterEventId])
  return { events: result.rows.slice(0, 500).map(mapRealtimeEventRow), truncated: result.rows.length > 500 }
}
