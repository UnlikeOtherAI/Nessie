import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { RealtimeNotificationPayload, RealtimeReplayEvent, WsEventMessage } from '@nessie/runtime'
import { parseChannelId, parseOrganizationId, parseTeamId, WsEventSchema, type WsScope } from '@nessie/schemas'

import { createWsNotificationDelivery } from '../src/realtime/notification-delivery.js'
import { publishTableChanged } from '../src/services/tables/realtime.js'

/**
 * `table.changed` is new, and Nessie deploys blue-green: a replica of the
 * previous build LISTENs on the same channel for the length of the swap and
 * receives it. That build cannot be changed, so the event must be inert to it
 * (docs/standards/horizontal-scaling/storage-and-realtime.md → "A
 * notification must be inert to the build it is replacing").
 *
 * It is published through `PgRealtimeTransport.publishWs`, so it travels in
 * the unchanged `{ kind: 'ws', eventId, message, scopes }` envelope. The
 * previous fan-out takes none of the `sse`, `auth` or `document` branches,
 * reads `message.event`, builds a replay event from `eventId` and
 * `message.ts`, and filters `scopes` per connection: every read finds what it
 * dereferences. No replica parses a stored ws event on replay except
 * `directory.updated`, and the previous admin drops an event its
 * `WsServerMessageSchema` does not know. The only reader that must know the
 * new name — `publishWs`'s own `WsEventSchema.parse` — ships with the writer.
 */

const organizationId = parseOrganizationId(randomUUID())
const teamId = randomUUID()
const tableId = randomUUID()

const captured = async (seq: number | null) => {
  const calls: Array<{ scopes: WsScope[]; input: { event: string; data: unknown } }> = []
  await publishTableChanged({ publishWs: async (scopes, input) => { calls.push({ scopes, input }) } },
    { organizationId, teamId }, { tableId, seq })
  return calls
}

const envelopeFor = async (): Promise<RealtimeNotificationPayload> => {
  const [call] = await captured(7)
  const message = WsEventSchema.parse({ type: 'event', event: call!.input.event, data: call!.input.data,
    ts: new Date().toISOString() }) as WsEventMessage
  return JSON.parse(JSON.stringify({ kind: 'ws', eventId: '4242', message, scopes: call!.scopes })) as
    RealtimeNotificationPayload
}

test('it names the table and the history entry on that team’s lane, and nothing else', async () => {
  const [call] = await captured(7)
  assert.deepEqual(call!.scopes, [{ kind: 'team', organizationId, teamId }])
  assert.deepEqual(call!.input, { event: 'table.changed', data: { tableId, seq: 7 } })
  assert.deepEqual(await captured(null), [], 'a write that appended no history announces nothing')
})

test('the previous build’s unchecked reads all find what they dereference', async () => {
  const envelope = await envelopeFor() as unknown as Record<string, unknown>
  assert.notEqual(envelope.kind, 'sse')
  assert.notEqual(envelope.kind, 'auth')
  assert.notEqual(envelope.kind, 'document')
  const message = envelope.message as { event?: unknown; ts?: unknown } | undefined
  assert.ok(message)
  assert.notEqual(message.event, 'executor.status.changed')
  assert.equal(typeof envelope.eventId, 'string')
  assert.equal(Number.isNaN(new Date(String(message.ts)).getTime()), false)
  assert.ok(Array.isArray(envelope.scopes))
})

test('the fan-out delivers it to that team’s sessions only, and does not throw', async () => {
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessTeamEvent: async (input) => input.teamId === teamId && input.selectedTeamId === teamId,
  } })
  const received: Record<string, WsEventMessage[]> = { team: [], otherTeam: [], channel: [] }
  const connection = (name: 'team' | 'otherTeam' | 'channel', scopes: WsScope[]) => ({
    close: () => undefined,
    organizationId,
    teamId: scopes.find((scope) => scope.kind === 'team')?.teamId,
    scopes,
    send: (message: WsEventMessage) => { received[name]!.push(message) },
    userId: randomUUID(),
  })
  delivery.wsConnections.add(connection('team', [
    { kind: 'organization', organizationId }, { kind: 'team', organizationId, teamId: parseTeamId(teamId) },
  ]))
  delivery.wsConnections.add(connection('otherTeam', [
    { kind: 'organization', organizationId }, { kind: 'team', organizationId, teamId: parseTeamId(randomUUID()) },
  ]))
  delivery.wsConnections.add(connection('channel', [{ kind: 'channel', channelId: parseChannelId(randomUUID()) }]))
  const written: string[] = []
  delivery.userSseConnections.add({
    kind: 'user', channelIds: new Set(), hydrating: false, lastEventId: 0n, organizationId,
    pending: [] as RealtimeReplayEvent[],
    response: { once: () => undefined, write: (chunk: string) => { written.push(chunk); return true } },
    scopes: [{ kind: 'channel', channelId: parseChannelId(randomUUID()) }],
    userId: randomUUID(),
  })
  await assert.doesNotReject(delivery.deliverNotification(await envelopeFor()))
  assert.equal(received.team?.length, 1)
  assert.equal(received.team?.[0]?.event, 'table.changed')
  assert.deepEqual(received.otherTeam, [])
  assert.deepEqual(received.channel, [])
  assert.deepEqual(written, [])
})
