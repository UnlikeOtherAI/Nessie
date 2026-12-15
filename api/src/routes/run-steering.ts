import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { z } from 'zod'

import { RunSteeringInputViewSchema, SteerRunBodySchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { steerRun } from '../services/run-steering-inputs.js'
import { SECRET_INTERCEPTED_MESSAGE } from './thread-message-create.js'
import type { RouteDeps } from './types.js'

const RunParamsSchema = z.object({ runId: z.string().uuid() })

/**
 * A thought steer: what the run's own requester types into its thought
 * process, kept for that run alone and never posted to the chat
 * (docs/standards/tech-and-run-budgets.md → "A message reaches a working run").
 * Anyone but the stored requester — and a run outside the caller's selected
 * team — gets the same 404 a missing run does.
 */
export const registerRunSteeringRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  app.post('/api/v1/agents/runs/:runId/steer', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = RunParamsSchema.safeParse(request.params)
    // Only a person is ever a run's steering requester.
    if (!params.success || actorContext.actor.actorType !== 'user') {
      sendApiError(reply, 404, 'RUN_NOT_FOUND', 'Run not found')
      return reply
    }
    const body = parseInput(SteerRunBodySchema, request.body ?? {}, reply)
    if (!body) return reply

    const result = await steerRun(prisma, {
      sourceActor: actorContext,
      content: body.content,
      id: body.id,
      organizationId: actorContext.tenant.organizationId,
      runId: params.data.runId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    switch (result.kind) {
      case 'not_found':
        sendApiError(reply, 404, 'RUN_NOT_FOUND', 'Run not found')
        return reply
      case 'not_steerable':
        sendApiError(reply, 409, 'RUN_NOT_STEERABLE', `Run is ${result.status}; only a working run can be steered`)
        return reply
      case 'id_conflict':
        sendApiError(
          reply,
          409,
          'STEERING_INPUT_ID_CONFLICT',
          'This steer id is already used; send it again with a new id',
        )
        return reply
      case 'credential':
        sendApiError(reply, 422, 'SECRET_INTERCEPTED', SECRET_INTERCEPTED_MESSAGE)
        return reply
      case 'created':
        reply.code(201)
        return createApiResponse(RunSteeringInputViewSchema.parse(result.input))
      case 'existing':
        return createApiResponse(RunSteeringInputViewSchema.parse(result.input))
    }
  })
}
