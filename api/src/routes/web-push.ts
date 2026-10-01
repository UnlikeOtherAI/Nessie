import type { FastifyInstance } from 'fastify'
import {
  WebPushConfigResponseSchema,
  WebPushSubscribeRequestSchema,
  WebPushSubscriptionRecordSchema,
  WebPushUnsubscribeRequestSchema,
} from '@nessie/schemas'
import { assertSafeUrl, UrlSafetyError } from '@nessie/runtime'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { enrollBrowserPushEndpoint, retireBrowserPushEndpoint } from '../services/push-endpoint-lifecycle.js'
import type { RouteDeps } from './types.js'

// User-Agent strings can be arbitrarily long; clamp to a sane DB-friendly size
// so a hostile client can't bloat the row.
const MAX_USER_AGENT_LENGTH = 512

/**
 * Web Push subscription endpoints.
 *
 * Browsers register a Push API subscription so the push pipeline can deliver
 * notifications via VAPID. A row is a tenant/user enrollment of the browser's
 * PushSubscription: a caller only ever registers/removes their own enrollment
 * in their current tenant.
 * Web push is "enabled" iff the VAPID public/private keys and subject are all
 * configured (`config.webPush`).
 */
export const registerWebPushRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { config, prisma, requireActorContext } = deps

  // GET /api/push/web/config — advertise whether web push is enabled and the
  // VAPID public key browsers need to subscribe. Requires auth.
  app.get('/api/push/web/config', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const registrations = await prisma.webPushSubscription.findMany({
      where: { organizationId, userId },
      select: { endpoint: true },
    })
    const { publicKey, privateKey, subject } = config.webPush
    const enabled = Boolean(publicKey && privateKey && subject)

    return createApiResponse(
      WebPushConfigResponseSchema.parse({
        enabled,
        publicKey: publicKey ?? null,
        registeredEndpoints: registrations.map((registration) => registration.endpoint),
      }),
    )
  })

  // POST /api/push/web/subscribe — register or refresh a browser push
  // subscription. Upsert by (organizationId, userId, endpoint) so re-subscribing
  // is idempotent and only ever touches the caller's own current-tenant row.
  app.post('/api/push/web/subscribe', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(WebPushSubscribeRequestSchema, request.body, reply)
    if (!body) {
      return reply
    }

    // SSRF guard: the endpoint becomes an outbound POST target in the worker, so
    // reject private/internal hosts (and non-http(s) schemes) up front. The
    // schema already requires https; this resolves DNS and blocks internal IPs.
    try {
      await assertSafeUrl(body.endpoint)
    } catch (error) {
      if (error instanceof UrlSafetyError) {
        sendApiError(reply, 400, 'UNSAFE_ENDPOINT', 'Push endpoint is not allowed')
        return reply
      }
      throw error
    }

    const userAgent = request.headers['user-agent']?.slice(0, MAX_USER_AGENT_LENGTH) ?? null
    const { subscription, binding } = await enrollBrowserPushEndpoint(prisma, actorContext, body, userAgent)

    return reply.code(201).send(
      createApiResponse(
        WebPushSubscriptionRecordSchema.parse({
          id: subscription.id,
          endpoint: subscription.endpoint,
          selectionGeneration: binding.selectionGeneration,
          handoffGeneration: binding.handoffGeneration,
          lastSeenAt: subscription.lastSeenAt.toISOString(),
          createdAt: subscription.createdAt.toISOString(),
        }),
      ),
    )
  })

  // POST /api/push/web/unsubscribe — remove the caller's own subscription.
  // Idempotent: a missing row is not an error. It removes the server enrollment
  // only: the browser's shared PushSubscription remains available to another
  // explicitly enrolled tenant.
  app.post('/api/push/web/unsubscribe', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(WebPushUnsubscribeRequestSchema, request.body, reply)
    if (!body) {
      return reply
    }

    await retireBrowserPushEndpoint(prisma, actorContext, body.endpoint)

    return reply.code(204).send()
  })

  // POST /api/push/web/logout — retire this original selected enrollment.
  // The browser owns the PushSubscription; other account enrollments require
  // their own independently admitted retirement and are never borrowed here.
  app.post('/api/push/web/logout', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(WebPushUnsubscribeRequestSchema, request.body, reply)
    if (!body) return reply

    await retireBrowserPushEndpoint(prisma, actorContext, body.endpoint)
    return reply.code(204).send()
  })
}
