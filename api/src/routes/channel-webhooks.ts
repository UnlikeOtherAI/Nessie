import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  ChannelWebhookRecordSchema,
  ChannelWebhookWithUrlSchema,
  CreateChannelWebhookBodySchema,
  UpdateChannelWebhookBodySchema,
  type AuthorizedActionContext,
  type ChannelWebhookRecord,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { emitAuditEvent } from '../services/audit.js'
import type { ChannelWebhookBody } from '../services/channel-webhook-payload.js'
import { findChannelWebhookByToken, postChannelWebhookMessage } from '../services/channel-webhook-intake.js'
import {
  CHANNEL_WEBHOOK_PATH,
  channelWebhookUrl,
  createChannelWebhook,
  deleteChannelWebhook,
  listChannelWebhooks,
  renameChannelWebhook,
  replaceChannelWebhookUrl,
  type ChannelWebhookRefusal,
} from '../services/channel-webhooks.js'
import { rateLimitFor } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

/**
 * Incoming channel webhooks (docs/standards/channel-webhooks.md): managing
 * them from a channel's Details, and the public URL other tools post to.
 */

/** A request body up to this size; an alert longer than a message is cut anyway. */
const INTAKE_BODY_BYTES = 64 * 1024

/** `nwh_` and 32 random bytes in base64url. Anything else is refused unread. */
const TOKEN_SHAPE = /^nwh_[A-Za-z0-9_-]{43}$/

/** Headers a sender names one delivery by, so its retry posts once. */
const DELIVERY_KEY_HEADERS = ['idempotency-key', 'x-nessie-delivery-id', 'x-github-delivery']

const sendRefusal = (reply: FastifyReply, refusal: ChannelWebhookRefusal): FastifyReply => {
  switch (refusal.kind) {
    case 'channel_not_found':
      return sendApiError(reply, 403, 'CHANNEL_FORBIDDEN', 'Channel not found or insufficient permissions')
    case 'not_supported':
      return sendApiError(reply, 409, 'CHANNEL_WEBHOOKS_UNSUPPORTED', 'Only a channel can have webhooks')
    case 'posting_restricted':
      return sendApiError(reply, 403, 'CHANNEL_POST_FORBIDDEN', 'Only a channel administrator can post here')
    case 'channel_archived':
      return sendApiError(reply, 409, 'CHANNEL_ARCHIVED', 'Restore the channel before adding a webhook')
    case 'limit_reached':
      return sendApiError(reply, 409, 'CHANNEL_WEBHOOK_LIMIT', 'This channel already has the most webhooks it can')
    case 'webhook_not_found':
      return sendApiError(reply, 404, 'CHANNEL_WEBHOOK_NOT_FOUND', 'Webhook not found')
  }
}

