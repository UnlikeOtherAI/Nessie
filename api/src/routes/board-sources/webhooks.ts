import { routeParams } from '../../lib/request-input.js'
import { captureApiFault } from '../../lib/api-faults.js'
import { createHash } from 'node:crypto'

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC, BoardSourceProviderSchema } from '@nessie/schemas'
import {
  AdapterNotRegisteredError,
  type BoardSourceAdapter,
  type BoardSourceProvider,
  type WebhookRequest,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import { enqueueQueueJob } from '@nessie/db'
import { buildBoardSourceWebhookSecrets, webhookCallbackUrl } from '@nessie/team-admin'

import type { RequestWithRawBody } from '../../lib/server-context.js'

import type { RouteDeps } from '../types.js'

/**
 * Vendor webhook intake.
 *
 * Public and always responds 202 so unauthenticated callers learn nothing about
 * configured providers or sources, while still verifying the webhook signature
 * or per-source callback token synchronously at ingress before writing to the
 * queue. Forged or malformed deliveries are dropped without touching `queue_jobs`.
 */

const deliveryIdempotencyKey = (
  provider: BoardSourceProvider,
  token: string | undefined,
  deliveryId: string | null,
  rawBody: string,
): string => {
  const scope = `board-source-webhook:${provider}:${token ?? '-'}`
  if (deliveryId) return `${scope}:${deliveryId}`
  return `${scope}:body:${createHash('sha256').update(rawBody).digest('hex')}`
}

export const registerBoardSourceWebhookRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma } = deps

  // Trello sends a HEAD to prove the callback exists before it will register.
  app.head('/api/board-sources/webhooks/:provider/:token', { config: { public: true } }, async (_request, reply) =>
    reply.code(200).send(),
  )
  app.head('/api/board-sources/webhooks/:provider', { config: { public: true } }, async (_request, reply) =>
    reply.code(200).send(),
  )

  const handle = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = routeParams(request.params, 'provider')
    const parsed = BoardSourceProviderSchema.safeParse(params.provider)
    // A 202 either way: telling an unauthenticated caller which providers this
    // deployment runs is information it has no reason to have.
    if (!parsed.success) return reply.code(202).send()

    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers[name.toLowerCase()] = value
    }

    // The raw body, byte for byte: every provider signs bytes, and a
    // re-serialised object would not verify.
    const bytes = (request as RequestWithRawBody).rawBody
    if (!bytes) throw new Error('Board webhook requires the raw-body JSON parser')
    const rawBody = new TextDecoder('utf-8', { fatal: true }).decode(bytes)

    let adapter: BoardSourceAdapter
    try {
      adapter = resolveBoardSourceAdapter(parsed.data)
    } catch (cause) {
      if (cause instanceof AdapterNotRegisteredError) return reply.code(202).send()
      throw cause
    }

    const receivedAt = Date.now()
    const webhookRequest: WebhookRequest = {
      provider: parsed.data,
      headers,
      rawBody,
      receivedAt,
      ...(params.token ? { token: params.token } : {}),
    }

    let containerKey: string | null = null
    let deliveryId: string | null = null
    try {
      const delivery = adapter.parseWebhook(webhookRequest)
      containerKey = delivery.containerKey
      deliveryId = delivery.deliveryId
    } catch {
      return reply.code(202).send()
    }

    const tokenHash = params.token
      ? createHash('sha256').update(params.token).digest('hex')
      : null
    const sources = await prisma.boardSource.findMany({
      where: {
        provider: parsed.data,
        healthState: { not: 'paused' },
        ...(containerKey ? { containerKey } : tokenHash ? { webhookTokenHash: tokenHash } : {}),
      },
      take: 20,
      select: {
        id: true,
        webhookTokenHash: true,
        webhookSecretCiphertext: true,
        connection: { select: { currentAuthorityEpochId: true } },
      },
    })

    const secretDeps = {
      encryptionSecret: deps.encryptionKeyRing ?? deps.authSecret,
      publicApiUrl: deps.config?.api?.publicUrl,
    }
    const deliveryMeta = {
      provider: parsed.data,
      ...(params.token ? { token: params.token } : {}),
    }

    let verified = false
    let sourceEpochs: Record<string, string> = {}
    if (sources.length > 0) {
      const matchingSources = sources.filter((source) => {
        try {
          return adapter.verifyWebhook(
            webhookRequest,
            buildBoardSourceWebhookSecrets(secretDeps, source, deliveryMeta),
          )
        } catch {
          return false
        }
      })
      verified = matchingSources.length > 0
      sourceEpochs = Object.fromEntries(
        matchingSources.flatMap((source) =>
          source.connection.currentAuthorityEpochId
            ? [[source.id, source.connection.currentAuthorityEpochId]]
            : []),
      )
    } else {
      // No active source rows matched (or a deployment-level secret verifies
      // before source lookup). Drop unless the adapter verifies with app-level
      // secrets so forged traffic can never write to `queue_jobs`.
      const appSecrets = secretDeps.publicApiUrl && params.token
        ? { callbackUrl: webhookCallbackUrl(secretDeps.publicApiUrl, parsed.data, params.token) }
        : {}
      try {
        verified = adapter.verifyWebhook(webhookRequest, appSecrets)
      } catch {
        verified = false
      }
    }

    if (!verified) return reply.code(202).send()

    try {
      await enqueueQueueJob(prisma, {
        idempotencyKey: deliveryIdempotencyKey(parsed.data, params.token, deliveryId, rawBody),
        payload: {
          provider: parsed.data,
          sourceEpochs,
          headers,
          rawBody,
          receivedAt,
          ...(params.token ? { token: params.token } : {}),
        },
        topic: BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC,
      })
    } catch (error) {
      captureApiFault(error, 'webhook', 'board_source_enqueue_failed', request, 500)
      throw error
    }
    return reply.code(202).send()
  }

  const webhookBodyLimit = 256 * 1024
  app.post('/api/board-sources/webhooks/:provider/:token',
    { bodyLimit: webhookBodyLimit, config: { public: true } }, handle)
  app.post('/api/board-sources/webhooks/:provider',
    { bodyLimit: webhookBodyLimit, config: { public: true } }, handle)
}
