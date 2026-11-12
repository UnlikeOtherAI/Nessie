import type { PrismaClient } from '@prisma/client'
import type { CommsWebhookProcessJobPayload } from '@nessie/schemas'
import { decodePubSubNotification } from '@nessie/comms-google'
import { decodeMicrosoftMailNotifications, microsoftClientStateMatches, verifySlackSignature } from '@nessie/comms-providers'
import { createHash } from 'node:crypto'
import { enqueueCommsIncrementalSync, enqueueCommsSubscriptionsRenew } from '../queue.js'

export type CommsWebhookDeps = { prisma: PrismaClient }
type Receipt = Extract<CommsWebhookProcessJobPayload, { version: 1 }>
const digest = (value: string): string => createHash('sha256').update(value).digest('hex')

/** Retained pre-upgrade deliveries authenticate their raw proof at server-recorded arrival, not dequeue time. */
const legacyReceipt = async (prisma: PrismaClient,
  payload: Exclude<CommsWebhookProcessJobPayload, { version: 1 }>): Promise<Receipt | null> => {
  const receivedAtMs = Date.parse(payload.receivedAt)
  if (!Number.isFinite(receivedAtMs)) return null
  let body: unknown
  try { body = JSON.parse(payload.rawBody) } catch { return null }
  const request = { headers: payload.headers, body, rawBody: payload.rawBody }
  const deliveryId = digest(payload.rawBody)
  const base = { version: 1 as const, receivedAt: payload.receivedAt, deliveryId }
  if (payload.provider === 'slack') {
    const signingSecret = process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
    if (!signingSecret) throw new Error('Slack webhook verification is not configured')
    try {
      verifySlackSignature({ signingSecret, rawBody: payload.rawBody, nowMs: receivedAtMs,
        signature: payload.headers['x-slack-signature'], timestamp: payload.headers['x-slack-request-timestamp'] })
    } catch { return null }
    const envelope = body as { type?: unknown; team_id?: unknown }
    return envelope?.type === 'event_callback' && typeof envelope.team_id === 'string' && envelope.team_id
      ? { ...base, provider: 'slack', externalTenantId: envelope.team_id } : null
  }
  if (payload.provider === 'google') {
    try {
      const signal = decodePubSubNotification(request)
      return { ...base, provider: 'google', emailAddress: signal.emailAddress, historyId: signal.historyId }
    } catch { return null }
  }
  let notifications
  try { notifications = decodeMicrosoftMailNotifications(request) } catch { return null }
  const subscriptions = []
  for (const notification of notifications) {
    const matches = await prisma.commsSubscription.findMany({ where: {
      provider: 'microsoft', externalSubscriptionId: notification.subscriptionId,
      status: 'active', connection: { status: 'active' },
    }, select: { id: true, connectionId: true, clientState: true } })
    subscriptions.push(...matches.filter(row => microsoftClientStateMatches(row.clientState, notification.clientState))
      .map(row => ({ id: row.id, connectionId: row.connectionId, clientStateHash: digest(notification.clientState),
        ...(notification.lifecycleEvent ? { lifecycleEvent: notification.lifecycleEvent } : {}) })))
  }
  return { ...base, provider: 'microsoft', subscriptions }
}

/** A delivery only wakes token-authorized sync. Connection count never authorizes webhook message persistence. */
export const processCommsWebhookJob = async (
  { prisma }: CommsWebhookDeps, payload: CommsWebhookProcessJobPayload,
): Promise<void> => {
  const receipt = 'version' in payload ? payload : await legacyReceipt(prisma, payload)
  if (!receipt) return
  if (receipt.provider === 'microsoft') {
    for (const hint of receipt.subscriptions) {
      const subscription = await prisma.commsSubscription.findFirst({ where: {
        id: hint.id, connectionId: hint.connectionId, provider: 'microsoft', status: 'active', connection: { status: 'active' },
      }, select: { clientState: true } })
      if (!subscription?.clientState || digest(subscription.clientState) !== hint.clientStateHash) continue
      await enqueueCommsIncrementalSync(prisma, { connectionId: hint.connectionId },
        'graph-push:' + hint.connectionId + ':' + receipt.deliveryId)
      if (hint.lifecycleEvent) {
        await prisma.commsSubscription.updateMany({ where: { id: hint.id, clientState: subscription.clientState },
          data: { expiresAt: new Date(0) } })
        await enqueueCommsSubscriptionsRenew(prisma, {}, 'graph-lifecycle:' + hint.id + ':' + receipt.deliveryId)
      }
    }
    return
  }
  const connections = await prisma.commsConnection.findMany({ where: {
    provider: receipt.provider, status: 'active',
    ...(receipt.provider === 'google' ? { externalUserId: receipt.emailAddress } : { externalTenantId: receipt.externalTenantId }),
  }, select: { id: true } })
  for (const connection of connections) {
    await enqueueCommsIncrementalSync(prisma, { connectionId: connection.id },
      'comms-webhook-incremental:' + connection.id + ':' + receipt.deliveryId)
  }
}
