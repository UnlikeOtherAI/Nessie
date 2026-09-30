import type { Pool } from 'pg'
import { requireAdmittedTeamScope, type ScopedPgClient } from '@nessie/db'
import { DocumentSseEventSchema, SseEventSchema, WsEventSchema, WsScopeSchema, type SseEvent, type WsScope } from '@nessie/schemas'

export const REALTIME_CHANNEL = 'nessie_realtime'
export const NOTIFY_PAYLOAD_LIMIT_BYTES = 1_024
type Owner = { organizationId: string; teamId: string }

/** The entire product wire protocol. No audience, source name or content crosses LISTEN. */
export type RealtimeNotificationEnvelope = Owner & { v: 1; eventId: string; lane: 'thread' | 'event' }
export type ThreadStreamEventRow = {
  created_at: Date; data: unknown; event_name: SseEvent['event']; id: string; thread_id: string
  organization_id: string; team_id: string
}
export type ThreadStreamEvent = Owner & {
  data: SseEvent['data']; event: SseEvent['event']; sequence: number; threadId: string; ts: string
}
export type WsEventMessage = { data: unknown; event: string; ts: string; type: 'event' }
export type RealtimeNotificationPayload =
  | (Owner & { kind: 'sse'; ephemeral?: boolean } & ThreadStreamEvent)
  | (Owner & { eventId: string; kind: 'ws'; message: WsEventMessage; scopes: WsScope[]; ephemeral?: boolean })
  | (Owner & { kind: 'document'; document: {
      pageId: string; organizationId: string; event: string; data: unknown; ts: string
    }; scopes: [] })
