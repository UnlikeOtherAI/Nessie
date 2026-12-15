import { readDevBuilds, stopDevBuild } from '@nessie/executor-manage'
import { DevBuildId, DevBuildStopInput, DevBuildStopResult } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const root = '/api/v1/executors/dev/builds'
const params = z.object({ id: DevBuildId }).strict()

export const registerDevBuildRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const base = { db: deps.prisma, encryption: deps.encryptionKeyRing }
  app.get(root, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(await readDevBuilds({ ...base, actor }))
  })
  app.get(root + '/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const target = parseInput(params, request.params, reply)
    if (!target) return reply
    reply.header('Cache-Control', 'no-store')
    const report = await readDevBuilds({ ...base, actor }, target.id, true)
    if (!report.jobs.length) return sendApiError(reply, 404, 'BUILD_UNAVAILABLE', 'Build unavailable.')
    return createApiResponse(report)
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
