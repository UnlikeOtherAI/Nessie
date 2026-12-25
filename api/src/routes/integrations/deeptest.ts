import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  DeepTestAccessResponseSchema,
  DeepTestAddMemberBodySchema,
  DeepTestAskToSignBodySchema,
  DeepTestControlReviewBodySchema,
  DeepTestCreateProjectBodySchema,
  DeepTestFindingDetailSchema,
  DeepTestProjectDetailResponseSchema,
  DeepTestProjectsResponseSchema,
  DeepTestReportSchema,
  DeepTestRequestReportBodySchema,
  DeepTestSignAgreementBodySchema,
  DeepTestStartKycBodySchema,
  DeepTestStartReviewBodySchema,
  DeepTestTrackKindSchema,
  NativeCommsReturnSchema,
} from '@nessie/schemas'
import {
  DeepTestApiError,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
} from '@nessie/runtime'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { resolveAdminOrigin } from '../../lib/public-admin-origin.js'
import { routeParams, scalarQuery } from '../../lib/request-input.js'
import { sendNativeConsentReturn } from '../comms/native-consent-return.js'
import {
  askDeepTestSigner,
  DeepTestServiceError,
  getDeepTestAccess,
  refreshDeepTestKyc,
  signDeepTestAgreement,
  startDeepTestKyc,
  type DeepTestServiceDeps,
} from '../../services/deeptest-access.js'
import {
  createSecurityProject,
  getSecurityProjectDetail,
  listSecurityProjects,
  startSecurityReview,
} from '../../services/deeptest-projects.js'
import {
  controlSecurityProjectReview,
  listSecurityProjectReports,
  readSecurityProjectReport,
  requestSecurityProjectReport,
} from '../../services/deeptest-reports.js'
import {
  addSecurityProjectMember,
  ensureSecurityFindingTicket,
  getSecurityFindingDetail,
  removeSecurityProjectMember,
} from '../../services/deeptest-findings.js'
import { registerDeepTestWsRoute } from './deeptest-ws.js'
import type { RouteDeps } from '../types.js'

const handleDeepTestError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof DeepTestServiceError) {
    return sendApiError(reply, error.statusCode, error.code, error.message)
  }
  if (error instanceof UoaOrgRequestRejectedError) {
    return sendApiError(
      reply,
      error.statusCode,
      error.upstreamCode ?? 'UOA_REQUEST_REJECTED',
      error.message,
    )
  }
  if (error instanceof UoaOrgRequestUnavailableError) {
    return sendApiError(reply, 503, 'UOA_UNAVAILABLE', error.message)
  }
  if (error instanceof DeepTestApiError) {
    const status = error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 503
    return sendApiError(reply, status, `DEEPTEST_${error.upstreamCode.toUpperCase()}`, error.message)
  }
  throw error
}

const serviceDeps = (deps: RouteDeps): DeepTestServiceDeps => ({
  prisma: deps.prisma,
  encryptionKeyRing: deps.encryptionKeyRing,
  personDisplays: deps.personDisplays,
  uoaCompliance: deps.uoaDeepTestCompliance ?? null,
  deepTestIdentity: deps.deepTestIdentity ?? null,
  deepTestClient: deps.deepTestClient ?? null,
})

