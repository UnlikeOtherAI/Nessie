import { requestRecord } from '../lib/request-input.js'
import { captureApiFault } from '../lib/api-faults.js'
import { createHash } from 'node:crypto'

import type { FastifyInstance } from 'fastify'
import { answerMetaWebhookChallenge, verifyMetaSignature } from '@nessie/comms-meta'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_META_WEBHOOK_TOPIC,
  CommsMetaWebhookJobPayloadSchema,
} from '@nessie/schemas'

import { sendApiError } from '../lib/api.js'
import type { RequestWithRawBody } from '../lib/server-context.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import type { RouteDeps } from './types.js'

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
  deps: RouteDeps,
  meta: CommsMetaRuntime | null,
): void => {
  const { prisma } = deps

  app.get('/api/comms/webhooks/meta', { config: { public: true } }, async (request, reply) => {
    if (!meta) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
    const query = requestRecord.parse(request.query)
    const text = (name: string) => typeof query[name] === 'string' ? query[name] as string : undefined
    const challenge = answerMetaWebhookChallenge({
      verifyToken: meta.config.webhookVerifyToken,
      mode: text('hub.mode'),
      token: text('hub.verify_token'),
      challenge: text('hub.challenge'),
    })
    if (challenge === null) return sendApiError(reply, 403, 'FORBIDDEN', 'Verification refused')
    return reply.code(200).type('text/plain; charset=utf-8').send(challenge)
  })

  app.post('/api/comms/webhooks/meta', { config: { public: true } }, async (request, reply) => {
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
      captureApiFault(error, 'webhook', 'comms_meta_enqueue_failed', request, 500)
      request.log.error({ err: error instanceof Error ? error.name : 'unknown' },
        'Meta webhook delivery could not be queued')
      return sendApiError(reply, 500, 'QUEUE_UNAVAILABLE', 'The delivery could not be queued')
    }
    return reply.code(200).type('text/plain; charset=utf-8').send('EVENT_RECEIVED')
  })
}
