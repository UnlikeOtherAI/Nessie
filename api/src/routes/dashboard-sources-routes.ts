/**
 * Dashboard HTTP surface.
 *
 * Every handler resolves the acting member from current canonical authority
 * and then calls the same service function the agent tools call. Nothing here
 * makes an authorization decision of its own — that lives in
 * `resolveDashboardAccess` inside the services, so the HTTP and tool paths
 * cannot drift apart.
 */
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import {
  importStaticDashboardSource,
  createDashboardSource,
  listDashboardSources,
  probeSource,
  setSourceCredential,
  setDashboardSourceGrant,
} from '@nessie/dashboard'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { DashboardRouteDeps, DashboardRouteContext } from './dashboard-route-context.js'
import {
  CreateSourceBodySchema,
  ImportStaticSourceBodySchema,
  ProbeBodySchema,
  CredentialBodySchema,
  IdParamsSchema,
} from '../contracts/dashboards.js'

export const registerDashboardSourcesRoutes = (
  app: FastifyInstance, deps: DashboardRouteDeps, context: DashboardRouteContext,
): void => {
  const { contextFor, sendDashboardError } = context
  const { egressPolicy, credentials } = deps

  // Source-data access is explicit and independent from sharing rendered dashboards.
  app.put('/api/dashboard-sources/:id/grants', async (request, reply) => {
    const scoped = await contextFor(request, reply)
    if (!scoped) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = parseInput(z.object({ userId: z.string().uuid(), level: z.enum(['view', 'edit']).nullable() }).strict(),
      request.body, reply, 'body')
    if (!params || !body) return reply
    try { return createApiResponse(await setDashboardSourceGrant(scoped, { sourceId: params.id, ...body })) }
    catch (error) { if (sendDashboardError(reply, error)) return reply; throw error }
  })

  app.get('/api/dashboard-sources', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    return createApiResponse(await listDashboardSources(context))
  })

  app.post('/api/dashboard-sources', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const body = parseInput(CreateSourceBodySchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      return createApiResponse(await createDashboardSource(context, body, egressPolicy))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/dashboard-sources/import', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const body = parseInput(ImportStaticSourceBodySchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      // Uploading a file into a project is the sharing decision, exactly as
      // it is for a document in a project's space — so the basis is that
      // project, checked against the actor's own membership rather than
      // trusted from the body. It used to be the submitting user alone, which
      // only ever fed a personal dashboard; there is no such thing now, so
      // that basis would make every upload uncharteable.
      if (!(await context.membership.isProjectInSelectedTeam(body.projectId))
        || !(await context.membership.isProjectMember(context.actor.userId, body.projectId))) {
        sendApiError(reply, 403, 'DASHBOARD_SCOPE_FORBIDDEN', 'not a member of that project')
        return reply
      }
      const { projectId, ...source } = body
      return createApiResponse(await importStaticDashboardSource(context, {
        ...source,
        accessBasis: [{ scopeId: projectId, scopeType: 'project' }],
      }, deps.fileService))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/dashboard-sources/probe', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const body = parseInput(ProbeBodySchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      return createApiResponse(await probeSource(context, body, egressPolicy, credentials))
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/dashboard-sources/:id/credential', async (request, reply) => {
    const context = await contextFor(request, reply)
    if (!context) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(CredentialBodySchema, request.body, reply, 'body')
    if (!body) return reply
    try {
      const result = await setSourceCredential(
        context,
        { sourceId: params.id, ...body },
        credentials,
      )
      // The response carries no part of the value, no ref, and no length.
      return createApiResponse(result)
    } catch (error) {
      if (sendDashboardError(reply, error)) return reply
      throw error
    }
  })
}
