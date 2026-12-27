import type { FastifyInstance } from 'fastify'
import {
  DeepTestControlReviewBodySchema,
  DeepTestCreateProjectBodySchema,
  DeepTestInferenceResponseSchema,
  DeepTestProjectDetailResponseSchema,
  DeepTestProjectsResponseSchema,
  DeepTestRepositoryBodySchema,
  DeepTestRepositoryResponseSchema,
  DeepTestReviewQuerySchema,
  DeepTestStartReviewBodySchema,
} from '@nessie/schemas'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { routeParams } from '../../lib/request-input.js'
import { listReviewInference } from '../../services/deeptest-inference.js'
import { createSecurityProject, listSecurityProjects } from '../../services/deeptest-projects.js'
import { controlProjectReview } from '../../services/deeptest-reports.js'
import { getReviewProjectDetail } from '../../services/deeptest-review-detail.js'
import { setReviewRepository, startProjectReview } from '../../services/deeptest-start.js'
import { registerDeepTestAgreementRoutes } from './deeptest-agreement.js'
import { registerDeepTestFindingRoutes } from './deeptest-findings.js'
import { registerDeepTestReportRoutes } from './deeptest-reports.js'
import { DEEPTEST_API, deepTestRoute } from './deeptest-support.js'
import { registerDeepTestWsRoute } from './deeptest-ws.js'
import type { RouteDeps } from '../types.js'

export const registerDeepTestRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerDeepTestAgreementRoutes(app, deps)

  app.get(`${DEEPTEST_API}/inference`, deepTestRoute(deps, async ({ actorContext, request, service }) =>
    createApiResponse(DeepTestInferenceResponseSchema.parse(
      await listReviewInference(service, actorContext, request.id)))))

  app.get(`${DEEPTEST_API}/projects`, deepTestRoute(deps, async ({ actorContext, request, service }) =>
    createApiResponse(DeepTestProjectsResponseSchema.parse(
      await listSecurityProjects(service, actorContext, request.id)))))

  app.post(`${DEEPTEST_API}/projects`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const body = parseInput(DeepTestCreateProjectBodySchema, request.body, reply)
    if (!body) return reply
    return reply.code(201).send(createApiResponse(await createSecurityProject(service, actorContext, request.id, body)))
  }))

  // Any project of the team, not only a security one: an ordinary project has its architecture reviewed.
  app.get(`${DEEPTEST_API}/projects/:projectId`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const query = parseInput(DeepTestReviewQuerySchema, request.query, reply)
    if (!query) return reply
    const detail = await getReviewProjectDetail(service, actorContext, request.id, projectId, query.reviewId)
    return createApiResponse(DeepTestProjectDetailResponseSchema.parse(detail))
  }))

  app.put(`${DEEPTEST_API}/projects/:projectId/repository`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestRepositoryBodySchema, request.body, reply)
    if (!body) return reply
    const saved = await setReviewRepository(service, actorContext, request.id, projectId, body)
    return createApiResponse(DeepTestRepositoryResponseSchema.parse(saved))
  }))

  app.post(`${DEEPTEST_API}/projects/:projectId/reviews`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestStartReviewBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    return reply.code(201).send(createApiResponse(
      await startProjectReview(service, actorContext, request.id, projectId, body)))
  }))

  app.post(`${DEEPTEST_API}/projects/:projectId/reviews/control`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestControlReviewBodySchema, request.body, reply)
    if (!body) return reply
    return createApiResponse({
      review: await controlProjectReview(service, actorContext, request.id, projectId, body),
    })
  }))

  registerDeepTestReportRoutes(app, deps)
  registerDeepTestWsRoute(app, deps)
  registerDeepTestFindingRoutes(app, deps)
}