export type RealtimeReplayEvent = Owner & {
  id: bigint; channelId: string | null; eventType: string; payload: unknown; createdAt: Date
  recipientUserId: string | null; scopes: WsScope[]
}
export type RealtimeReplayPage = { events: RealtimeReplayEvent[]; truncated: boolean }
export type ThreadReplayPage = { events: ThreadStreamEvent[]; truncated: boolean }
export type RealtimeEventRow = {
  id: bigint | number | string; organization_id: string; team_id: string; channel_id: string | null
  recipient_user_id: string | null; event_type: string; payload: unknown; created_at: Date
  delivery_kind: string; replayable: boolean; expires_at: Date | null
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const parseRealtimeNotification = (wire: string): RealtimeNotificationEnvelope | null => {
  if (wire.length > NOTIFY_PAYLOAD_LIMIT_BYTES) return null
  try {
    const value = JSON.parse(wire) as Partial<RealtimeNotificationEnvelope>
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).sort().join(',') !== 'eventId,lane,organizationId,teamId,v'
      || value.v !== 1 || !['thread', 'event'].includes(value.lane ?? '')
      || typeof value.eventId !== 'string' || !/^[1-9]\d{0,18}$/.test(value.eventId)
      || BigInt(value.eventId) > 9223372036854775807n
      || typeof value.organizationId !== 'string' || !uuid.test(value.organizationId)
      || typeof value.teamId !== 'string' || !uuid.test(value.teamId)) return null
    return value as RealtimeNotificationEnvelope
  } catch { return null }
}
export const buildSseRefEnvelope = (input: { sequence: number }): RealtimeNotificationEnvelope => {
  const scope = requireAdmittedTeamScope()
  return { v: 1, lane: 'thread', eventId: String(input.sequence), organizationId: scope.organizationId, teamId: scope.teamId }
}
export const buildWsRefEnvelope = (input: { eventId: string }): RealtimeNotificationEnvelope => {
  const scope = requireAdmittedTeamScope()
  return { v: 1, lane: 'event', eventId: input.eventId, organizationId: scope.organizationId, teamId: scope.teamId }
}
export const buildDocumentEnvelope = (input: {
  pageId: string; organizationId: string; event: string; data: unknown; ts?: string
}): Extract<RealtimeNotificationPayload, { kind: 'document' }> => {
  const scope = requireAdmittedTeamScope()
  if (input.organizationId !== scope.organizationId) throw new Error('Document event owner does not match its admission.')
  const parsed = DocumentSseEventSchema.parse({ event: input.event, data: input.data })
  return { kind: 'document', organizationId: scope.organizationId, teamId: scope.teamId, scopes: [],
    document: { pageId: input.pageId, organizationId: scope.organizationId,
      event: parsed.event, data: parsed.data, ts: input.ts ?? new Date().toISOString() } }
}
/** Diffs are persisted intact; the wire carries only the resulting row reference. */
export const buildSheetOpsEvent = <T extends { diffs: string | null }>(input: {
  pageId: string; organizationId: string; batch: T
}): { envelope: Extract<RealtimeNotificationPayload, { kind: 'document' }>; inlined: boolean } => ({
  envelope: buildDocumentEnvelope({ ...input, event: 'sheet.ops', data: input.batch }), inlined: true,
})
export const mapThreadStreamEvent = (row: ThreadStreamEventRow): ThreadStreamEvent => {
  const sequence = Number(row.id)
  if (!Number.isSafeInteger(sequence) || sequence <= 0) throw new Error('The thread event cursor is outside its protocol bound.')
  return {
  organizationId: row.organization_id, teamId: row.team_id,
  data: SseEventSchema.parse({ event: row.event_name, data: row.data }).data,
  event: row.event_name, sequence, threadId: row.thread_id, ts: row.created_at.toISOString(),
  }
}
const storedWsEvent = (row: RealtimeEventRow): { message: WsEventMessage; scopes: WsScope[] } => {
  const payload = row.payload as { message?: unknown; scopes?: unknown }
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.scopes)) {
    throw new Error('The scoped event has an invalid stored envelope.')
  }
  return { message: WsEventSchema.parse(payload.message),
    scopes: WsScopeSchema.array().min(1).max(64).parse(payload.scopes) }
}
export const mapRealtimeEventRow = (row: RealtimeEventRow): RealtimeReplayEvent => {
  const payload = storedWsEvent(row)
  return { id: BigInt(row.id), organizationId: row.organization_id, teamId: row.team_id,
    channelId: row.channel_id, eventType: row.event_type, payload: payload.message,
    createdAt: row.created_at, recipientUserId: row.recipient_user_id, scopes: payload.scopes }
}
export const notifyWithinTransaction = async (
  client: ScopedPgClient, channel: string, envelope: RealtimeNotificationEnvelope,
): Promise<void> => {
  const scope = requireAdmittedTeamScope()
  const body = JSON.stringify(envelope)
  if (channel !== REALTIME_CHANNEL || !parseRealtimeNotification(body)
    || envelope.organizationId !== scope.organizationId || envelope.teamId !== scope.teamId) {
    throw new Error('The product notification is not an exact scoped reference.')
  }
  await client.query('SELECT pg_notify($1,$2)', [REALTIME_CHANNEL, body])
}
/** Only a subscriber's admitted transaction may turn metadata into content. */
export const resolveRealtimeNotification = async (
  pool: Pool, envelope: RealtimeNotificationEnvelope,
): Promise<RealtimeNotificationPayload | null> => {
  const scope = requireAdmittedTeamScope()
  if (envelope.organizationId !== scope.organizationId || envelope.teamId !== scope.teamId) return null
  if (envelope.lane === 'thread') {
    const result = await pool.query<ThreadStreamEventRow>(
      `SELECT id,organization_id,team_id,thread_id,event_name,data,created_at FROM thread_stream_events
       WHERE id=$1::bigint AND organization_id=$2::uuid AND team_id=$3::uuid`,
      [envelope.eventId, scope.organizationId, scope.teamId],
    )
    return result.rows[0] ? { kind: 'sse', ...mapThreadStreamEvent(result.rows[0]) } : null
  }
  const result = await pool.query<RealtimeEventRow>(
    `SELECT id,organization_id,team_id,channel_id,recipient_user_id,event_type,payload,created_at,
       delivery_kind,replayable,expires_at FROM realtime_events
     WHERE id=$1::bigint AND organization_id=$2::uuid AND team_id=$3::uuid
       AND (expires_at IS NULL OR expires_at>statement_timestamp())`,
    [envelope.eventId, scope.organizationId, scope.teamId],
  )
  const row = result.rows[0]
  if (!row) return null
  if (row.delivery_kind === 'transient_document' || row.delivery_kind === 'transient_sse') {
    const payload = row.payload as RealtimeNotificationPayload
    if (payload.organizationId !== scope.organizationId || payload.teamId !== scope.teamId
      || (row.delivery_kind === 'transient_document' ? payload.kind !== 'document' : payload.kind !== 'sse')) return null
    if (payload.kind === 'document') DocumentSseEventSchema.parse({ event: payload.document.event, data: payload.document.data })
    else if (payload.kind === 'sse') SseEventSchema.parse({ event: payload.event, data: payload.data })
    return payload
  }
  if (row.delivery_kind !== 'durable_ws' && row.delivery_kind !== 'transient_ws') return null
  const payload = storedWsEvent(row)
  return { ...payload, organizationId: scope.organizationId, teamId: scope.teamId,
    eventId: String(row.id), kind: 'ws', ephemeral: !row.replayable }
}
