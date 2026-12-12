import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { COMMS_WEBHOOK_PROCESS_TOPIC, type CommsProvider } from '@nessie/schemas'
import { z } from 'zod'

import { enqueueQueueJob } from '@nessie/db'
import { sendAck } from '../../../platform/http.js'
import type { RequestWithRawBody } from '../../../platform/server-context.js'
import type { CommsSectionDeps } from '../deps.js'

/**
 * Public (unauthenticated) inbound provider webhooks for the Individual
 * Communications Connector. These handlers are deliberately minimal: they
 * answer the provider fast (always 200 to avoid retry storms), snapshot the raw
 * bytes + headers, and hand off to the `comms.webhook.process` worker job which
 * resolves the connector, verifies the signature, normalizes, and persists.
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

const WebhookQuerySchema = z.record(z.unknown()).default({})
const SlackChallengeBodySchema = z.object({
  type: z.literal('url_verification'),
  challenge: z.string(),
}).passthrough()

const flattenQuery = (request: FastifyRequest): Record<string, string> => {
  const query: Record<string, string> = {}
  const parsed = WebhookQuerySchema.safeParse(request.query)
  for (const [key, value] of Object.entries(parsed.success ? parsed.data : {})) {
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
  deps: CommsSectionDeps,
): void => {
  const { prisma } = deps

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
          headers: flattenHeaders(request),
          query: flattenQuery(request),
          rawBody: readRawBody(request),
          receivedAt: new Date().toISOString(),
        },
      })
    } catch (error) {
      // Never fail the provider: the reconciliation sweep recovers a dropped
      // delivery. Log and still ack.
      request.log.error({ err: error, provider }, 'comms webhook enqueue failed')
    }
    return sendAck(reply)
  }

  // ── POST /webhooks/slack ──────────────────────────────────────────────────
  app.post(
    '/webhooks/slack',
    { config: { public: true, rateLimitBucket: 'commsWebhookIp' } },
    async (request, reply) => {
      const challenge = SlackChallengeBodySchema.safeParse(request.body)
      if (challenge.success) {
        return reply.code(200).send({ challenge: challenge.data.challenge })
      }
      return handleDelivery(request, reply, 'slack')
    },
  )

  // ── POST /webhooks/google ─────────────────────────────────────────────────
  app.post(
    '/webhooks/google',
    { config: { public: true, rateLimitBucket: 'commsWebhookIp' } },
    async (request, reply) => handleDelivery(request, reply, 'google'),
  )
}
