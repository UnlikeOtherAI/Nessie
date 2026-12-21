import type { FastifyInstance, FastifyReply } from 'fastify'
import WebSocket from 'ws'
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
} from '@nessie/schemas'
import {
  DeepTestApiError,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
  type DeepTestJob,
  type DeepTestJobTrack,
  type DeepTestReviewTrack,
} from '@nessie/runtime'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { routeParams } from '../../lib/request-input.js'
import {
  askDeepTestSigner,
  DeepTestServiceError,
  getDeepTestAccess,
  refreshDeepTestKyc,
  requireDeepTestClient,
  resolveDeepTestContext,
  signDeepTestAgreement,
  startDeepTestKyc,
  type DeepTestServiceDeps,
} from '../../services/deeptest-access.js'
import {
  controlSecurityProjectReview,
  createSecurityProject,
  getSecurityProjectDetail,
  listSecurityProjectReports,
  listSecurityProjects,
  readSecurityProjectReport,
  requestSecurityProjectReport,
  requireAuthorizedSecurityProject,
  startSecurityReview,
} from '../../services/deeptest-projects.js'
import {
  addSecurityProjectMember,
  ensureSecurityFindingTicket,
  getSecurityFindingDetail,
  removeSecurityProjectMember,
} from '../../services/deeptest-findings.js'
import {
  mapFindingAnnouncement,
  mapJobToReview,
  mapJobTrackToPart,
} from '../../services/deeptest-mapper.js'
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

  // Live WebSocket relay: streams separate per-track updates, live finding announcements,
  // and DB report readiness from DeepTest2 into Nessie Admin under full UOA KYC + project membership checks.
  app.get('/api/v1/integrations/deeptest/projects/:projectId/ws', { websocket: true }, (socket, request) => {
    const actorContext = request.actorContext
    if (!actorContext || actorContext.actor.actorType !== 'user') {
      socket.close(4001, 'Authentication required')
      return
    }
    const { projectId } = routeParams(request.params, 'projectId')
    const query = (request.query as Record<string, unknown> | undefined) ?? {}
    const after = Math.max(0, Number.parseInt(String(query.after ?? '0'), 10) || 0)
    const rawTrack = typeof query.track === 'string' && query.track ? query.track : undefined
    const parsedTrack = rawTrack ? DeepTestTrackKindSchema.safeParse(rawTrack) : null
    if (parsedTrack && !parsedTrack.success) {
      socket.close(4400, 'Invalid track filter')
      return
    }

    let upstream: WebSocket | null = null
    let closed = false

    const safeSend = (payload: unknown) => {
      if (!closed && socket.readyState === 1) {
        socket.send(JSON.stringify(payload))
      }
    }

    const cleanup = () => {
      closed = true
      if (upstream && upstream.readyState <= 1) {
        try { upstream.close() } catch { /* ignore */ }
      }
      upstream = null
    }
    socket.on('close', cleanup)
    socket.on('error', cleanup)

    void (async () => {
      try {
        const sDeps = serviceDeps(deps)
        const ctx = await resolveDeepTestContext(sDeps, actorContext, request.id)
        const project = await requireAuthorizedSecurityProject(sDeps, ctx, projectId)
        const latest = project.securityProjectReviews[0]
        if (!latest) {
          socket.close(4404, 'No active review for this project')
          return
        }
        const client = requireDeepTestClient(sDeps)
        if (!client.wsUpgradeConfig) {
          socket.close(4503, 'Live WebSocket bridge unavailable')
          return
        }
        const upstreamPath = latest.jobId
          ? parsedTrack?.success
            ? `/v1/jobs/${encodeURIComponent(latest.jobId)}/tracks/${encodeURIComponent(parsedTrack.data)}/ws?state=true&after=${after}`
            : `/v1/jobs/${encodeURIComponent(latest.jobId)}/ws?state=true&after=${after}`
          : `/v1/investigations/${encodeURIComponent(latest.investigationId)}/events/ws?state=true&after=${after}`

        const { url, headers } = await client.wsUpgradeConfig(ctx.deepTestCall, upstreamPath)
        if (closed) return

        const fallback = {
          id: latest.jobId ?? latest.investigationId,
          branch: latest.branch,
          commit: latest.commit,
          startedAt: latest.startedAt.toISOString(),
          finishedAt: latest.finishedAt?.toISOString() ?? null,
          state: latest.state,
        }

        const ws = new WebSocket(url, { headers })
        upstream = ws

        ws.on('message', (raw) => {
          if (closed) return
          try {
            const msg = JSON.parse(raw.toString()) as Record<string, unknown>
            const op = msg.op
            if (op === 'ready') {
              safeSend({
                type: 'ready',
                jobId: (msg.job_id as string | undefined) ?? latest.jobId ?? null,
                tracks: (msg.tracks as DeepTestReviewTrack[] | undefined) ?? latest.tracks,
                seq: typeof msg.seq === 'number' ? msg.seq : after,
              })
            } else if (op === 'track.update' && msg.track && msg.data) {
              safeSend({
                type: 'track.update',
                jobId: (msg.job_id as string | undefined) ?? latest.jobId ?? null,
                track: msg.track as DeepTestReviewTrack,
                part: mapJobTrackToPart(msg.data as DeepTestJobTrack),
              })
            } else if (op === 'job' && msg.job) {
              safeSend({
                type: 'review',
                review: mapJobToReview(msg.job as DeepTestJob, fallback),
              })
            } else if (op === 'finding' && msg.finding) {
              safeSend({
                type: 'finding',
                finding: mapFindingAnnouncement(msg.finding as Parameters<typeof mapFindingAnnouncement>[0]),
              })
            } else if (op === 'report' && msg.report_id) {
              safeSend({
                type: 'report',
                jobId: (msg.job_id as string | undefined) ?? latest.jobId ?? null,
                track: (msg.track as DeepTestReviewTrack | null) ?? null,
                investigationId: (msg.investigation_id as string | null) ?? null,
                reportId: String(msg.report_id),
                status: String(msg.status ?? 'requested'),
                at: String(msg.at ?? new Date().toISOString()),
              })
            } else if (op === 'track.event' && msg.event) {
              safeSend({
                type: 'track.event',
                jobId: (msg.job_id as string | undefined) ?? latest.jobId ?? null,
                track: (msg.track as DeepTestReviewTrack | null) ?? null,
                event: msg.event,
              })
            } else if (op === 'heartbeat') {
              safeSend({ type: 'heartbeat', seq: typeof msg.seq === 'number' ? msg.seq : after })
            } else if (op === 'pong') {
              safeSend({ type: 'pong' })
            }
          } catch {
            // Ignore malformed upstream frames.
          }
        })

        ws.on('close', (code) => {
          if (!closed && socket.readyState <= 1) {
            socket.close(code >= 1000 && code < 5000 ? code : 1011, 'Upstream closed')
          }
          cleanup()
        })

        ws.on('error', () => {
          if (!closed && socket.readyState <= 1) {
            socket.close(1011, 'Upstream DeepTest WebSocket unavailable')
          }
          cleanup()
        })

        socket.on('message', (raw) => {
          try {
            const parsed = JSON.parse(raw.toString()) as { type?: string }
            if (parsed.type === 'ping' && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: 'ping' }))
            }
          } catch {
            // Ignore client ping parse issues.
          }
        })
      } catch (error) {
        if (!closed && socket.readyState <= 1) {
          const code =
            error instanceof DeepTestServiceError && error.statusCode === 404
              ? 4404
              : error instanceof DeepTestServiceError && error.statusCode === 403
                ? 4403
                : 1011
          socket.close(code, error instanceof Error ? error.message.slice(0, 120) : 'Live stream error')
        }
        cleanup()
      }
    })()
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
