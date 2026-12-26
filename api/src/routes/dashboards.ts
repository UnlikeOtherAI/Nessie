import { scalarQuery } from '../lib/request-input.js'
import { PaginationParamsSchema } from '@nessie/schemas'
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
import { z } from 'zod'
import {
  DASHBOARD_REFRESH_TOPIC,
  listDashboardSourceNotes,
  DashboardServiceError,
  createDashboard,
  ensureDashboardConversation,
  deleteDashboard,
  listDashboardTriggers,
  getDashboardWithWidgets,
  listDashboardVersions,
  listDashboardsForActor,
  loadWidgetProjection,
  resolveDashboardAccess,
  sealDashboardLayoutVersion,
} from '@nessie/dashboard'
import { createApiResponse, parseInput } from '../lib/api.js'
import { readIfMatchRevision, sendMalformedIfMatch } from '../lib/if-match.js'
import { createDashboardDatasetLoader } from '../services/dashboard-runtime.js'
import { DashboardDeltaSchema, DashboardLayoutSchema } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import { enqueueQueueJob } from '@nessie/db'
import { publishDirectoryChange } from '../realtime/publish-invalidation.js'
import { createDashboardRouteContext, type DashboardRouteDeps } from './dashboard-route-context.js'
import { CreateDashboardBodySchema, IdParamsSchema } from '../contracts/dashboards.js'
import { registerDashboardSourcesRoutes } from './dashboard-sources-routes.js'
import { registerDashboardSharingRoutes } from './dashboard-sharing-routes.js'

