import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  disconnectSubscription,
  linkSubscription,
  listSubscriptionAdapters,
  listUserSubscriptions,
  ModelSubscriptionError,
  requireSubscriptionAdapter,
  SUBSCRIPTION_ERROR_CODES,
  type SubscriptionCoordinatorDeps,
} from '@nessie/model-subscriptions'

import { emitAuditEvent } from '../../../platform/audit.js'
import {
  createApiResponse,
  parseRequest,
  sendApiError,
  sendNoContent,
  UuidSchema,
} from '../../../platform/http.js'
import { guardAuthRequest, rateLimitFor } from '../../../platform/rate-limit.js'
import type { InferenceSectionDeps } from '../deps.js'
import {
  cancelDeviceAuthorization,
  confirmDeviceAuthorization,
  pollDeviceAuthorization,
  startDeviceAuthorization,
} from '../services/model-subscription-device.js'

export type ModelSubscriptionRouteDeps = Pick<
  InferenceSectionDeps,
  'config' | 'prisma' | 'rateLimiter' | 'requireActorContext' | 'subscriptionSecrets'
>

const LinkSubscriptionBodySchema = z.object({
  provider: z.string().min(1),
  apiKey: z.string().min(8).max(4096),
  subscriptionId: UuidSchema.optional(),
})

const DeviceStartBodySchema = z.object({
  provider: z.string().min(1),
  subscriptionId: UuidSchema.optional(),
})

const DeviceStateBodySchema = z.object({
  stateToken: z.string().min(16).max(512),
})

const SubscriptionIdParamsSchema = z.object({
  subscriptionId: UuidSchema,
})

const HTTP_STATUS_BY_CODE: Record<string, number> = {
  [SUBSCRIPTION_ERROR_CODES.ACCOUNT_MISMATCH]: 409,
  [SUBSCRIPTION_ERROR_CODES.ADAPTER_UNKNOWN]: 400,
  [SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING]: 409,
  [SUBSCRIPTION_ERROR_CODES.NOT_ACTIVE]: 409,
  [SUBSCRIPTION_ERROR_CODES.NOT_FOUND]: 404,
  [SUBSCRIPTION_ERROR_CODES.OWNER_INACTIVE]: 403,
  [SUBSCRIPTION_ERROR_CODES.VAULT_UNAVAILABLE]: 503,
  [SUBSCRIPTION_ERROR_CODES.VERIFY_FAILED]: 400,
}

const sendSubscriptionError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof ModelSubscriptionError)) return false
  sendApiError(reply, HTTP_STATUS_BY_CODE[error.code] ?? 400, error.code, error.message)
  return true
}

const serializeSubscription = (row: {
  accountLabel: string | null
  createdAt: Date
  healthDetail: string | null
  healthReason: string
  id: string
  lastUsedAt: Date | null
  provider: string
  status: string
}) => {
  const adapter = requireSubscriptionAdapter(row.provider)
  return {
    accountLabel: row.accountLabel,
    createdAt: row.createdAt.toISOString(),
    displayName: adapter.displayName,
    healthDetail: row.healthDetail,
    healthReason: row.healthReason,
    id: row.id,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    models: adapter.models,
    provider: row.provider,
    status: row.status,
  }
}

/**
 * Personal model subscriptions — mounted under `/api/v1/inference/subscriptions`.
 */
