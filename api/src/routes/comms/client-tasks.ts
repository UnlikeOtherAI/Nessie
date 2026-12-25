import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ClientTaskCreateSchema, ClientTaskChangeSchema, ClientTaskQuerySchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { createClientTaskService } from '../../services/comms/client-tasks.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import { sendCustomerProviderError } from './customer-read.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import { taskEventOriginFor } from '../../lib/task-event-origin.js'
import { publishCommsTeamHint } from '../../realtime/publish-invalidation.js'
import type { RouteDeps } from '../types.js'

const Params = z.object({ taskId: z.string().uuid() })

export const registerClientTaskRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const service = createClientTaskService(deps)
  const answer = async (reply: import('fastify').FastifyReply, work: () => Promise<unknown>) => {
    try { return createApiResponse(await work()) }
    catch (error) {
      if (error instanceof CrmRecordError) return sendApiError(reply, error.status, error.code, error.code)
      if (sendCustomerProviderError(reply, error)) return reply
      throw error
    }
  }
  app.get('/api/v1/comms/tasks', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const query = parseInput(ClientTaskQuerySchema, request.query, reply, 'query')
    if (!actor || !query || !deps.requireUserActor(actor, reply)) return reply
    return answer(reply, () => service.list(actor, query))
  })
  app.get('/api/v1/comms/tasks/people', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    return answer(reply, async () => (await service.people(actor)).map(person => ({ id: person.id,
      displayName: person.displayName })))
  })
  app.get('/api/v1/comms/tasks/:taskId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, () => service.read(actor, params.taskId))
  })
  app.post('/api/v1/comms/tasks', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const body = parseInput(ClientTaskCreateSchema, request.body, reply)
    if (!actor || !body || !deps.requireUserActor(actor, reply)
      || !requireMailMutationRequest(request, reply, deps)) return reply
    return answer(reply, async () => {
      const res = await service.create(actor, body, randomUUID(), taskEventOriginFor(request))
      publishCommsTeamHint(deps.realtimeHub, actor)
      return res
    })
  })
  app.post('/api/v1/comms/tasks/:taskId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const body = parseInput(ClientTaskChangeSchema, request.body, reply)
    if (!actor || !body || !deps.requireUserActor(actor, reply)
      || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, async () => {
      const res = await service.change(actor, params.taskId, body, taskEventOriginFor(request))
      publishCommsTeamHint(deps.realtimeHub, actor)
      return res
    })
  })
}