export const registerDeepTestRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { requireActorContext, requireUserActor } = deps

  app.get('/api/v1/integrations/deeptest/access', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    try {
      const payload = await getDeepTestAccess(serviceDeps(deps), actorContext, request.id)
      return createApiResponse(DeepTestAccessResponseSchema.parse(payload))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/kyc/start', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const body = parseInput(DeepTestStartKycBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const session = await startDeepTestKyc(serviceDeps(deps), actorContext, request.id, body.returnUrl)
      return reply.code(201).send(createApiResponse({
        sessionId: session.session_id,
        url: session.url,
        status: session.status,
      }))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  // Public: where Stripe's identity check sends an installed app's browser. The provider only accepts an
  // https address on the product domain, so this hands the app back its own state and nothing else. The
  // outcome itself is read by the app's signed-in refresh.
  app.get('/api/v1/integrations/deeptest/kyc/return', { config: { public: true } }, async (request, reply) => {
    const query = scalarQuery.parse(request.query)
    const target = NativeCommsReturnSchema.safeParse({ app: query.app, transport: 'session', state: query.state })
    if (!target.success) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid app return.')
    return sendNativeConsentReturn(reply, target.data, { connected: 'deeptest' },
      `${resolveAdminOrigin(deps.config) ?? ''}/dev/deeptest?kyc=return`, request.headers['accept-language'])
  })

  app.post('/api/v1/integrations/deeptest/kyc/refresh', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    try {
      const payload = await refreshDeepTestKyc(serviceDeps(deps), actorContext, request.id)
      return createApiResponse(DeepTestAccessResponseSchema.parse(payload))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/agreement/sign', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const body = parseInput(DeepTestSignAgreementBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const payload = await signDeepTestAgreement(serviceDeps(deps), actorContext, request.id, body)
      return reply.code(201).send(createApiResponse(DeepTestAccessResponseSchema.parse(payload)))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/agreement/ask', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const body = parseInput(DeepTestAskToSignBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const payload = await askDeepTestSigner(serviceDeps(deps), actorContext, request.id, body.userId)
      return reply.code(201).send(createApiResponse(DeepTestAccessResponseSchema.parse(payload)))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.get('/api/v1/integrations/deeptest/projects', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    try {
      const payload = await listSecurityProjects(serviceDeps(deps), actorContext, request.id)
      return createApiResponse(DeepTestProjectsResponseSchema.parse(payload))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/projects', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const body = parseInput(DeepTestCreateProjectBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const created = await createSecurityProject(serviceDeps(deps), actorContext, request.id, body)
      return reply.code(201).send(createApiResponse(created))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.get('/api/v1/integrations/deeptest/projects/:projectId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId } = routeParams(request.params, 'projectId')
    try {
      const detail = await getSecurityProjectDetail(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
      )
      return createApiResponse(DeepTestProjectDetailResponseSchema.parse(detail))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/projects/:projectId/reviews', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestStartReviewBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      const started = await startSecurityReview(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        body,
      )
      return reply.code(201).send(createApiResponse(started))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/projects/:projectId/reviews/control', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestControlReviewBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const review = await controlSecurityProjectReview(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        body,
      )
      return createApiResponse({ review })
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.get('/api/v1/integrations/deeptest/projects/:projectId/reports', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId } = routeParams(request.params, 'projectId')
    const rawTrack = (request.query as Record<string, unknown> | undefined)?.track
    const track = rawTrack ? DeepTestTrackKindSchema.safeParse(rawTrack) : null
    if (track && !track.success) {
      return sendApiError(reply, 400, 'INVALID_TRACK', 'Invalid review track filter.')
    }
    try {
      const reports = await listSecurityProjectReports(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        track?.success ? track.data : undefined,
      )
      return createApiResponse({ reports: reports.map((r) => DeepTestReportSchema.parse(r)) })
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/projects/:projectId/reports', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestRequestReportBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      const reports = await requestSecurityProjectReport(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        body,
      )
      return reply.code(202).send(createApiResponse({ reports: reports.map((r) => DeepTestReportSchema.parse(r)) }))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.get('/api/v1/integrations/deeptest/projects/:projectId/reports/:reportId/content', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId, reportId } = routeParams(request.params, 'projectId', 'reportId')
    try {
      const result = await readSecurityProjectReport(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        reportId,
        'content',
      )
      reply.header('X-Content-Type-Options', 'nosniff')
      if (result.contentType.includes('text/html')) {
        reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
      }
      return reply.type(result.contentType).send(result.body)
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.get('/api/v1/integrations/deeptest/projects/:projectId/reports/:reportId/download', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId, reportId } = routeParams(request.params, 'projectId', 'reportId')
    try {
      const result = await readSecurityProjectReport(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        reportId,
        'download',
      )
      reply.header('X-Content-Type-Options', 'nosniff')
      if (result.contentDisposition) {
        reply.header('Content-Disposition', result.contentDisposition)
      }
      return reply.type(result.contentType).send(result.body)
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  registerDeepTestWsRoute(app, deps)

  app.get('/api/v1/integrations/deeptest/projects/:projectId/findings/:findingId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId, findingId } = routeParams(request.params, 'projectId', 'findingId')
    try {
      const result = await getSecurityFindingDetail(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        findingId,
      )
      return createApiResponse({
        finding: DeepTestFindingDetailSchema.parse(result.finding),
        projectName: result.projectName,
        commit: result.commit,
      })
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/projects/:projectId/findings/:findingId/ticket', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId, findingId } = routeParams(request.params, 'projectId', 'findingId')
    try {
      const ticket = await ensureSecurityFindingTicket(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        findingId,
      )
      return reply.code(201).send(createApiResponse(ticket))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.post('/api/v1/integrations/deeptest/projects/:projectId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(DeepTestAddMemberBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const result = await addSecurityProjectMember(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        body.userId,
      )
      return reply.code(201).send(createApiResponse(result))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

  app.delete('/api/v1/integrations/deeptest/projects/:projectId/members/:userId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { projectId, userId } = routeParams(request.params, 'projectId', 'userId')
    try {
      const result = await removeSecurityProjectMember(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
        userId,
      )
      return createApiResponse(result)
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })
}
