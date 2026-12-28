import type { FastifyInstance } from 'fastify'
import {
  DeepTestAddMemberBodySchema,
  DeepTestFindingResponseSchema,
  DeepTestIgnoreFindingsBodySchema,
  DeepTestIgnoreFindingsResponseSchema,
  DeepTestImportFindingsBodySchema,
  DeepTestImportFindingsResponseSchema,
} from '@nessie/schemas'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { routeParams } from '../../lib/request-input.js'
import {
  addSecurityProjectMember,
  ensureFindingTicket,
  getFindingDetail,
  removeSecurityProjectMember,
} from '../../services/deeptest-findings.js'
import { ignoreFindings, importFindings } from '../../services/deeptest-import.js'
import { DEEPTEST_API, deepTestRoute } from './deeptest-support.js'
import type { RouteDeps } from '../types.js'

/** What a review found and what becomes of it, and the people a security project is open to. */
export const registerDeepTestFindingRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const PROJECT = `${DEEPTEST_API}/projects/:projectId`

  app.get(`${PROJECT}/findings/:findingId`, deepTestRoute(deps, async ({ actorContext, request, service }) => {
    const { projectId, findingId } = routeParams(request.params, 'projectId', 'findingId')
    const result = await getFindingDetail(service, actorContext, request.id, projectId, findingId)
    return createApiResponse(DeepTestFindingResponseSchema.parse(result))
  }))

  app.post(`${PROJECT}/findings/:findingId/ticket`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId, findingId } = routeParams(request.params, 'projectId', 'findingId')
    const ticket = await ensureFindingTicket(service, actorContext, request.id, projectId, findingId)
    return reply.code(201).send(createApiResponse(ticket))
  }))

  app.post(`${PROJECT}/findings/import`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestImportFindingsBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const result = await importFindings(service, actorContext, request.id, projectId, body)
    return reply.code(201).send(createApiResponse(DeepTestImportFindingsResponseSchema.parse(result)))
  }))

  app.post(`${PROJECT}/findings/ignore`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestIgnoreFindingsBodySchema, request.body, reply)
    if (!body) return reply
    const result = await ignoreFindings(service, actorContext, request.id, projectId, body)
    return createApiResponse(DeepTestIgnoreFindingsResponseSchema.parse(result))
  }))

  app.post(`${PROJECT}/members`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestAddMemberBodySchema, request.body, reply)
    if (!body) return reply
    const result = await addSecurityProjectMember(service, actorContext, request.id, projectId, body.userId)
    return reply.code(201).send(createApiResponse(result))
  }))

  app.delete(`${PROJECT}/members/:userId`, deepTestRoute(deps, async ({ actorContext, request, service }) => {
    const { projectId, userId } = routeParams(request.params, 'projectId', 'userId')
    return createApiResponse(await removeSecurityProjectMember(service, actorContext, request.id, projectId, userId))
  }))
}
