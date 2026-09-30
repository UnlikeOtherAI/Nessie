import type { ClientConfig, Pool } from 'pg'
import { requireAdmittedTeamScope } from '@nessie/db'
import { DocumentSseEventSchema, SseEventSchema, WsEventSchema, type DocumentSseEventName,
  type SseEvent, type WsScope } from '@nessie/schemas'
import {
  buildDocumentEnvelope, mapRealtimeEventRow, mapThreadStreamEvent, REALTIME_CHANNEL,
  resolveRealtimeNotification, type RealtimeEventRow, type RealtimeNotificationEnvelope,
  type RealtimeNotificationPayload, type RealtimeReplayPage, type ThreadStreamEvent,
  type ThreadStreamEventRow, type ThreadReplayPage, type WsEventMessage,
} from './realtime-publish.js'
import { publishThreadStreamEvent, publishTransientEvent, publishWsEvent } from './realtime-durable-publish.js'
import { RealtimeMetadataListener } from './realtime-listener.js'

export {
  buildDocumentEnvelope, buildSheetOpsEvent, buildSseRefEnvelope, buildWsRefEnvelope,
  parseRealtimeNotification, resolveRealtimeNotification, NOTIFY_PAYLOAD_LIMIT_BYTES,
  type RealtimeNotificationEnvelope, type RealtimeNotificationPayload, type RealtimeReplayEvent,
  type RealtimeReplayPage, type ThreadReplayPage, type ThreadStreamEvent, type WsEventMessage,
} from './realtime-publish.js'
export { publishThreadStreamEvent, publishWsEvent } from './realtime-durable-publish.js'
export * from './message-envelope.js'

const MAX_REPLAY_EVENTS = 5_000
export const parseLastRealtimeEventId = (value: string | undefined): bigint => {
  const trimmed = value?.trim()
  if (!trimmed || !/^\d{1,19}$/.test(trimmed)) return 0n
  const cursor = BigInt(trimmed)
  return cursor <= 9223372036854775807n ? cursor : 0n
}
export const listRealtimeEventsAfterCursor = async (pool: Pool, input: {
  afterEventId: bigint; channelIds: string[]; organizationId: string; userId: string
}): Promise<RealtimeReplayPage> => {
  const scope = requireAdmittedTeamScope()
  if (input.organizationId !== scope.organizationId || scope.principalKind !== 'user'
    || input.userId !== scope.principalId) throw new Error('Replay belongs to the admitted subscriber only.')
  const result = await pool.query<RealtimeEventRow>(
    `SELECT id,organization_id,team_id,channel_id,recipient_user_id,event_type,payload,created_at,
       delivery_kind,replayable,expires_at FROM realtime_events
     WHERE organization_id=$1::uuid AND team_id=$2::uuid AND id>$3::bigint
       AND replayable AND delivery_kind='durable_ws'
       AND (channel_id=ANY($4::uuid[]) OR recipient_user_id=$5::uuid)
     ORDER BY id ASC LIMIT $6`,
    [scope.organizationId, scope.teamId, input.afterEventId, input.channelIds, input.userId, MAX_REPLAY_EVENTS + 1],
  )
  return { events: result.rows.slice(0, MAX_REPLAY_EVENTS).map(mapRealtimeEventRow),
    truncated: result.rows.length > MAX_REPLAY_EVENTS }
}
export type RealtimeListenOptions = { onListenRecovered?: () => void | Promise<void> }

/** Publishers/replay use scoped content transactions; LISTEN uses metadata alone. */
export class PgRealtimeTransport {
  private readonly listener = new RealtimeMetadataListener()
  constructor(
    private readonly pool: Pool,
    _connectionConfig: string | ClientConfig,
    private readonly channel = REALTIME_CHANNEL,
  ) {
    if (channel !== REALTIME_CHANNEL) throw new Error('The product event channel is fixed.')
  }
  close(): Promise<void> { return this.listener.close() }
  listen(
    handler: (reference: RealtimeNotificationEnvelope) => void | Promise<void>, options: RealtimeListenOptions = {},
  ): Promise<void> {
    return this.listener.listen(handler, options)
  }
  resolve(reference: RealtimeNotificationEnvelope): Promise<RealtimeNotificationPayload | null> {
    return resolveRealtimeNotification(this.pool, reference)
  }
  async listThreadEvents(
    threadId: string, afterSequence = 0, options: { activeRunsOnly?: boolean } = {},
  ): Promise<ThreadReplayPage> {
    const scope = requireAdmittedTeamScope()
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) throw new Error('The thread cursor is invalid.')
    const activeOnly = options.activeRunsOnly ?? afterSequence === 0
    const result = await this.pool.query<ThreadStreamEventRow>(
      `SELECT e.id,e.organization_id,e.team_id,e.thread_id,e.event_name,e.data,e.created_at
       FROM thread_stream_events e WHERE e.organization_id=$1::uuid AND e.team_id=$2::uuid
         AND e.thread_id=$3::uuid AND e.id>$4::bigint
         AND (NOT $5::boolean OR e.data->>'runId' IS NULL OR EXISTS(
           SELECT 1 FROM runs r WHERE r.id::text=e.data->>'runId' AND r.status IN ('pending','running')))
       ORDER BY e.id ASC LIMIT 5001`,
      [scope.organizationId, scope.teamId, threadId, afterSequence, activeOnly],
    )
    return { events: result.rows.slice(0, MAX_REPLAY_EVENTS).map(mapThreadStreamEvent),
      truncated: result.rows.length > MAX_REPLAY_EVENTS }
  }
  publishSse(
    threadId: string, event: SseEvent['event'], data: SseEvent['data'], options: { idempotencyKey?: string } = {},
  ): Promise<ThreadStreamEvent> {
    return publishThreadStreamEvent(this.pool, this.channel, { threadId, event, data, ...options })
  }
  async publishSseEphemeral(threadId: string, event: SseEvent['event'], data: SseEvent['data']): Promise<void> {
    const scope = requireAdmittedTeamScope()
    const parsed = SseEventSchema.parse({ event, data })
    await publishTransientEvent(this.pool, this.channel, { kind: 'sse', ephemeral: true,
      organizationId: scope.organizationId, teamId: scope.teamId, threadId, sequence: 0,
      event: parsed.event, data: parsed.data, ts: new Date().toISOString() })
  }
  async publishWs(
    scopes: WsScope[], input: { data: unknown; event: string; idempotencyKey?: string; ts?: string },
  ): Promise<WsEventMessage> {
    const message = WsEventSchema.parse({ type: 'event', event: input.event, data: input.data,
      ts: input.ts ?? new Date().toISOString() })
    await publishWsEvent(this.pool, this.channel, { message, scopes, idempotencyKey: input.idempotencyKey })
    return message
  }
  async publishDocumentEphemeral(
    pageId: string, organizationId: string, event: DocumentSseEventName, data: unknown,
  ): Promise<{ inlined: boolean }> {
    const parsed = DocumentSseEventSchema.parse({ event, data })
    await publishTransientEvent(this.pool, this.channel, buildDocumentEnvelope({ pageId, organizationId,
      event: parsed.event, data: parsed.data }))
    return { inlined: true }
  }
  listRealtimeEventsAfter(input: {
    afterEventId: bigint; channelIds: string[]; organizationId: string; userId: string
  }): Promise<RealtimeReplayPage> {
    return listRealtimeEventsAfterCursor(this.pool, input)
  }
}
