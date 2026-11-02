import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { publishDeepCrmProductUpdated } from '@nessie/mcp-manage'
import type { RealtimeNotificationPayload, RealtimeReplayEvent, WsEventMessage } from '@nessie/runtime'
import { parseChannelId, parseOrganizationId, parseTeamId, WsEventSchema, type WsScope } from '@nessie/schemas'

import { createWsNotificationDelivery } from '../src/realtime/notification-delivery.js'

/**
 * `integration.product.updated` is new, and Nessie deploys blue-green: for the
 * length of the swap a replica of the previous build LISTENs on the same
 * channel and receives it. That build cannot be changed, so the envelope must
 * be inert to it (memory: a new realtime kind must be inert).
 *
 * Traced through `git show origin/main:api/src/realtime/notification-delivery.ts`
 * (byte-identical to this branch's copy when this was written): the event is
 * published through `PgRealtimeTransport.publishWs`, so it travels in the
 * unchanged `{ kind: 'ws', eventId, message, scopes }` envelope. The previous
 * fan-out takes neither the `sse`, `auth` nor `document` branch, reads
 * `message.event` (not `executor.status.changed`), builds a replay event from
 * `eventId` and `new Date(message.ts)`, and hands `scopes` to
 * `shouldDeliverWsNotification`, which filters it. Every one of those reads is
 * satisfied, nothing is thrown inside the unawaited fan-out, and the frame
 * reaches only the organisation's subscribers, whose previous admin drops an
 * event its `WsServerMessageSchema` does not know (`activity-socket.ts`).
 */

const organizationId = parseOrganizationId(randomUUID())
const teamId = randomUUID()

/** What the shared publisher hands the transport. */
const captured = async (): Promise<{ scopes: WsScope[]; input: { event: string; data: unknown } }> => {
  const calls: Array<{ scopes: WsScope[]; input: { event: string; data: unknown } }> = []
  await publishDeepCrmProductUpdated({
    publishWs: async (scopes, input) => { calls.push({ scopes, input }) },
  }, { organizationId, teamId })
  assert.equal(calls.length, 1)
  return calls[0]!
}

/** The NOTIFY payload `publishWsEvent` writes for it, as a listener parses it back. */
const envelopeFor = async (): Promise<RealtimeNotificationPayload> => {
  const { scopes, input } = await captured()
  const message = WsEventSchema.parse({
    type: 'event', event: input.event, data: input.data, ts: new Date().toISOString(),
  }) as WsEventMessage
  return JSON.parse(JSON.stringify({ kind: 'ws', eventId: '4242', message, scopes })) as RealtimeNotificationPayload
}

test('the shared publisher sends the product and team only, on that team’s lane', async () => {
  const { scopes, input } = await captured()
  assert.deepEqual(scopes, [{ kind: 'team', organizationId, teamId }])
  assert.deepEqual(input, { event: 'integration.product.updated', data: { productSlug: 'deep-crm', teamId } })
})

test('the previous build\'s unchecked reads all find what they dereference', async () => {
  const envelope = await envelopeFor() as unknown as Record<string, unknown>
  // The branch order of that build's `deliverNotification`.
  assert.notEqual(envelope.kind, 'sse')
  assert.notEqual(envelope.kind, 'auth')
  assert.notEqual(envelope.kind, 'document')
  const message = envelope.message as { event?: unknown; ts?: unknown } | undefined
  assert.ok(message, 'the `message` guard passes, so the event is not silently dropped')
  assert.notEqual(message.event, 'executor.status.changed')
  assert.equal(typeof envelope.eventId, 'string', 'a replay event is built from the row id')
  assert.equal(Number.isNaN(new Date(String(message.ts)).getTime()), false)
  assert.ok(Array.isArray(envelope.scopes), 'the per-connection loop filters `scopes`')
})

test('the fan-out delivers it to that team’s sessions only, and does not throw', async () => {
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessTeamEvent: async (input) => input.teamId === teamId && input.selectedTeamId === teamId,
  } })
  const received: Record<string, WsEventMessage[]> = { organization: [], otherTeam: [], channel: [] }
  const connection = (name: 'organization' | 'otherTeam' | 'channel', scopes: WsScope[]) => ({
    close: () => undefined,
    organizationId,
    teamId: scopes.find((scope) => scope.kind === 'team')?.teamId,
    scopes,
    send: (message: WsEventMessage) => { received[name]!.push(message) },
    userId: randomUUID(),
  })
  // A session holds its organisation scope plus its own team's (`withSessionTeamScope`).
  delivery.wsConnections.add(connection('organization', [
    { kind: 'organization', organizationId }, { kind: 'team', organizationId, teamId: parseTeamId(teamId) },
  ]))
  delivery.wsConnections.add(connection('otherTeam', [
    { kind: 'organization', organizationId }, { kind: 'team', organizationId, teamId: parseTeamId(randomUUID()) },
  ]))
  delivery.wsConnections.add(connection('channel', [{ kind: 'channel', channelId: parseChannelId(randomUUID()) }]))
  const written: string[] = []
  delivery.userSseConnections.add({
    kind: 'user',
    channelIds: new Set(),
    hydrating: false,
    lastEventId: 0n,
    organizationId,
    pending: [] as RealtimeReplayEvent[],
    response: { once: () => undefined, write: (chunk: string) => { written.push(chunk); return true } },
    scopes: [{ kind: 'channel', channelId: parseChannelId(randomUUID()) }],
    userId: randomUUID(),
  })

  await assert.doesNotReject(delivery.deliverNotification(await envelopeFor()))
  assert.equal(received.organization?.length, 1)
  assert.equal(received.organization?.[0]?.event, 'integration.product.updated')
  assert.deepEqual(received.otherTeam, [], 'a session in another team hears nothing')
  assert.deepEqual(received.channel, [], 'a connection without the organisation lane hears nothing')
  assert.deepEqual(written, [], 'nor does a user stream subscribed to rooms alone')
})
