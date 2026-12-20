import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  DeepTestAccessResponseSchema,
  DeepTestAddMemberBodySchema,
  DeepTestAskToSignBodySchema,
  DeepTestCreateProjectBodySchema,
  DeepTestFindingDetailSchema,
  DeepTestProjectDetailResponseSchema,
  DeepTestProjectsResponseSchema,
  DeepTestSignAgreementBodySchema,
  DeepTestStartKycBodySchema,
} from '@nessie/schemas'
import {
  DeepTestApiError,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
} from '@nessie/runtime'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { routeParams } from '../../lib/request-input.js'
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
  addSecurityProjectMember,
  ensureSecurityFindingTicket,
  getSecurityFindingDetail,
  removeSecurityProjectMember,
} from '../../services/deeptest-findings.js'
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
    try {
      const started = await startSecurityReview(
        serviceDeps(deps),
        actorContext,
        request.id,
        projectId,
      )
      return reply.code(201).send(createApiResponse(started))
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  })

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
