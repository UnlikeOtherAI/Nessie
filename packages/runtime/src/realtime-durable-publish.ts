import { isDeepStrictEqual } from 'node:util'
import type { Pool } from 'pg'
import { requireAdmittedTeamScope, withScopedPgTransaction, type ScopedPgClient } from '@nessie/db'
import { SseEventSchema, WsScopeSchema, type SseEvent, type WsScope } from '@nessie/schemas'
import {
  buildSseRefEnvelope, buildWsRefEnvelope, mapRealtimeEventRow, mapThreadStreamEvent,
  notifyWithinTransaction, type RealtimeEventRow, type RealtimeNotificationPayload,
  type RealtimeReplayEvent, type ThreadStreamEvent, type ThreadStreamEventRow, type WsEventMessage,
} from './realtime-publish.js'

const withOrderedPublish = async <T>(
  pool: Pool, resource: string, run: (client: ScopedPgClient) => Promise<T>,
): Promise<T> => {
  const scope = requireAdmittedTeamScope()
  return withScopedPgTransaction(pool, scope, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [`realtime:${scope.organizationId}:${scope.teamId}:${resource}`])
    return run(client)
  })
}

export const publishThreadStreamEvent = async (
  pool: Pool, channel: string, input: {
    data: SseEvent['data']; event: SseEvent['event']; idempotencyKey?: string; threadId: string
  },
): Promise<ThreadStreamEvent> => {
  const scope = requireAdmittedTeamScope()
  const parsed = SseEventSchema.parse({ event: input.event, data: input.data })
  const persistedData = JSON.parse(JSON.stringify(parsed.data)) as SseEvent['data']
  return withOrderedPublish(pool, `thread:${input.threadId}`, async (client) => {
    const target = await client.query<{ id: string }>('SELECT id FROM threads WHERE id=$1::uuid', [input.threadId])
    if (!target.rows[0]) throw new Error('The scoped event target is unavailable.')
    const result = await client.query<ThreadStreamEventRow>(
      `INSERT INTO thread_stream_events(organization_id,team_id,thread_id,event_name,data,created_at,idempotency_key)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5::jsonb,now(),$6)
       ON CONFLICT(organization_id,team_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id,organization_id,team_id,thread_id,event_name,data,created_at`,
      [scope.organizationId, scope.teamId, input.threadId, parsed.event,
        JSON.stringify(persistedData), input.idempotencyKey ?? null],
    )
    const inserted = result.rows[0]
    const row = inserted ?? (await client.query<ThreadStreamEventRow>(
      `SELECT id,organization_id,team_id,thread_id,event_name,data,created_at FROM thread_stream_events
       WHERE organization_id=$1::uuid AND team_id=$2::uuid AND idempotency_key=$3`,
      [scope.organizationId, scope.teamId, input.idempotencyKey],
    )).rows[0]
    if (!row || (!inserted && (row.thread_id !== input.threadId || row.event_name !== parsed.event
      || !isDeepStrictEqual(row.data, persistedData)))) throw new Error('The scoped event idempotency key conflicts.')
    const record = mapThreadStreamEvent(row)
    if (inserted) await notifyWithinTransaction(client, channel, buildSseRefEnvelope({ sequence: record.sequence }))
    return record
  })
}

const assertScopeTargets = async (client: ScopedPgClient, scopes: WsScope[]): Promise<void> => {
  const owner = requireAdmittedTeamScope()
  if (scopes.length === 0 || scopes.length > 64) throw new Error('An event must have a bounded scoped audience.')
  for (const source of scopes) {
    const scope = WsScopeSchema.parse(source)
    if ('organizationId' in scope && scope.organizationId !== owner.organizationId) {
      throw new Error('The event audience has a different owner.')
    }
    // Literal targets only; no caller table/column/query is interpreted.
    let result: { rows: unknown[] } | undefined
    if (scope.kind === 'channel') result = await client.query('SELECT id FROM channels WHERE id=$1::uuid', [scope.channelId])
    if (scope.kind === 'agent') result = await client.query('SELECT id FROM agents WHERE id=$1::uuid', [scope.agentId])
    if (scope.kind === 'dashboard') result = await client.query('SELECT id FROM dashboards WHERE id=$1::uuid', [scope.dashboardId])
    if (result && !result.rows[0]) throw new Error('The scoped event audience is unavailable.')
  }
}

