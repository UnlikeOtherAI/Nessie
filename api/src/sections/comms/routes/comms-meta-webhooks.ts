import { createHash } from 'node:crypto'

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { answerMetaWebhookChallenge, verifyMetaSignature } from '@nessie/comms-meta'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_META_WEBHOOK_TOPIC,
  CommsMetaWebhookJobPayloadSchema,
} from '@nessie/schemas'

import { sendApiError } from '../../../platform/http.js'
import type { RequestWithRawBody } from '../../../platform/server-context.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import type { CommsSectionDeps } from '../deps.js'

const MetaChallengeQuerySchema = z.object({
  'hub.challenge': z.string().optional(),
  'hub.mode': z.string().optional(),
  'hub.verify_token': z.string().optional(),
}).passthrough()

const header = (value: string | string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined

/**
 * Meta's webhook for Facebook Page and Instagram messages
 * (docs/plans/2026-09-28-comms/meta-channels.md §8). Unlike the Slack and
 * Google intakes, the signature is verified here, over the exact bytes that
 * arrived, before anything is queued: an unauthenticated body never enters the
 * queue. A verified body that cannot be queued answers 500 so Meta retries it;
 * a duplicate delivery of the same bytes queues nothing new.
 */
export const registerCommsMetaWebhookRoutes = (
  app: FastifyInstance,
  deps: CommsSectionDeps,
  meta: CommsMetaRuntime | null,
): void => {
  const { prisma } = deps

  app.get('/webhooks/meta', { config: { public: true } }, async (request, reply) => {
    if (!meta) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
    const parsedQuery = MetaChallengeQuerySchema.safeParse(request.query)
    const query = parsedQuery.success ? parsedQuery.data : {}
    const challenge = answerMetaWebhookChallenge({
      verifyToken: meta.config.webhookVerifyToken,
      mode: query['hub.mode'],
      token: query['hub.verify_token'],
      challenge: query['hub.challenge'],
    })
    if (challenge === null) return sendApiError(reply, 403, 'FORBIDDEN', 'Verification refused')
    return reply.code(200).type('text/plain; charset=utf-8').send(challenge)
  })

  app.post(
    '/webhooks/meta',
    { config: { public: true, rateLimitBucket: 'commsWebhookIp' } },
    async (request, reply) => {
    if (!meta) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
    const rawBody = (request as RequestWithRawBody).rawBody
    if (!rawBody || !verifyMetaSignature({
      appSecret: meta.config.appSecret,
      signatureHeader: header(request.headers['x-hub-signature-256']),
      rawBody,
    })) {
      return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'The delivery is not signed by this app')
    }
    try {
      await enqueueQueueJob(prisma, {
        topic: COMMS_META_WEBHOOK_TOPIC,
        payload: CommsMetaWebhookJobPayloadSchema.parse({
          rawBody: rawBody.toString('utf8'),
          receivedAt: new Date().toISOString(),
        }),
        idempotencyKey: `comms-meta-webhook:${createHash('sha256').update(rawBody).digest('hex')}`,
      })
    } catch (error) {
      request.log.error({ err: error instanceof Error ? error.name : 'unknown' },
        'Meta webhook delivery could not be queued')
      return sendApiError(reply, 500, 'QUEUE_UNAVAILABLE', 'The delivery could not be queued')
    }
    return reply.code(200).type('text/plain; charset=utf-8').send('EVENT_RECEIVED')
  })
}
