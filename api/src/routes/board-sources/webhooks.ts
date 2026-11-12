import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC, BoardSourceProviderSchema } from '@nessie/schemas'
import { AdapterNotRegisteredError, resolveBoardSourceAdapter } from '@nessie/board-sources'
import { enqueueQueueJob } from '@nessie/db'
import { boardSourceWebhookSecrets } from '@nessie/team-admin'
import type { RequestWithRawBody } from '../../lib/server-context.js'
import type { RouteDeps } from '../types.js'
import { legacyWebhookEpochs } from './webhook-legacy.js'

/** Public intake authenticates before reserving an ID or persisting any fan-out. */
export const registerBoardSourceWebhookRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  // Trello probes its callback before registration.
  app.head('/api/board-sources/webhooks/:provider/:token', { config: { public: true } }, async (_request, reply) =>
    reply.code(200).send())
  app.head('/api/board-sources/webhooks/:provider', { config: { public: true } }, async (_request, reply) =>
    reply.code(200).send())

  const handle = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = request.params as { provider: string; token?: string }
    const parsed = BoardSourceProviderSchema.safeParse(params.provider)
    if (!parsed.success) return reply.code(202).send()
    let adapter
    try { adapter = resolveBoardSourceAdapter(parsed.data) } catch (cause) {
      if (cause instanceof AdapterNotRegisteredError) return reply.code(202).send()
      throw cause
    }
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers[name.toLowerCase()] = value
    }
    const bytes = (request as RequestWithRawBody).rawBody
    if (!bytes) throw new Error('Board webhook requires the raw-body JSON parser')
    let rawBody: string
    let delivery
    try {
      // Preserve even a UTF-8 BOM: a signature covers every original byte.
      rawBody = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      delivery = adapter.parseWebhook({ provider: parsed.data, headers, rawBody,
        ...(params.token ? { token: params.token } : {}) })
    } catch { return reply.code(202).send() }
    const webhook = { provider: parsed.data, headers, rawBody, ...(params.token ? { token: params.token } : {}) }
    // Shared callbacks use the deployment secret. Source registrations use an
    // indexed, unguessable callback token. Never scan provider inventory to
    // discover a signing secret for an unauthenticated tokenless request.
    if (!params.token && !adapter.verifyWebhook(webhook, {})) return reply.code(202).send()
    const hash = (value: string) => createHash('sha256').update(value).digest('hex')
    const identity = delivery.deliveryId ?? `body:${hash(rawBody)}`
    const legacyKey = `board-source-webhook:${parsed.data}:${params.token ?? '-'}:${identity}`
    // Old unauthenticated receipts cannot poison the authenticated namespace.
    const key = `board-source-webhook:verified:${hash(JSON.stringify([parsed.data, params.token ?? null, identity]))}`
    const secretsDeps = { encryptionSecret: deps.encryptionKeyRing, publicApiUrl: deps.config.api.publicUrl ?? null }
    await prisma.$transaction(async tx => {
      if (await tx.queueJob.findUnique({ where: { idempotencyKey: key }, select: { id: true } })) return
      let after: string | undefined
      let queued = false
      let originalEpochs: Record<string, string> | null | undefined
      for (;;) {
        const sources = await tx.boardSource.findMany({ where: { provider: parsed.data,
          healthState: { not: 'paused' }, ...(delivery.containerKey ? { containerKey: delivery.containerKey } : {}),
          ...(params.token ? { webhookTokenHash: hash(params.token) } : {}),
          ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: 100,
          select: { id: true, webhookTokenHash: true, webhookSecretCiphertext: true,
            connection: { select: { currentAuthorityEpochId: true } } } })
        const verified = sources.filter(source => adapter.verifyWebhook(webhook,
          boardSourceWebhookSecrets(secretsDeps, source, webhook)))
        if (verified.length > 0) {
          // Identical legacy bytes retain original epochs, including absent captures.
          if (originalEpochs === undefined) originalEpochs = await legacyWebhookEpochs(tx, legacyKey, webhook)
          const sourceEpochs = Object.fromEntries(verified.flatMap(source => {
            const epoch = originalEpochs === null
              ? source.connection.currentAuthorityEpochId : originalEpochs?.[source.id]
            return epoch ? [[source.id, epoch]] : []
          }))
          if (Object.keys(sourceEpochs).length > 0) {
            const enqueued = await enqueueQueueJob(tx, {
              idempotencyKey: queued ? `${key}:after:${after}` : key,
              payload: { ...webhook, sourceEpochs }, topic: BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC,
            })
            if (!enqueued) {
              if (queued) throw new Error('Board webhook page receipt conflict; retry the complete delivery')
              return
            }
            queued = true
          }
        }
        if (sources.length < 100) break
        after = sources.at(-1)!.id
      }
    }, { isolationLevel: 'RepeatableRead', timeout: 30_000 })
    return reply.code(202).send()
  }
  app.post('/api/board-sources/webhooks/:provider/:token', { config: { public: true } }, handle)
  app.post('/api/board-sources/webhooks/:provider', { config: { public: true } }, handle)
}
