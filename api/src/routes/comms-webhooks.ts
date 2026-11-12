import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { COMMS_WEBHOOK_PROCESS_TOPIC, type CommsWebhookProcessJobPayload } from '@nessie/schemas'
import { enqueueQueueJob } from '@nessie/db'
import { decodePubSubNotification } from '@nessie/comms-google'
import { decodeMicrosoftMailNotifications, microsoftClientStateMatches, verifySlackSignature } from '@nessie/comms-providers'
import { z } from 'zod'
import type { RequestWithRawBody } from '../lib/server-context.js'
import type { RouteDeps } from './types.js'
import { createGmailPushVerifier } from '../services/gmail-push-auth.js'

const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
const SlackEnvelope = z.discriminatedUnion('type', [
  z.object({ type: z.literal('url_verification'), challenge: z.string().max(4096) }),
  z.object({ type: z.literal('event_callback'), team_id: z.string().min(1).max(200),
    event_id: z.string().min(1).max(200) }),
])

/** Authenticate at arrival; the queue carries only routing hints, never message content or bearer secrets. */
export const registerCommsWebhookRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  const verifyGoogle = createGmailPushVerifier({
    audience: process.env.NESSIE_COMMS_GOOGLE_PUBSUB_AUDIENCE ?? '',
    serviceAccount: process.env.NESSIE_COMMS_GOOGLE_PUBSUB_SERVICE_ACCOUNT ?? '',
  })
  const enqueue = async (request: FastifyRequest, reply: FastifyReply,
    receipt: CommsWebhookProcessJobPayload & { version: 1; deliveryId: string }) => {
    try {
      await enqueueQueueJob(prisma, { topic: COMMS_WEBHOOK_PROCESS_TOPIC, payload: receipt,
        idempotencyKey: 'comms-receipt:' + receipt.provider + ':' + receipt.deliveryId })
    } catch {
      request.log.error({ provider: receipt.provider }, 'comms webhook enqueue failed')
      return reply.header('Retry-After', '5').code(503).send({ ok: false })
    }
    return reply.code(200).send({ ok: true })
  }

  app.post('/api/comms/webhooks/slack', { config: { public: true } }, async (request, reply) => {
    const secret = process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
    if (!secret) return reply.code(503).send({ ok: false })
    const raw = (request as RequestWithRawBody).rawBody
    if (!raw) return reply.code(400).send({ ok: false })
    const receivedAt = new Date()
    try {
      verifySlackSignature({ signingSecret: secret, rawBody: raw.toString('utf8'), nowMs: receivedAt.getTime(),
        signature: typeof request.headers['x-slack-signature'] === 'string' ? request.headers['x-slack-signature'] : undefined,
        timestamp: typeof request.headers['x-slack-request-timestamp'] === 'string'
          ? request.headers['x-slack-request-timestamp'] : undefined })
    } catch { return reply.code(401).send({ ok: false }) }
    let body: unknown
    try { body = JSON.parse(raw.toString('utf8')) } catch { return reply.code(400).send({ ok: false }) }
    const parsed = SlackEnvelope.safeParse(body)
    if (!parsed.success) return reply.code(400).send({ ok: false })
    if (parsed.data.type === 'url_verification') return reply.send({ challenge: parsed.data.challenge })
    return enqueue(request, reply, { version: 1, provider: 'slack', receivedAt: receivedAt.toISOString(),
      deliveryId: digest(JSON.stringify([parsed.data.team_id, parsed.data.event_id])),
      externalTenantId: parsed.data.team_id })
  })

  app.post('/api/comms/webhooks/google', { config: { public: true } }, async (request, reply) => {
    if (!(await verifyGoogle(request.headers.authorization))) return reply.code(401).send({ ok: false })
    let signal
    try { signal = decodePubSubNotification({ headers: {}, body: request.body }) }
    catch { return reply.code(400).send({ ok: false }) }
    return enqueue(request, reply, { version: 1, provider: 'google', receivedAt: new Date().toISOString(),
      deliveryId: digest(JSON.stringify([signal.emailAddress, signal.messageId ?? signal.historyId])),
      emailAddress: signal.emailAddress, historyId: signal.historyId })
  })

  app.post('/api/comms/webhooks/microsoft', { config: { public: true } }, async (request, reply) => {
    const parsed = z.object({ validationToken: z.string().min(1).max(4096).optional() })
      .passthrough().safeParse(request.query)
    if (!parsed.success) return reply.code(400).send({ ok: false })
    if (parsed.data.validationToken) return reply.type('text/plain').code(200).send(parsed.data.validationToken)
    let notifications
    try { notifications = decodeMicrosoftMailNotifications({ headers: {}, body: request.body }) }
    catch { return reply.code(400).send({ ok: false }) }
    const subscriptions = []
    for (const notification of notifications) {
      const matches = await prisma.commsSubscription.findMany({
        where: { provider: 'microsoft', externalSubscriptionId: notification.subscriptionId,
          status: 'active', connection: { status: 'active' } },
        select: { id: true, connectionId: true, clientState: true },
      })
      const valid = matches.filter(row => microsoftClientStateMatches(row.clientState, notification.clientState))
      if (valid.length === 0) return reply.code(401).send({ ok: false })
      subscriptions.push(...valid.map(row => ({ id: row.id, connectionId: row.connectionId,
        clientStateHash: digest(notification.clientState),
        ...(notification.lifecycleEvent ? { lifecycleEvent: notification.lifecycleEvent } : {}) })))
    }
    if (subscriptions.length === 0) return reply.code(400).send({ ok: false })
    // Includes provider change/resource identity for dedup without retaining provider content.
    return enqueue(request, reply, { version: 1, provider: 'microsoft', receivedAt: new Date().toISOString(),
      deliveryId: digest(JSON.stringify(request.body)), subscriptions })
  })
}
