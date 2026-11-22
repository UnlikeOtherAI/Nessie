import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  CommsCapabilitiesPatchRequestSchema,
  CommsConnectionDetailSchema,
  CommsConnectionListResponseSchema,
  CommsResourcesPatchRequestSchema,
} from '@nessie/schemas'
import {
  CommsConnectionManagementError,
  disconnectOwnedCommsConnection,
  listOwnedCommsConnections,
  loadOwnedCommsConnection,
  queueOwnedCommsConnectionSync,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'
import { registerCommsOAuthRoutes } from './comms/oauth-routes.js'
import { registerGmailTransferRoutes } from './comms/gmail-transfer-routes.js'
import {
  isProviderCapability,
  serializeConnectionDetail,
  serializeConnectionSummary,
} from './comms/serialize.js'

export const registerCommsConnectionRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, encryptionKeyRing } = deps

  // The OAuth start/callback pair lives in its own module: it is the only part
  // of this surface that is public, state-token authenticated, and provider
  // protocol shaped.
  registerCommsOAuthRoutes(app, deps)
  registerGmailTransferRoutes(app, deps)

  const loadOwnedConnection = async (
    tenant: { organizationId: string; teamId?: string | null | undefined },
    userId: string,
    connectionId: string,
  ) => {
    try {
      return await loadOwnedCommsConnection(prisma, {
        connectionId,
        organizationId: tenant.organizationId,
        teamId: selectedTeamIdOf(tenant),
        userId,
      })
    } catch (error) {
      if (
        error instanceof CommsConnectionManagementError
        && error.code === 'CONNECTION_NOT_FOUND'
      ) return null
      throw error
    }
  }

  const loadDetail = async (connectionId: string) => {
    const [row, resources, syncJobs] = await Promise.all([
      prisma.commsConnection.findUniqueOrThrow({ where: { id: connectionId } }),
      prisma.commsResource.findMany({
        where: { connectionId },
        orderBy: [{ resourceType: 'asc' }, { name: 'asc' }],
      }),
      prisma.commsSyncJob.findMany({
        where: { connectionId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ])
    return serializeConnectionDetail(row, resources, syncJobs)
  }

  // ── GET /api/comms/connections ────────────────────────────────────────────
  app.get('/api/comms/connections', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const rows = await listOwnedCommsConnections(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })

    return createApiResponse(
      CommsConnectionListResponseSchema.parse({
        connections: rows.map((row) =>
          serializeConnectionSummary(row.connection, {
            total: row.resourceCount,
            synced: row.syncedResourceCount,
          }),
        ),
      }),
    )
  })

  // ── GET /api/comms/connections/:id ────────────────────────────────────────
  app.get('/api/comms/connections/:id', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = request.params as { id: string }
    const connection = await loadOwnedConnection(
      actorContext.tenant,
      actorContext.actor.actorId,
      id,
    )
    if (!connection) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Connection not found')
      return reply
    }
    return createApiResponse(
      CommsConnectionDetailSchema.parse(await loadDetail(connection.id)),
    )
  })

  // ── PATCH /api/comms/connections/:id/capabilities ─────────────────────────
  // Switch capabilities off locally. This is NOT a revocation at Google —
  // /revoke kills an entire grant, so there is no way to hand one scope back —
  // which is why the enforcement lives at the credential chokepoint and the UI
  // says "blocked locally" rather than "revoked".
  app.patch('/api/comms/connections/:id/capabilities', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { id } = request.params as { id: string }
    const connection = await loadOwnedConnection(
      actorContext.tenant,
      actorContext.actor.actorId,
      id,
    )
    if (!connection) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Connection not found')
      return reply
    }
    if (connection.provider !== 'google' && connection.provider !== 'microsoft') {
      sendApiError(
        reply,
        400,
        'VALIDATION_ERROR',
        `${connection.provider} has no capability catalog`,
      )
      return reply
    }

    const body = parseInput(
      CommsCapabilitiesPatchRequestSchema,
      request.body,
      reply,
    )
    if (!body) return reply
    // A block is meaningful only in the connection's own provider catalog.
    if (body.disabledCapabilities.some((id) => !isProviderCapability(connection.provider, id))) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', `Unknown ${connection.provider} capability`)
      return reply
    }

    const disabledCapabilities = [...new Set(body.disabledCapabilities)]
    await prisma.commsConnection.update({
      where: { id: connection.id },
      data: { disabledCapabilities, authorizationRevision: { increment: 1 } },
    })
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'comms.connection.capabilities_changed',
      resourceType: 'comms_connection',
      resourceId: connection.id,
      outcome: 'success',
      metadata: { disabledCapabilities },
    })
    return createApiResponse(
      CommsConnectionDetailSchema.parse(await loadDetail(connection.id)),
    )
  })

  // ── PATCH /api/comms/connections/:id/resources ────────────────────────────
  app.patch('/api/comms/connections/:id/resources', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = request.params as { id: string }
    const connection = await loadOwnedConnection(
      actorContext.tenant,
      actorContext.actor.actorId,
      id,
    )
    if (!connection) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Connection not found')
      return reply
    }
    const body = parseInput(CommsResourcesPatchRequestSchema, request.body, reply)
    if (!body) return reply

    const resourceIds = body.resources.map((entry) => entry.resourceId)
    const owned = await prisma.commsResource.findMany({
      where: { id: { in: resourceIds }, connectionId: connection.id },
      select: { id: true },
    })
    if (owned.length !== new Set(resourceIds).size) {
      sendApiError(
        reply,
        400,
        'VALIDATION_ERROR',
        'One or more resources do not belong to this connection',
      )
      return reply
    }

    await prisma.$transaction(
      body.resources.map((entry) =>
        prisma.commsResource.updateMany({
          where: { id: entry.resourceId, connectionId: connection.id },
          data: { syncEnabled: entry.syncEnabled },
        }),
      ),
    )
    return createApiResponse(
      CommsConnectionDetailSchema.parse(await loadDetail(connection.id)),
    )
  })

  // ── POST /api/comms/connections/:id/resync ────────────────────────────────
  app.post('/api/comms/connections/:id/resync', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = request.params as { id: string }
    try {
      await queueOwnedCommsConnectionSync(prisma, {
        connectionId: id,
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      })
      return reply.code(202).send(createApiResponse({ queued: true }))
    } catch (error) {
      if (error instanceof CommsConnectionManagementError) {
        const status = error.code === 'CONNECTION_NOT_FOUND' ? 404 : 409
        const code = error.code === 'CONNECTION_NOT_FOUND'
          ? 'NOT_FOUND'
          : error.code
        sendApiError(reply, status, code, error.message)
        return reply
      }
      throw error
    }
  })

  // ── DELETE /api/comms/connections/:id (disconnect) ────────────────────────
  app.delete('/api/comms/connections/:id', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = request.params as { id: string }
    let disconnected: { connectionId: string; provider: string }
    try {
      disconnected = await disconnectOwnedCommsConnection(prisma, {
        connectionId: id,
        encryptionSecret: encryptionKeyRing,
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      }, {
        onProviderRevokeError: (error) => {
          request.log.warn({ err: error }, 'comms provider revoke failed')
        },
      })
    } catch (error) {
      if (
        error instanceof CommsConnectionManagementError
        && error.code === 'CONNECTION_NOT_FOUND'
      ) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Connection not found')
        return reply
      }
      throw error
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'comms.connection.disconnected',
      resourceType: 'comms_connection',
      resourceId: disconnected.connectionId,
      outcome: 'success',
      metadata: { provider: disconnected.provider },
    })
    return reply.code(204).send()
  })

  // ── DELETE /api/comms/connections/:id/data ────────────────────────────────
  app.delete('/api/comms/connections/:id/data', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = request.params as { id: string }
    const connection = await loadOwnedConnection(
      actorContext.tenant,
      actorContext.actor.actorId,
      id,
    )
    if (!connection) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Connection not found')
      return reply
    }

    await prisma.$transaction([
      prisma.commsEvent.deleteMany({ where: { connectionId: connection.id } }),
      prisma.commsSubscription.deleteMany({ where: { connectionId: connection.id } }),
      prisma.commsSyncJob.deleteMany({ where: { connectionId: connection.id } }),
      prisma.commsResource.deleteMany({ where: { connectionId: connection.id } }),
      prisma.commsConnection.update({
        where: { id: connection.id },
        data: { initialSyncCompletedAt: null, lastSuccessfulSyncAt: null },
      }),
    ])
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'comms.connection.data_deleted',
      resourceType: 'comms_connection',
      resourceId: connection.id,
      outcome: 'success',
      metadata: { provider: connection.provider },
    })
    return reply.code(204).send()
  })
}