export const registerDashboardRoutes = (app: FastifyInstance, deps: DashboardRouteDeps): void => {
  const context = createDashboardRouteContext(deps)
  const { contextFor, dashboardForWidget, applyAndPublish, sendDashboardError } = context
  const { prisma } = deps

  app.get('/api/v1/integrations/dashboards', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const query = scalarQuery.parse(request.query)
    const dashboards = await listDashboardsForActor(context, {
      ...(query.projectId ? { projectId: query.projectId } : {}),
    })
    return createApiResponse(dashboards)
  })

  app.post('/api/v1/integrations/dashboards', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const body = parseInput(CreateDashboardBodySchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      const created = await createDashboard(context, body)
      publishDirectoryChange(deps.realtimeHub, context.actorContext, { kind: 'dashboard', id: created.id })
      return createApiResponse(created)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/integrations/dashboards/:id', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const resource = { type: 'dashboard' as const, id: params.id }
      const [dashboard, deletion, editing] = await Promise.all([
        getDashboardWithWidgets(context, params.id),
        resolveDashboardAccess({ ...context, resource, capability: 'archive' }),
        resolveDashboardAccess({ ...context, resource, capability: 'edit' }),
      ])
      return createApiResponse({ ...dashboard,
        viewerCanDelete: deletion.allowed, viewerCanEdit: editing.allowed })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/integrations/dashboards/:id/conversation', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await ensureDashboardConversation(context, params.id))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/v1/integrations/dashboards/:id', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      await deleteDashboard(context, params.id)
      publishDirectoryChange(deps.realtimeHub, context.actorContext, { kind: 'dashboard', id: params.id })
      return createApiResponse({ deleted: true })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/integrations/dashboards/:id/triggers', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await listDashboardTriggers(context, params.id))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/v1/integrations/dashboards/:id/layout', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const layout = parseInput(DashboardLayoutSchema, request.body, reply, 'body')
    if (!layout) return reply
    // The admin's edit mode auto-saves at the end of each drag or resize, so it
    // states the revision it edited. A stale editor is refused rather than
    // silently overwriting a widget an agent moved a second ago; the client
    // reloads and says so. Its saves collapse into one version per sitting
    // (`dashboard-layout-versions.ts`).
    const ifMatch = readIfMatchRevision(request)
    if (ifMatch.kind === 'malformed') return sendMalformedIfMatch(reply)

    try {
      const dashboard = await getDashboardWithWidgets(context, params.id)
      const baseRevision = ifMatch.kind === 'revision' ? ifMatch.revision : dashboard.revision
      const result = await applyAndPublish(context, {
        dashboardId: params.id,
        schemaVersion: 1,
        mutationId: randomUUID(),
        baseRevision,
        operations: [{ type: 'set_layout', layout }],
      }, { authorType: 'user', versionIntent: 'autosave' })
      return createApiResponse(result.dashboard)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  // Leaving edit mode: the arrangement its autosaves wrote becomes a sealed
  // version, and the next drag starts another.
  app.post('/api/v1/integrations/dashboards/:id/versions', async (request, reply) => {
    const context = await contextFor(request, reply as never)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await sealDashboardLayoutVersion(context, params.id))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/integrations/dashboards/:id/source-notes', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await listDashboardSourceNotes(context, params.id))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  // The canonical mutation contract. Clients retry the same mutation id after
  // reconnect; stale or out-of-order revisions receive a visible 409 and make
  // no partial change. Legacy UI routes below are thin adapters onto this path.
  app.post('/api/v1/integrations/dashboards/:id/deltas', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(DashboardDeltaSchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      return createApiResponse(await applyAndPublish(context, {
        dashboardId: params.id,
        ...body,
      }))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/integrations/dashboards/:id/widgets', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const dashboard = await getDashboardWithWidgets(context, params.id)
      const widgetId = randomUUID()
      await applyAndPublish(context, {
        dashboardId: params.id,
        schemaVersion: 1,
        mutationId: randomUUID(),
        baseRevision: dashboard.revision,
        operations: [{ type: 'add_widget', widgetId, definition: request.body }],
      })
      const widget = await prisma.dashboardWidget.findUniqueOrThrow({ where: { id: widgetId } })
      return createApiResponse(widget)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/v1/integrations/dashboard-widgets/:id', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const dashboard = await dashboardForWidget(context, params.id)
      await applyAndPublish(context, {
        dashboardId: dashboard.id,
        schemaVersion: 1,
        mutationId: randomUUID(),
        baseRevision: dashboard.revision,
        operations: [{ type: 'update_widget', widgetId: params.id, definition: request.body }],
      })
      return createApiResponse(await prisma.dashboardWidget.findUniqueOrThrow({ where: { id: params.id } }))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/v1/integrations/dashboard-widgets/:id', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const dashboard = await dashboardForWidget(context, params.id)
      await applyAndPublish(context, {
        dashboardId: dashboard.id,
        schemaVersion: 1,
        mutationId: randomUUID(),
        baseRevision: dashboard.revision,
        operations: [{ type: 'remove_widget', widgetId: params.id }],
      })
      return createApiResponse({ removed: true })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/v1/integrations/dashboard-widgets/:id/lock', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(z.object({ locked: z.boolean() }).strict(), request.body, reply, 'body')
    if (!body) return reply
    try {
      const dashboard = await dashboardForWidget(context, params.id)
      const result = await applyAndPublish(context, {
        dashboardId: dashboard.id,
        schemaVersion: 1,
        mutationId: randomUUID(),
        baseRevision: dashboard.revision,
        operations: [{ type: 'set_widget_lock', widgetId: params.id, locked: body.locked }],
      })
      return createApiResponse(result.dashboard)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/integrations/dashboard-widgets/:id/data', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const query = scalarQuery.parse(request.query)
    try {
      const projection = await loadWidgetProjection(
        context,
        {
          widgetId: params.id,
          loadDataset: createDashboardDatasetLoader(
            deps.fileService,
            context.actor.organizationId,
          ),
        },
        { compact: query.compact === 'true' },
      )
      return createApiResponse(projection)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/integrations/dashboard-widgets/:id/refresh', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const widget = await prisma.dashboardWidget.findFirst({
        where: { id: params.id, organizationId: context.actor.organizationId },
        select: {
          id: true,
          dashboard: { select: { project: { select: { archivedAt: true } } } },
          source: {
            select: {
              archivedAt: true,
              id: true,
              kind: true,
              teamId: true,
            },
          },
        },
      })
      if (!widget) {
        throw new DashboardServiceError(404, 'DASHBOARD_WIDGET_NOT_FOUND', 'widget not found')
      }
      await dashboardForWidget(context, params.id)
      if (widget.dashboard.project.archivedAt) {
        throw new DashboardServiceError(409, 'PROJECT_ARCHIVED', 'This project is archived and read-only.')
      }
      if (widget.source.archivedAt || widget.source.teamId !== context.membership.selectedTeamId) {
        throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
      }
      if (widget.source.kind !== 'http') {
        return createApiResponse({ enqueued: false, reason: 'static_source' })
      }
      const enqueued = await enqueueQueueJob(prisma, {
        payload: { sourceId: widget.source.id },
        topic: DASHBOARD_REFRESH_TOPIC,
      })
      return createApiResponse({ enqueued })
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  registerDashboardSourcesRoutes(app, deps, context)
  registerDashboardSharingRoutes(app, deps, context)

  app.get('/api/v1/integrations/dashboards/:id/versions', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const query = parseInput(PaginationParamsSchema, request.query, reply, 'query')
      if (!query) return reply
      const page = await listDashboardVersions(context, params.id, query)
      return createApiResponse(page.data, page.meta)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })
}
