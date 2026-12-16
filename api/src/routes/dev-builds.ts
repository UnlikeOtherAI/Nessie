import { readDevBuilds, stopDevBuild } from '@nessie/executor-manage'
import { BUILD_EVIDENCE_HEADER, DevBuildId, DevBuildStopInput, DevBuildStopResult, type DevBuildReport } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const root = '/api/v1/executors/dev/builds'
export const wantsBuildEvidence = (headers: Record<string, unknown>) => headers[BUILD_EVIDENCE_HEADER] === '1'

export const legacyBuildReport = ({
  coverage: _coverage, setupNeed: _need, jobs, workers, ...report
}: DevBuildReport) => ({
  ...report,
  jobs: jobs.map(({ revision: _revision, revisions: _revisions, ...job }) => job),
  workers: workers.map(({ enrollment: _enrollment, ...worker }) => worker),
})

const params = z.object({ id: DevBuildId }).strict()

export const registerDevBuildRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const base = { db: deps.prisma, encryption: deps.encryptionKeyRing }
  app.get(root, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    const report = await readDevBuilds({ ...base, actor })
    return createApiResponse(wantsBuildEvidence(request.headers) ? report : legacyBuildReport(report))
  })
  app.get(root + '/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const target = parseInput(params, request.params, reply)
    if (!target) return reply
    reply.header('Cache-Control', 'no-store')
    const report = await readDevBuilds({ ...base, actor }, target.id, true)
    if (!report.jobs.length) return sendApiError(reply, 404, 'BUILD_UNAVAILABLE', 'Build unavailable.')
    return createApiResponse(wantsBuildEvidence(request.headers) ? report : legacyBuildReport(report))
  })
  app.post(root + '/:id/stop', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const target = parseInput(params, request.params, reply)
    const body = target && parseInput(DevBuildStopInput, request.body, reply)
    if (!target || !body) return reply
    reply.header('Cache-Control', 'no-store')
    const result = await stopDevBuild({ ...base, actor }, target.id, body)
    return createApiResponse(DevBuildStopResult.parse({ result }))
  })
}
