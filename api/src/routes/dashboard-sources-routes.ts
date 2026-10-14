import type { FastifyInstance } from 'fastify'
import {
  importStaticDashboardSource,
  listDashboardSourceNotes,
  createDashboardSource,
  listDashboardSources,
  probeSource,
  setSourceCredential,
} from '@nessie/dashboard'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { type DashboardRouteDeps } from './dashboard-route-context.js'
import type { createDashboardRouteContext } from './dashboard-route-context.js'
import {
  CreateSourceBodySchema,
  ImportStaticSourceBodySchema,
  ProbeBodySchema,
  CredentialBodySchema,
  IdParamsSchema,
} from '../contracts/dashboards.js'

export const registerDashboardSourcesRoutes = (
  app: FastifyInstance, deps: DashboardRouteDeps, context: ReturnType<typeof createDashboardRouteContext>,
): void => {
  const { contextFor, sendDashboardError } = context
  const { egressPolicy, credentials } = deps


  app.get('/api/dashboards/:id/source-notes', async (request, reply) => {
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
  })}
