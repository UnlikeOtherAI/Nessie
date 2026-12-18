import type { PrismaClient } from '@prisma/client'
import {
  ConnectorNotRegisteredError,
  resolveConnector,
  type NormalizedEvent,
  type WebhookRequest,
} from '@nessie/comms-connect'
import type { CommsWebhookProcessJobPayload } from '@nessie/schemas'
import { decodePubSubNotification } from '@nessie/comms-google'
import { decodeMicrosoftMailNotifications, microsoftClientStateMatches } from '@nessie/comms-providers'
import { createHash } from 'node:crypto'

import { persistNormalizedEvents } from './comms-persistence.js'
import { dispatchSlackArrivals } from './slack-arrival-triggers.js'
import { enqueueCommsIncrementalSync, enqueueCommsSubscriptionsRenew } from '../queue.js'

/**
 * Worker side of the Individual Communications Connector webhook path. The
 * public API route answers the provider fast (200) and enqueues the raw
 * delivery; this handler resolves the connector, verifies + normalizes it via
 * the adapter's `processWebhook`, persists the resulting events idempotently,
 * and nudges an incremental sync for the affected connection(s).
 *
 * Invalid or unresolvable deliveries are logged and dropped (never rethrown) so
 * a malformed payload cannot trigger a provider retry storm.
 *
 * Connection resolution is by `(provider, externalTenantId)` because the
 * adapter's `processWebhook` is provider-scoped and cannot see Nessie's
 * per-user connections. To avoid writing another user's message into a store
 * where the owner may not have visibility, returned events are persisted only
 * when exactly one active connection matches the tenant; when several users
 * share the tenant, every matching connection is nudged to run its own
 * token-gated incremental sync (the authoritative, visibility-safe path) and no
 * blind cross-user persist happens.
 */
export type CommsWebhookDeps = {
  prisma: PrismaClient
}

const parseBody = (rawBody: string): unknown => {
  try {
    return JSON.parse(rawBody)
  } catch {
    return undefined
  }
}

const groupByTenant = (
  events: readonly NormalizedEvent[],
): Map<string, NormalizedEvent[]> => {
  const byTenant = new Map<string, NormalizedEvent[]>()
  for (const event of events) {
    const bucket = byTenant.get(event.externalTenantId)
    if (bucket) {
      bucket.push(event)
    } else {
      byTenant.set(event.externalTenantId, [event])
    }
  }
  return byTenant
}

export const processCommsWebhookJob = async (
  deps: CommsWebhookDeps,
  payload: CommsWebhookProcessJobPayload,
): Promise<void> => {
  const { prisma } = deps
  const request: WebhookRequest = {
    headers: payload.headers, query: payload.query,
    body: parseBody(payload.rawBody), rawBody: payload.rawBody,
  }
  if (payload.provider === 'google') {
    // This queue entry is created only after the API verifies Pub/Sub's signed
    // identity. Its historyId is a wake hint, never a checkpoint overwrite.
    let signal
    try { signal = decodePubSubNotification(request) } catch { return }
    const connections = await prisma.commsConnection.findMany({
      where: { provider: 'google', externalUserId: signal.emailAddress, status: 'active' },
      select: { id: true },
    })
    for (const connection of connections) await enqueueCommsIncrementalSync(prisma,
      { connectionId: connection.id },
      `gmail-push:${connection.id}:${signal.messageId ?? signal.historyId}`)
    return
  }
  if (payload.provider === 'microsoft') {
    let notifications
    try { notifications = decodeMicrosoftMailNotifications(request) } catch { return }
    const digest = createHash('sha256').update(payload.rawBody).digest('hex')
    for (const notification of notifications) {
      const subscriptions = await prisma.commsSubscription.findMany({
        where: { provider: 'microsoft', externalSubscriptionId: notification.subscriptionId,
          status: 'active', connection: { status: 'active' } },
        select: { id: true, connectionId: true, clientState: true },
      })
      for (const subscription of subscriptions) {
        if (!microsoftClientStateMatches(subscription.clientState, notification.clientState)) continue
        await enqueueCommsIncrementalSync(prisma, { connectionId: subscription.connectionId },
          `graph-push:${subscription.connectionId}:${digest}`)
        if (notification.lifecycleEvent) {
          await prisma.commsSubscription.update({ where: { id: subscription.id },
            data: { expiresAt: new Date(0) } })
          await enqueueCommsSubscriptionsRenew(prisma, {}, `graph-lifecycle:${subscription.id}:${digest}`)
        }
      }
    }
    return
  }

  let connector
  try {
    connector = resolveConnector(payload.provider)
  } catch (error) {
    if (error instanceof ConnectorNotRegisteredError) {
      console.warn(`[comms-webhook] ${error.message} — delivery dropped`)
      return
    }
    throw error
  }

  let events: NormalizedEvent[]
  try {
    events = await connector.processWebhook(request)
  } catch (error) {
    // A failed signature check or malformed payload is expected hostile/noisy
    // traffic — drop it, do not retry.
    console.warn(
      `[comms-webhook] processWebhook failed for ${payload.provider}`,
      error instanceof Error ? error.message : String(error),
    )
    return
  }

  if (events.length === 0) {
    return
  }

  const byTenant = groupByTenant(events)
  const incrementalWindowMs = 30 * 1000
  const bucket = Math.floor(Date.parse(payload.receivedAt) / incrementalWindowMs)

  for (const [externalTenantId, tenantEvents] of byTenant) {
    const connections = await prisma.commsConnection.findMany({
      where: {
        provider: payload.provider,
        externalTenantId,
        status: { not: 'disconnected' },
      },
      select: { id: true, organizationId: true, ownerUserId: true, teamId: true, externalUserId: true },
    })
    if (connections.length === 0) {
      continue
    }

    const sole = connections.length === 1 ? connections[0] : undefined
    if (sole) {
      // The import and its arrival watches commit together: a delivery the
      // incremental sync finds again is a duplicate and never dispatches.
      await prisma.$transaction(async (tx) => {
        const persisted = await persistNormalizedEvents(
          tx,
          { connectionId: sole.id, organizationId: sole.organizationId },
          tenantEvents,
        )
        if (payload.provider === 'slack' && persisted.inserted > 0) {
          await dispatchSlackArrivals(tx, sole, persisted.insertedEvents)
        }
      })
    }

    for (const connection of connections) {
      await enqueueCommsIncrementalSync(
        prisma,
        { connectionId: connection.id },
        `comms-webhook-incremental:${connection.id}:${bucket}`,
      )
    }
  }
}
