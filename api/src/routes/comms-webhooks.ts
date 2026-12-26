import { requestRecord } from '../lib/request-input.js'
import { captureApiFault } from '../lib/api-faults.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { COMMS_WEBHOOK_PROCESS_TOPIC, type CommsProvider } from '@nessie/schemas'

import { enqueueQueueJob } from '@nessie/db'
import {
  SLACK_SIGNING_SECRET_ENV,
  decodeMicrosoftMailNotifications,
  microsoftClientStateMatches,
  verifySlackSignature,
} from '@nessie/comms-providers'
import type { RequestWithRawBody } from '../lib/server-context.js'
import type { RouteDeps } from './types.js'
import { createGmailPushVerifier } from '../services/gmail-push-auth.js'
import { z } from 'zod'

const COMMS_WEBHOOK_BODY_LIMIT = 256 * 1024
const MAX_GRAPH_SUBSCRIPTIONS_PER_WEBHOOK = 256

const firstHeader = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value

/**
 * Public (unauthenticated) inbound provider webhooks for the Individual
 * Communications Connector. These handlers are deliberately minimal: they
 * answer the provider fast, authenticate Google push before queueing, and hand
 * off to `comms.webhook.process`. Slack signatures and Graph subscription
 * nonces are verified by the worker. Google/Graph bearer headers are discarded.
 *
 * Slack's URL-verification challenge is the one thing answered synchronously
 * here (Slack expects the `challenge` echoed on the same request); full request
 * signature verification still happens in the worker connector.
 */

const flattenHeaders = (request: FastifyRequest): Record<string, string> => {
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') {
      headers[key] = value
    } else if (Array.isArray(value)) {
      headers[key] = value.join(',')
    }
  }
  return headers
}

const flattenQuery = (request: FastifyRequest): Record<string, string> => {
  const query: Record<string, string> = {}
  const raw = requestRecord.parse(request.query)
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (typeof value === 'string') {
      query[key] = value
    }
  }
  return query
}

const readRawBody = (request: FastifyRequest): string => {
  const raw = (request as RequestWithRawBody).rawBody
  if (raw) return raw.toString('utf8')
  if (typeof request.body === 'string') return request.body
  return JSON.stringify(request.body ?? {})
}

export const registerCommsWebhookRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma } = deps
  const verifyGoogle = createGmailPushVerifier({
    audience: process.env.NESSIE_COMMS_GOOGLE_PUBSUB_AUDIENCE ?? '',
    serviceAccount: process.env.NESSIE_COMMS_GOOGLE_PUBSUB_SERVICE_ACCOUNT ?? '',
  })

  const handleDelivery = async (
    request: FastifyRequest,
    reply: FastifyReply,
    provider: CommsProvider,
  ): Promise<FastifyReply> => {
    try {
      await enqueueQueueJob(prisma, {
        topic: COMMS_WEBHOOK_PROCESS_TOPIC,
        payload: {
          provider,
          // Authenticated Google bearer tokens must never enter the queue.
          headers: provider === 'google' || provider === 'microsoft' ? {} : flattenHeaders(request),
          query: flattenQuery(request),
          rawBody: readRawBody(request),
          receivedAt: new Date().toISOString(),
        },
      })
    } catch (error) {
      captureApiFault(error, 'webhook', 'comms_enqueue_failed', request)
      // Never fail the provider: the reconciliation sweep recovers a dropped
      // delivery. Log and still ack.
      request.log.error({ provider }, 'comms webhook enqueue failed')
    }
    return reply.code(200).send({ ok: true })
  }

  // ── POST /api/comms/webhooks/slack ────────────────────────────────────────
  app.post(
    '/api/comms/webhooks/slack',
    { bodyLimit: COMMS_WEBHOOK_BODY_LIMIT, config: { public: true } },
    async (request, reply) => {
      const signingSecret = process.env[SLACK_SIGNING_SECRET_ENV]?.trim() ?? ''
      if (!signingSecret) {
        return reply.code(401).send({ ok: false })
      }
      try {
        verifySlackSignature({
          signingSecret,
          signature: firstHeader(request.headers['x-slack-signature']),
          timestamp: firstHeader(request.headers['x-slack-request-timestamp']),
          rawBody: readRawBody(request),
          nowMs: Date.now(),
        })
      } catch {
        return reply.code(401).send({ ok: false })
      }
      const body = request.body as { type?: string; challenge?: string } | undefined
      if (body?.type === 'url_verification' && typeof body.challenge === 'string') {
        return reply.code(200).send({ challenge: body.challenge })
      }
      return handleDelivery(request, reply, 'slack')
    },
  )

  // ── POST /api/comms/webhooks/google ───────────────────────────────────────
  app.post(
    '/api/comms/webhooks/google',
    { bodyLimit: COMMS_WEBHOOK_BODY_LIMIT, config: { public: true } },
    async (request, reply) => {
      if (!(await verifyGoogle(request.headers.authorization))) {
        return reply.code(401).send({ ok: false })
      }
      return handleDelivery(request, reply, 'google')
    },
  )

  app.post(
    '/api/comms/webhooks/microsoft',
    { bodyLimit: COMMS_WEBHOOK_BODY_LIMIT, config: { public: true } },
    async (request, reply) => {
      const parsed = z.object({ validationToken: z.string().min(1).max(4096).optional() })
        .passthrough().safeParse(request.query)
      if (!parsed.success) return reply.code(400).send({ ok: false })
      // Graph verifies both notification and lifecycle URLs using this challenge.
      if (parsed.data.validationToken) return reply.type('text/plain').code(200).send(parsed.data.validationToken)
      let notifications
      try {
        notifications = decodeMicrosoftMailNotifications({
          headers: {},
          query: flattenQuery(request),
          body: request.body,
          rawBody: readRawBody(request),
        })
      } catch {
        return reply.code(401).send({ ok: false })
      }
      const subscriptionIds = [...new Set(notifications.map((item) => item.subscriptionId))]
      if (subscriptionIds.length === 0) return reply.code(401).send({ ok: false })
      if (subscriptionIds.length > MAX_GRAPH_SUBSCRIPTIONS_PER_WEBHOOK) {
        return reply.code(400).send({ ok: false })
      }
      const subscriptions = await prisma.commsSubscription.findMany({
        where: {
          provider: 'microsoft',
          externalSubscriptionId: { in: subscriptionIds },
          status: 'active',
          connection: { status: 'active' },
        },
        select: { externalSubscriptionId: true, clientState: true },
      })
      const verified = notifications.some((notification) =>
        subscriptions.some((subscription) =>
          subscription.externalSubscriptionId === notification.subscriptionId
          && microsoftClientStateMatches(subscription.clientState, notification.clientState),
        ),
      )
      if (!verified) return reply.code(401).send({ ok: false })
      return handleDelivery(request, reply, 'microsoft')
    },
  )
}
