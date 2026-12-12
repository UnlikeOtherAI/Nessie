import type { FastifyInstance } from 'fastify'
import { readExecutorSessionStartFacts } from '@nessie/executor-manage'
import {
  ExecutorSessionStartBodySchema,
  ExecutorSessionStartOptionsSchema,
  ExecutorSessionStartStatusSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { readExecutorSessionStart, startExecutorSession } from '../services/executor-session-starts.js'
import { announceExecutorRunLaunch } from './executor-run-launch-announce.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

const ExecutorParamsSchema = z.object({ executorId: z.string().uuid() }).strict()
const StartParamsSchema = ExecutorParamsSchema.extend({ id: z.string().uuid() }).strict()

/**
 * Dev's New session on a computer (docs/standards/dev-section.md → "Starting a
 * session"): what the form may offer, the start, and where a start stands.
 * Each answers only the computer's pairing owner in the selected team; anyone
 * else is told the computer does not exist.
 */
export const registerExecutorSessionStartRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { encryptionKeyRing: encryption, prisma, requireActorContext, requireUserActor } = deps
  const base = '/api/v1/executors/:executorId/coding-sessions/starts'

  app.get('/api/v1/executors/:executorId/coding-sessions/start-options', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(ExecutorParamsSchema, request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      return createApiResponse(ExecutorSessionStartOptionsSchema.parse(
        await readExecutorSessionStartFacts(prisma, actor, params.executorId),
      ))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.post(base, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(ExecutorParamsSchema, request.params, reply)
    const body = parseInput(ExecutorSessionStartBodySchema, request.body, reply)
    if (!params || !body) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const started = await startExecutorSession({ encryption, prisma }, actor, params.executorId, body)
      if (started.launched) await announceExecutorRunLaunch(deps, request.log, actor, started.launched)
      return createApiResponse(ExecutorSessionStartStatusSchema.parse(started.status))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.get(`${base}/:id`, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(StartParamsSchema, request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      return createApiResponse(ExecutorSessionStartStatusSchema.parse(
        await readExecutorSessionStart({ encryption, prisma }, actor, params.executorId, params.id),
      ))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
