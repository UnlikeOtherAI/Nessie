import type { FastifyInstance } from 'fastify'
import WebSocket from 'ws'
import { DeepTestTrackKindSchema } from '@nessie/schemas'
import type { DeepTestJob, DeepTestJobTrack, DeepTestReviewTrack } from '@nessie/runtime'

import { routeParams } from '../../lib/request-input.js'
import {
  DeepTestServiceError,
  requireDeepTestClient,
  resolveDeepTestContext,
  type DeepTestServiceDeps,
} from '../../services/deeptest-access.js'
import { requireAuthorizedSecurityProject } from '../../services/deeptest-projects.js'
import {
  mapFindingAnnouncement,
  mapJobToReview,
  mapJobTrackToPart,
} from '../../services/deeptest-mapper.js'
import type { RouteDeps } from '../types.js'

const serviceDeps = (deps: RouteDeps): DeepTestServiceDeps => ({
  prisma: deps.prisma,
  encryptionKeyRing: deps.encryptionKeyRing,
  personDisplays: deps.personDisplays,
  uoaCompliance: deps.uoaDeepTestCompliance ?? null,
  deepTestIdentity: deps.deepTestIdentity ?? null,
  deepTestClient: deps.deepTestClient ?? null,
})

/**
 * Live WebSocket relay: streams separate per-track updates, live finding announcements,
 * and DB report readiness from DeepTest2 into Nessie Admin under full UOA KYC + project membership checks.
 */
export const registerDeepTestWsRoute = (app: FastifyInstance, deps: RouteDeps): void => {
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
        try {
          upstream.close()
        } catch {
          // ignore close errors
        }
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
        const trackSegment = parsedTrack?.success
          ? `/tracks/${encodeURIComponent(parsedTrack.data)}/ws`
          : '/ws'
        const upstreamPath = latest.jobId
          ? `/v1/jobs/${encodeURIComponent(latest.jobId)}${trackSegment}?state=true&after=${after}`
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
              const announcement = mapFindingAnnouncement(
                msg.finding as Parameters<typeof mapFindingAnnouncement>[0],
              )
              safeSend({ type: 'finding', finding: announcement })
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
}