export const registerModelSubscriptionRoutes = (
  app: FastifyInstance,
  deps: ModelSubscriptionRouteDeps,
): void => {
  const { prisma, requireActorContext } = deps

  const coordinator = (): SubscriptionCoordinatorDeps => ({
    prisma,
    secretStore: deps.subscriptionSecrets ?? null,
  })

  const guardDevice = async (
    request: FastifyRequest,
    reply: FastifyReply,
    actorId: string,
  ): Promise<boolean> =>
    guardAuthRequest(
      deps.rateLimiter,
      rateLimitFor(deps.config, 'subscriptionDeviceIp'),
      request,
      reply,
      {
        account: rateLimitFor(deps.config, 'subscriptionDeviceAccount'),
        accountIdentity: actorId,
      },
    )

  app.get('/subscriptions/providers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    return createApiResponse({
      available: deps.subscriptionSecrets != null,
      providers: listSubscriptionAdapters().map((adapter) => ({
        authStrategy: adapter.authStrategy,
        displayName: adapter.displayName,
        key: adapter.key,
        models: adapter.models,
        termsNote: adapter.termsNote,
      })),
    })
  })

  app.get('/subscriptions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const rows = await listUserSubscriptions(coordinator(), {
      activeOnly: false,
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(rows.map(serializeSubscription))
  })

  app.post('/subscriptions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ body: LinkSubscriptionBodySchema }, request, reply)
    if (!parsed) return reply

    try {
      const { created, subscription } = await linkSubscription(coordinator(), {
        bundle: { accessToken: parsed.body.apiKey },
        organizationId: actorContext.tenant.organizationId,
        providerKey: parsed.body.provider,
        ...(parsed.body.subscriptionId ? { subscriptionId: parsed.body.subscriptionId } : {}),
        userId: actorContext.actor.actorId,
      })
      await emitAuditEvent(prisma, {
        action: created ? 'model_subscription.linked' : 'model_subscription.relinked',
        actorContext,
        metadata: {
          provider: subscription.provider,
          providerAccountId: subscription.providerAccountId,
        },
        outcome: 'success',
        resourceId: subscription.id,
        resourceType: 'model_subscription',
      })
      return reply
        .code(created ? 201 : 200)
        .send(createApiResponse(serializeSubscription(subscription)))
    } catch (error) {
      if (sendSubscriptionError(reply, error)) return reply
      throw error
    }
  })

  app.post('/subscriptions/device/start', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ body: DeviceStartBodySchema }, request, reply)
    if (!parsed) return reply
    if (!(await guardDevice(request, reply, actorContext.actor.actorId))) return reply

    try {
      const started = await startDeviceAuthorization(coordinator(), {
        organizationId: actorContext.tenant.organizationId,
        providerKey: parsed.body.provider,
        ...(parsed.body.subscriptionId ? { subscriptionId: parsed.body.subscriptionId } : {}),
        userId: actorContext.actor.actorId,
      })
      return createApiResponse(started)
    } catch (error) {
      if (sendSubscriptionError(reply, error)) return reply
      throw error
    }
  })

  app.post('/subscriptions/device/poll', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ body: DeviceStateBodySchema }, request, reply)
    if (!parsed) return reply
    if (!(await guardDevice(request, reply, actorContext.actor.actorId))) return reply

    try {
      const result = await pollDeviceAuthorization(coordinator(), {
        organizationId: actorContext.tenant.organizationId,
        stateToken: parsed.body.stateToken,
        userId: actorContext.actor.actorId,
      })
      return createApiResponse(result)
    } catch (error) {
      if (sendSubscriptionError(reply, error)) return reply
      throw error
    }
  })

  app.post('/subscriptions/device/confirm', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ body: DeviceStateBodySchema }, request, reply)
    if (!parsed) return reply

    try {
      const { created, subscriptionId } = await confirmDeviceAuthorization(coordinator(), {
        organizationId: actorContext.tenant.organizationId,
        stateToken: parsed.body.stateToken,
        userId: actorContext.actor.actorId,
      })
      await emitAuditEvent(prisma, {
        action: created ? 'model_subscription.linked' : 'model_subscription.relinked',
        actorContext,
        outcome: 'success',
        resourceId: subscriptionId,
        resourceType: 'model_subscription',
      })
      return createApiResponse({ subscriptionId })
    } catch (error) {
      if (sendSubscriptionError(reply, error)) return reply
      throw error
    }
  })

  app.post('/subscriptions/device/cancel', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ body: DeviceStateBodySchema }, request, reply)
    if (!parsed) return reply
    await cancelDeviceAuthorization(coordinator(), {
      organizationId: actorContext.tenant.organizationId,
      stateToken: parsed.body.stateToken,
      userId: actorContext.actor.actorId,
    })
    return sendNoContent(reply)
  })

  app.delete('/subscriptions/:subscriptionId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ params: SubscriptionIdParamsSchema }, request, reply)
    if (!parsed) return reply

    try {
      await disconnectSubscription(coordinator(), {
        organizationId: actorContext.tenant.organizationId,
        subscriptionId: parsed.params.subscriptionId,
        userId: actorContext.actor.actorId,
      })
      await emitAuditEvent(prisma, {
        action: 'model_subscription.disconnected',
        actorContext,
        outcome: 'success',
        resourceId: parsed.params.subscriptionId,
        resourceType: 'model_subscription',
      })
      return sendNoContent(reply)
    } catch (error) {
      if (sendSubscriptionError(reply, error)) return reply
      throw error
    }
  })
}
