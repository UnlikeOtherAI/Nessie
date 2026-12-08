import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ConnectorConnectionContext } from '@nessie/comms-connect'
import { microsoftClientStateMatches, renewMicrosoftMailSubscriptions } from '../src/subscriptions.js'
import type { FetchLike } from '../src/http.js'

const now = Date.parse('2026-10-12T12:00:00Z')
const notificationUrl = 'https://api.example.test/api/comms/webhooks/microsoft'
const connection: ConnectorConnectionContext = {
  id: 'connection', organizationId: 'org', ownerUserId: 'user', provider: 'microsoft',
  externalTenantId: 'tenant', externalUserId: 'person@example.test',
  credential: { accessToken: 'fixture', scopes: ['Mail.Read'] },
}
const response = (status: number, body: unknown) => ({ ok: status < 300, status,
  json: async () => body, text: async () => JSON.stringify(body) })

test('Graph creates HTTPS lifecycle subscription, renews its nonce, and recreates a removed subscription', async () => {
  const calls: Array<{ method?: string; body?: string }> = []
  const fetchImpl: FetchLike = async (_url, init) => {
    assert.ok(init?.body === undefined || typeof init.body === 'string')
    calls.push({ ...init, body: init?.body })
    if (init?.method === 'PATCH') return response(404, {})
    const sent = JSON.parse(init?.body ?? '{}')
    return response(201, { id: 'subscription-1', expirationDateTime: sent.expirationDateTime })
  }
  const created = await renewMicrosoftMailSubscriptions(fetchImpl, connection, notificationUrl, now)
  assert.equal(created.length, 1)
  assert.equal(created[0]?.clientState?.length, 43)
  const request = JSON.parse(calls[0]?.body ?? '{}')
  assert.equal(request.notificationUrl, notificationUrl)
  assert.equal(request.lifecycleNotificationUrl, notificationUrl)
  assert.equal(request.resource, 'me/messages')
  assert.equal(Date.parse(request.expirationDateTime) - now, 3 * 24 * 60 * 60_000)
  await renewMicrosoftMailSubscriptions(fetchImpl, { ...connection, subscriptions: created }, notificationUrl, now)
  assert.deepEqual(calls.slice(1).map((call) => call.method), ['PATCH', 'POST'])
  assert.equal(microsoftClientStateMatches(created[0]?.clientState ?? null, request.clientState), true)
  assert.equal(microsoftClientStateMatches('ab', 'éé'), false)
  assert.equal(microsoftClientStateMatches(null, ''), false)
  assert.deepEqual(await renewMicrosoftMailSubscriptions(fetchImpl, {
    ...connection, credential: { ...connection.credential, scopes: ['User.Read'] },
  }, notificationUrl, now), [])
})

test('ambiguous Graph creation recovers only the same receiver and resource', async () => {
  const fetchImpl: FetchLike = async (_url, init) => init?.method === 'POST' ? response(409, {}) : response(200, {
    value: [{ id: 'orphan', resource: 'me/messages', notificationUrl, clientState: 'retained-secret',
      expirationDateTime: new Date(now + 60_000).toISOString() }],
  })
  const recovered = await renewMicrosoftMailSubscriptions(fetchImpl, connection, notificationUrl, now)
  assert.equal(recovered[0]?.externalSubscriptionId, 'orphan')
  assert.equal(recovered[0]?.clientState, 'retained-secret')
})
