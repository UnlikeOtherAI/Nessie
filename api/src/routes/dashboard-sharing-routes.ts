/**
 * Dashboard HTTP surface.
 *
 * Every handler resolves the acting member from the live OrganizationMember row
 * and then calls the same service function the agent tools call. Nothing here
 * makes an authorization decision of its own — that lives in
 * `resolveDashboardAccess` inside the services, so the HTTP and tool paths
 * cannot drift apart.
 */
import type { FastifyInstance } from 'fastify'
import {
  loadSnapshotProjection,
  loadWidgetProjection,
  createEmbedPlacement,
  freezeWidgetSnapshot,
  grantDashboardAccess,
  listDashboardGrants,
  resolveEmbedForViewer,
  revokeDashboardGrant,
} from '@nessie/dashboard'
import { createApiResponse, parseInput } from '../lib/api.js'
import { createDashboardDatasetLoader } from '../services/dashboard-runtime.js'
import type { DashboardRouteDeps, DashboardRouteContext } from './dashboard-route-context.js'
import { IdParamsSchema, EmbedBodySchema, GrantBodySchema } from '../contracts/dashboards.js'

export const registerDashboardSharingRoutes = (
  app: FastifyInstance, deps: DashboardRouteDeps, context: DashboardRouteContext,
): void => {
  const { contextFor, sendDashboardError } = context

  // Freeze the current moment. A snapshot is what makes a widget quotable:
  // it pins the spec and the exact dataset so a later edit or a retention
  // sweep cannot change what somebody quoted into a conversation.
  app.post('/api/v1/integrations/dashboard-widgets/:id/freeze', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const snapshot = await freezeWidgetSnapshot(context, { widgetId: params.id })
      return createApiResponse({ snapshotId: snapshot.id, createdAt: snapshot.createdAt })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/integrations/dashboard-embeds', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const body = parseInput(EmbedBodySchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      const placement = await createEmbedPlacement(context, body)
      return createApiResponse({ embedId: placement.id })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  // The one read path all three surfaces share. Both checks run here, so a
  // copied embed id is worth nothing on its own.
  app.get('/api/v1/integrations/dashboard-embeds/:id', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const resolved = await resolveEmbedForViewer(context, { embedId: params.id })
      if (!resolved.visible) {
        return createApiResponse({ visible: false })
      }
      const widgetId = resolved.mode === 'live' ? resolved.widgetId : null
      const projection = widgetId
        ? await loadWidgetProjection(
          context,
          {
            widgetId,
            loadDataset: createDashboardDatasetLoader(
              deps.fileService,
              context.actor.organizationId,
            ),
          },
          { compact: true },
        )
        : await loadSnapshotProjection(
          context,
          resolved.widgetSnapshotId as string,
          createDashboardDatasetLoader(deps.fileService, context.actor.organizationId),
        )
      return createApiResponse({ visible: true, mode: resolved.mode, projection })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/integrations/dashboards/:id/grants', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await listDashboardGrants(context, { dashboardId: params.id }))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/integrations/dashboards/:id/grants', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(GrantBodySchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      const grant = await grantDashboardAccess(context, { dashboardId: params.id, ...body })
      return createApiResponse(grant)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/v1/integrations/dashboard-grants/:id', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      await revokeDashboardGrant(context, { grantId: params.id })
      return createApiResponse({ revoked: true })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })
}
