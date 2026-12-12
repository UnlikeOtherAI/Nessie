import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { ConnectorConnectionContext, SubscriptionDescriptor, WebhookRequest } from '@nessie/comms-connect'
import { MicrosoftApiError } from './errors.js'
import { MICROSOFT_GRAPH_BASE, requestJson, type FetchLike } from './http.js'

export type MicrosoftMailNotification = {
  subscriptionId: string
  clientState: string
  lifecycleEvent?: 'reauthorizationRequired' | 'subscriptionRemoved' | 'missed'
}

/** Notification content is a hint; Graph delta remains the authoritative read. */
export const decodeMicrosoftMailNotifications = (request: WebhookRequest): MicrosoftMailNotification[] => {
  const body = request.body as { value?: unknown[] } | null
  if (!body || !Array.isArray(body.value) || body.value.length > 1000) throw new Error('Invalid Graph notifications')
  return body.value.map((value) => {
    const row = value as Record<string, unknown>
    if (!row || typeof row.subscriptionId !== 'string' || row.subscriptionId.length > 200
      || typeof row.clientState !== 'string' || row.clientState.length > 256) {
      throw new Error('Invalid Graph notification identity')
    }
    const lifecycleEvent = row.lifecycleEvent
    if (lifecycleEvent !== undefined && lifecycleEvent !== 'reauthorizationRequired'
      && lifecycleEvent !== 'subscriptionRemoved' && lifecycleEvent !== 'missed') {
      throw new Error('Invalid Graph lifecycle notification')
    }
    return { subscriptionId: row.subscriptionId, clientState: row.clientState,
      ...(lifecycleEvent ? { lifecycleEvent } : {}) }
  })
}

export const microsoftClientStateMatches = (stored: string | null, received: string): boolean => {
  if (!stored) return false
  const expected = Buffer.from(stored)
  const actual = Buffer.from(received)
  return expected.byteLength === actual.byteLength && timingSafeEqual(expected, actual)
}

export const renewMicrosoftMailSubscriptions = async (
  fetchImpl: FetchLike,
  connection: ConnectorConnectionContext,
  notificationUrl: string | undefined,
  now: number,
): Promise<SubscriptionDescriptor[]> => {
  if (!notificationUrl
    || !connection.credential.scopes.some((scope) => /^Mail\.Read(?:Write)?$/i.test(scope))) return []
  const url = new URL(notificationUrl)
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Graph requires an HTTPS receiver')
  // Three days is below Graph's 10,080-minute ceiling for Outlook messages.
  const expirationDateTime = new Date(now + 3 * 24 * 60 * 60_000).toISOString()
  const existing = connection.subscriptions?.[0]
  const headers = { authorization: `Bearer ${connection.credential.accessToken}`, 'content-type': 'application/json' }
  if (existing) {
    try {
      const { body } = await requestJson(fetchImpl, 'subscriptions.renew',
        `${MICROSOFT_GRAPH_BASE}/subscriptions/${encodeURIComponent(existing.externalSubscriptionId)}`, {
          method: 'PATCH', headers, body: JSON.stringify({ expirationDateTime }),
        })
      const updated = body as { expirationDateTime?: string }
      return [{ ...existing, expiresAt: updated.expirationDateTime ?? expirationDateTime }]
    } catch (error) {
      if (!(error instanceof MicrosoftApiError) || error.status !== 404) throw error
    }
  }
  const clientState = randomBytes(32).toString('base64url')
  let body: unknown
  try {
    ({ body } = await requestJson(fetchImpl, 'subscriptions.create', `${MICROSOFT_GRAPH_BASE}/subscriptions`, {
    method: 'POST', headers,
    body: JSON.stringify({
      changeType: 'created,updated,deleted', resource: 'me/messages',
      notificationUrl, lifecycleNotificationUrl: notificationUrl,
      expirationDateTime, clientState,
    }),
    }))
  } catch (error) {
    if (!(error instanceof MicrosoftApiError) || error.status !== 409) throw error
    // Recover a create that Graph accepted before our process saved its result.
    const listed = await requestJson(fetchImpl, 'subscriptions.recover', `${MICROSOFT_GRAPH_BASE}/subscriptions`, { headers })
    const rows = (listed.body as { value?: Array<{ id?: string; resource?: string; notificationUrl?: string;
      clientState?: string; expirationDateTime?: string }> }).value ?? []
    const recovered = rows.find((row) => row.notificationUrl === notificationUrl
      && row.resource === 'me/messages' && row.id && row.clientState
      && row.expirationDateTime && Date.parse(row.expirationDateTime) > now)
    if (!recovered?.id || !recovered.clientState || !recovered.expirationDateTime) throw error
    return [{ externalSubscriptionId: recovered.id, clientState: recovered.clientState,
      expiresAt: recovered.expirationDateTime }]
  }
  const created = body as { id?: string; expirationDateTime?: string }
  if (!created.id || !created.expirationDateTime || !Number.isFinite(Date.parse(created.expirationDateTime))) {
    throw new Error('Graph returned an invalid subscription')
  }
  return [{ externalSubscriptionId: created.id, clientState, expiresAt: created.expirationDateTime }]
}

export const stopMicrosoftMailSubscriptions = async (
  fetchImpl: FetchLike, connection: ConnectorConnectionContext,
): Promise<void> => {
  for (const subscription of connection.subscriptions ?? []) {
    try {
      await fetchImpl(`${MICROSOFT_GRAPH_BASE}/subscriptions/${encodeURIComponent(subscription.externalSubscriptionId)}`, {
        method: 'DELETE', headers: { authorization: `Bearer ${connection.credential.accessToken}` },
      })
    } catch { /* Local revocation is authoritative even when Graph is unavailable. */ }
  }
}