export const registerChannelWebhookRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, readFirstHeader, requireActorContext } = deps

  const audit = (
    actorContext: AuthorizedActionContext,
    action: 'channel.webhook_created' | 'channel.webhook_renamed'
      | 'channel.webhook_url_replaced' | 'channel.webhook_deleted',
    channelId: string,
    webhookId: string,
    metadata: Record<string, unknown> = {},
  ) => emitAuditEvent(prisma, {
    actorContext,
    action,
    metadata: { channelId, ...metadata },
    outcome: 'success',
    resourceId: webhookId,
    resourceType: 'channel_webhook',
  })

  const withUrl = (request: FastifyRequest, token: string, webhook: ChannelWebhookRecord) =>
    createApiResponse(ChannelWebhookWithUrlSchema.parse({
      url: channelWebhookUrl(resolvePublicOrigin(request, deps.config), token),
      webhook,
    }))

  app.get('/api/v1/messaging/channels/:channelId/webhooks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { channelId } = routeParams(request.params, 'channelId')
    const result = await listChannelWebhooks(prisma, actorContext, channelId)
    if ('refusal' in result) return sendRefusal(reply, result.refusal)
    return createApiResponse(result.webhooks.map((webhook) => ChannelWebhookRecordSchema.parse(webhook)))
  })

  app.post('/api/v1/messaging/channels/:channelId/webhooks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { channelId } = routeParams(request.params, 'channelId')
    const body = parseInput(CreateChannelWebhookBodySchema, request.body, reply)
    if (!body) return reply
    const result = await createChannelWebhook(prisma, actorContext, { channelId, name: body.name })
    if ('refusal' in result) return sendRefusal(reply, result.refusal)
    await audit(actorContext, 'channel.webhook_created', channelId, result.webhook.id, { name: body.name })
    return reply.code(201).send(withUrl(request, result.token, result.webhook))
  })

  app.patch('/api/v1/messaging/channels/:channelId/webhooks/:webhookId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { channelId, webhookId } = routeParams(request.params, 'channelId', 'webhookId')
    const body = parseInput(UpdateChannelWebhookBodySchema, request.body, reply)
    if (!body) return reply
    const result = await renameChannelWebhook(prisma, actorContext, { channelId, name: body.name, webhookId })
    if ('refusal' in result) return sendRefusal(reply, result.refusal)
    await audit(actorContext, 'channel.webhook_renamed', channelId, webhookId, { name: body.name })
    return createApiResponse(ChannelWebhookRecordSchema.parse(result.webhook))
  })

  app.post('/api/v1/messaging/channels/:channelId/webhooks/:webhookId/new-url', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { channelId, webhookId } = routeParams(request.params, 'channelId', 'webhookId')
    const result = await replaceChannelWebhookUrl(prisma, actorContext, { channelId, webhookId })
    if ('refusal' in result) return sendRefusal(reply, result.refusal)
    await audit(actorContext, 'channel.webhook_url_replaced', channelId, webhookId)
    return withUrl(request, result.token, result.webhook)
  })

  app.delete('/api/v1/messaging/channels/:channelId/webhooks/:webhookId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { channelId, webhookId } = routeParams(request.params, 'channelId', 'webhookId')
    const result = await deleteChannelWebhook(prisma, actorContext, { channelId, webhookId })
    if ('refusal' in result) return sendRefusal(reply, result.refusal)
    await audit(actorContext, 'channel.webhook_deleted', channelId, webhookId)
    return reply.code(204).send()
  })

  // The public intake. JSON (the raw-body parser) or plain text (Fastify's own
  // parser); any other type is refused with 415 before this runs. The global
  // hook counts the sending address (`channelWebhookIp`); the handler counts
  // the webhook, once it is known to be one.
  app.post(`${CHANNEL_WEBHOOK_PATH}/:token`, {
    bodyLimit: INTAKE_BODY_BYTES,
    config: { public: true },
  }, async (request, reply) => {
    const { token } = routeParams(request.params, 'token')
    const webhook = TOKEN_SHAPE.test(token) ? await findChannelWebhookByToken(prisma, token) : null
    if (!webhook) return sendApiError(reply, 404, 'CHANNEL_WEBHOOK_NOT_FOUND', 'Webhook not found')
    if (webhook.channel.archivedAt || webhook.channel.deletedAt) {
      return sendApiError(reply, 410, 'CHANNEL_UNAVAILABLE', 'The channel this webhook posts to is archived')
    }
    if (!await guardAuthRequest(deps.rateLimiter, rateLimitFor(deps.config, 'channelWebhookHook'), request, reply, {
      accountOnly: true,
      accountIdentity: webhook.id,
    })) return reply

    const body: ChannelWebhookBody = typeof request.body === 'string'
      ? { kind: 'text', value: request.body }
      : { kind: 'json', value: request.body }
    const posted = await postChannelWebhookMessage(deps, {
      body,
      deliveryKey: readFirstHeader(request, DELIVERY_KEY_HEADERS)?.slice(0, 200) ?? null,
      webhook,
    })
    if (posted.kind === 'empty') {
      return sendApiError(reply, 400, 'CHANNEL_WEBHOOK_EMPTY', 'Send a message: text, or JSON with a "text" field')
    }
    return createApiResponse({ duplicate: posted.duplicate, messageId: posted.messageId, ok: true })
  })
}
