import type { FastifyInstance } from 'fastify'
import {
  DeepTestReportSchema,
  DeepTestReportsQuerySchema,
  DeepTestRequestReportBodySchema,
  DeepTestReviewQuerySchema,
} from '@nessie/schemas'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { routeParams } from '../../lib/request-input.js'
import { listProjectReports, readProjectReport, requestProjectReport } from '../../services/deeptest-reports.js'
import { DEEPTEST_API, deepTestRoute } from './deeptest-support.js'
import type { RouteDeps } from '../types.js'

export const registerDeepTestReportRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const REPORTS = `${DEEPTEST_API}/projects/:projectId/reports`

  app.get(REPORTS, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const query = parseInput(DeepTestReportsQuerySchema, request.query, reply)
    if (!query) return reply
    const reports = await listProjectReports(service, actorContext, request.id, projectId, query)
    return createApiResponse({ reports: reports.map((report) => DeepTestReportSchema.parse(report)) })
  }))

  app.post(REPORTS, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestRequestReportBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const reports = await requestProjectReport(service, actorContext, request.id, projectId, body)
    return reply.code(202).send(createApiResponse({
      reports: reports.map((report) => DeepTestReportSchema.parse(report)),
    }))
  }))

  for (const mode of ['content', 'download'] as const) {
    app.get(`${REPORTS}/:reportId/${mode}`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
      const { projectId, reportId } = routeParams(request.params, 'projectId', 'reportId')
      const query = parseInput(DeepTestReviewQuerySchema, request.query, reply)
      if (!query) return reply
      const result = await readProjectReport(
        service, actorContext, request.id, projectId, reportId, mode, query.reviewId)
      reply.header('X-Content-Type-Options', 'nosniff')
      if (mode === 'download') {
        if (result.contentDisposition) reply.header('Content-Disposition', result.contentDisposition)
      } else if (result.contentType.includes('text/html')) {
        reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
      }
      return reply.type(result.contentType).send(result.body)
    }))
  }
}