export const publishWsEvent = async (
  pool: Pool, channel: string, input: { idempotencyKey?: string; message: WsEventMessage; scopes: WsScope[] },
): Promise<RealtimeReplayEvent> => {
  const scope = requireAdmittedTeamScope()
  const persisted = JSON.parse(JSON.stringify({ message: input.message, scopes: input.scopes })) as unknown
  return withOrderedPublish(pool, 'user-events', async (client) => {
    await assertScopeTargets(client, input.scopes)
    const channelScope = input.scopes.find((s) => s.kind === 'channel')
    const userScope = input.scopes.find((s) => s.kind === 'user')
    const result = await client.query<RealtimeEventRow>(
      `INSERT INTO realtime_events(organization_id,team_id,channel_id,recipient_user_id,event_type,payload,
         created_at,idempotency_key,delivery_kind,replayable)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::jsonb,now(),$7,'durable_ws',true)
       ON CONFLICT(organization_id,team_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id,organization_id,team_id,channel_id,recipient_user_id,event_type,payload,created_at,
         delivery_kind,replayable,expires_at`,
      [scope.organizationId, scope.teamId, channelScope?.channelId ?? null, userScope?.userId ?? null,
        input.message.event, JSON.stringify(persisted), input.idempotencyKey ?? null],
    )
    const inserted = result.rows[0]
    const row = inserted ?? (await client.query<RealtimeEventRow>(
      `SELECT id,organization_id,team_id,channel_id,recipient_user_id,event_type,payload,created_at,
         delivery_kind,replayable,expires_at FROM realtime_events
       WHERE organization_id=$1::uuid AND team_id=$2::uuid AND idempotency_key=$3`,
      [scope.organizationId, scope.teamId, input.idempotencyKey],
    )).rows[0]
    if (!row || (!inserted && (row.event_type !== input.message.event || !isDeepStrictEqual(row.payload, persisted)))) {
      throw new Error('The scoped event idempotency key conflicts.')
    }
    const record = mapRealtimeEventRow(row)
    if (inserted) await notifyWithinTransaction(client, channel, buildWsRefEnvelope({ eventId: String(row.id) }))
    return record
  })
}

/** Live-only rows have a sixty-second lifetime and never enter reconnect replay. */
export const publishTransientEvent = async (
  pool: Pool, channel: string, payload: RealtimeNotificationPayload,
): Promise<void> => {
  const scope = requireAdmittedTeamScope()
  if (payload.organizationId !== scope.organizationId || payload.teamId !== scope.teamId || payload.kind === 'ws') {
    throw new Error('The transient event has an invalid admitted owner or kind.')
  }
  const targetId = payload.kind === 'document' ? payload.document.pageId : payload.threadId
  return withOrderedPublish(pool, `${payload.kind}:${targetId}`, async (client) => {
    const target = payload.kind === 'document'
      ? await client.query('SELECT id FROM knowledge_pages WHERE id=$1::uuid AND deleted_at IS NULL', [targetId])
      : await client.query('SELECT id FROM threads WHERE id=$1::uuid', [targetId])
    if (!target.rows[0]) throw new Error('The transient event target is unavailable.')
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO realtime_events(organization_id,team_id,event_type,payload,created_at,
         delivery_kind,replayable,expires_at)
       VALUES($1::uuid,$2::uuid,$3,$4::jsonb,now(),$5,false,now()+interval '60 seconds') RETURNING id`,
      [scope.organizationId, scope.teamId, payload.kind === 'document' ? payload.document.event : payload.event,
        JSON.stringify(payload), payload.kind === 'document' ? 'transient_document' : 'transient_sse'],
    )
    const row = inserted.rows[0]
    if (!row) throw new Error('The transient event was not persisted.')
    await notifyWithinTransaction(client, channel, buildWsRefEnvelope({ eventId: row.id }))
  })
}
