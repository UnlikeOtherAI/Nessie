import { routeParams } from '../lib/request-input.js'
import { readUoaCloudBrowserTariff, uoaBillingAdministrationUrl } from '@nessie/team-admin/uoa-billing'
import { createUoaAssuranceResolver } from '@nessie/runtime'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { connectCloudBrowser, disconnectCloudBrowser, isCloudBrowserError, listCloudBrowserConnections, listCloudBrowserConnectionMetadata } from '@nessie/browser-cloud'
import { createPgSecretStore } from '@nessie/mcp-manage'

import { CloudBrowserAvailabilitySchema, CloudBrowserConnectionListSchema,
  ConnectCloudBrowserBodySchema } from '../contracts/browser-cloud.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const sendConnectionError = (reply: FastifyReply, error: unknown): boolean => {
  if (!isCloudBrowserError(error)) return false
  const status = error.code === 'CLOUD_BROWSER_FORBIDDEN' ? 403 : error.code === 'CLOUD_BROWSER_NO_CONNECTION' ? 404
    : error.code === 'CLOUD_BROWSER_AUTH_FAILED' ? 400
    : error.code === 'CLOUD_BROWSER_CAPACITY' ? 409
    : error.code === 'CLOUD_BROWSER_UNTRUSTED_ENDPOINT' || error.code === 'CLOUD_BROWSER_UNREACHABLE' ? 502 : 400
  sendApiError(reply, status, error.code, error.message)
  return true
}

export const registerBrowserCloudConnectionRoutes = (app: FastifyInstance, deps: RouteDeps,
  readTariff = readUoaCloudBrowserTariff): void => {
  const { encryptionKeyRing, prisma, requireActorContext, requireSuperAdmin, requireUserActor } = deps
  const connectionDeps = {
    prisma,
    storeSecret: (tx: PrismaClient | Prisma.TransactionClient, apiKey: string) => createPgSecretStore(
      tx,
      encryptionKeyRing,
      {
        purpose: 'browser.connection',
        refPrefix: 'secret_browserbase_',
      },
    ).put({ accessToken: apiKey }),
  }
  app.get('/api/v1/executors/browser-cloud/availability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const connections = await listCloudBrowserConnectionMetadata(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      sourceActor: actorContext,
    })
    const connection = connections.find((row) => row.status === 'active')
    const unavailable = (reason: 'provider_setup_required' | 'provider_attention' | 'billing_setup_required'
      | 'billing_access_required' | 'billing_unavailable') =>
      createApiResponse(CloudBrowserAvailabilitySchema.parse({ available: false, reason, tariff: null }))
    const identity = actorContext.actionContext.uoaIdentity
    const teamId = selectedTeamIdOf(actorContext.tenant)
    if (!connection?.projectId) return unavailable(connections.some((row) => row.status === 'needs_attention')
      ? 'provider_attention' : 'provider_setup_required')
    if (!identity || !teamId) return unavailable('billing_access_required')
    try {
      const tariff = await readTariff(prisma, { organizationId: actorContext.tenant.organizationId,
        teamId, projectId: connection.projectId, payer: { userId: actorContext.actor.actorId, uoaIdentity: identity } },
      { assuranceResolver: createUoaAssuranceResolver(prisma, encryptionKeyRing) })
      return createApiResponse(CloudBrowserAvailabilitySchema.parse({ available: true, reason: 'ready',
        tariff: { pricePerMinute: tariff.customer_price_per_minute,
          roundingSeconds: tariff.rounding_seconds, minimumSeconds: tariff.minimum_seconds } }))
    } catch (error) {
      if (isCloudBrowserError(error) && error.code === 'CLOUD_BROWSER_BILLING_SETUP_REQUIRED')
        return unavailable('billing_setup_required')
      if (isCloudBrowserError(error) && error.code === 'CLOUD_BROWSER_BILLING_ACCESS_REQUIRED')
        return unavailable('billing_access_required')
      return unavailable('billing_unavailable')
    }
  })

  app.get('/api/v1/executors/browser-cloud/connections', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    if (!(await requireSuperAdmin(actorContext, reply))) return reply
    const connections = await listCloudBrowserConnections(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      sourceActor: actorContext,
    })
    return createApiResponse(
      CloudBrowserConnectionListSchema.parse({
        billingAdministrationUrl: uoaBillingAdministrationUrl(),
        connections: connections.map((row) => ({
          id: row.id,
          scope: row.scope,
          teamId: row.teamId,
          projectId: row.projectId,
          status: row.status,
          healthReason: row.healthReason,
          healthDetail: row.healthDetail,
          createdAt: row.createdAt.toISOString(),
          liveSessions: row.liveSessions,
          pendingBillingSessions: row.pendingBillingSessions,
          reconciliationSessions: row.reconciliationSessions,
          isMine: row.scope === 'user' && row.userId === actorContext.actor.actorId,
        })),
      }),
    )
  })

  app.post('/api/v1/executors/browser-cloud/connections', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    if (!(await requireSuperAdmin(actorContext, reply))) return reply
    const body = parseInput(ConnectCloudBrowserBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const result = await connectCloudBrowser(connectionDeps, {
        organizationId: null,
        scope: 'platform',
        userId: null,
        actingUserId: actorContext.actor.actorId,
        apiKey: body.apiKey,
        projectId: body.projectId,
      })
      return reply.code(201).send(createApiResponse({ id: result.id }))
    } catch (error) {
      if (sendConnectionError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/v1/executors/browser-cloud/connections/:connectionId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    if (!requireUserActor(actorContext, reply)) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply
    const { connectionId } = routeParams(request.params, 'connectionId')
    const row = await prisma.cloudBrowserConnection.findFirst({
      where: { id: connectionId, scope: 'platform', organizationId: null },
      select: { id: true },
    })
    if (!row) {
      sendApiError(reply, 404, 'CLOUD_BROWSER_NO_CONNECTION', 'That browser connection does not exist.')
      return reply
    }

    try {
      await disconnectCloudBrowser(prisma, {
        organizationId: null,
        connectionId,
        actingUserId: actorContext.actor.actorId,
      })
      return reply.code(204).send()
    } catch (error) {
      if (sendConnectionError(reply, error)) return reply
      throw error
    }
  })

}
