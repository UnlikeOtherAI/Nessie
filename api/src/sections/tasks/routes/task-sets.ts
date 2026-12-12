import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  TaskSetActionSchema, TaskSetCreateSchema, TaskSetItemInputSchema,
  TaskSetItemQuerySchema, TaskSetItemUpdateSchema, TaskSetListQuerySchema, TaskSetUpdateSchema,
} from '@nessie/schemas'
import {
  addTaskSetItemsForActor, controlTaskSetForActor, createTaskSetForActor,
  getTaskSetForActor, listTaskSetItemsForActor, listTaskSetProcessors, listTaskSetsForActor,
  taskSetRecord, getTaskSetItemForActor, TaskSetError, updateTaskSetForActor, updateTaskSetItemForActor,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import type { TasksSectionDeps } from '../deps.js'

const Params = z.object({ id: z.string().uuid() })
const ItemParams = Params.extend({ itemId: z.string().uuid() })

export const registerTaskSetRoutes = (
  app: FastifyInstance,
  deps: Pick<TasksSectionDeps, 'config' | 'ledgerIdentity' | 'prisma' | 'requireActorContext'>,
): void => {
  const service = { prisma: deps.prisma, modelConfig: deps.config.model, ledgerIdentity: deps.ledgerIdentity }
  const route = (
    method: 'GET' | 'POST' | 'PATCH', url: string,
    handler: Parameters<FastifyInstance['route']>[0]['handler'],
  ): void => { app.route({ method, url, handler, errorHandler: (error, _request, reply) => {
    if (error instanceof TaskSetError) return sendApiError(reply, error.statusCode, error.code, error.message)
    throw error
  } }) }

  route('GET', '/sets/processors', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    return createApiResponse(await listTaskSetProcessors(service, actor))
  })
  route('GET', '/sets', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const query = parseInput(TaskSetListQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    const page = await listTaskSetsForActor(deps.prisma, actor, query)
    return createApiResponse(page.data, page.meta)
  })
  route('POST', '/sets', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const input = parseInput(TaskSetCreateSchema, request.body, reply)
    if (!actor || !input) return reply
    return createApiResponse(await createTaskSetForActor(service, actor, input))
  })
  route('GET', '/sets/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    if (!actor || !params) return reply
    return createApiResponse(taskSetRecord(await getTaskSetForActor(deps.prisma, actor, params.id)))
  })
  route('PATCH', '/sets/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(TaskSetUpdateSchema, request.body, reply)
    if (!actor || !params || !input) return reply
    return createApiResponse(await updateTaskSetForActor(service, actor, params.id, input))
  })
  route('POST', '/sets/:id/actions', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(TaskSetActionSchema, request.body, reply)
    if (!actor || !params || !input) return reply
    return createApiResponse(await controlTaskSetForActor(service, actor, params.id, input))
  })
  route('GET', '/sets/:id/items', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(TaskSetItemQuerySchema, request.query, reply, 'query')
    if (!actor || !params || !input) return reply
    const page = await listTaskSetItemsForActor(deps.prisma, actor, params.id, input)
    return createApiResponse(page.data, page.meta)
  })
  route('POST', '/sets/:id/items', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(z.object({ items: z.array(TaskSetItemInputSchema).max(500) }), request.body, reply)
    if (!actor || !params || !input) return reply
    return createApiResponse(await addTaskSetItemsForActor(deps.prisma, actor, params.id, input.items))
  })
  route('GET', '/sets/:id/items/:itemId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(ItemParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    return createApiResponse(await getTaskSetItemForActor(deps.prisma, actor, params.id, params.itemId))
  })
  route('PATCH', '/sets/:id/items/:itemId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(ItemParams, request.params, reply, 'params')
    const input = parseInput(TaskSetItemUpdateSchema, request.body, reply)
    if (!actor || !params || !input) return reply
    return createApiResponse(await updateTaskSetItemForActor(deps.prisma, actor, params.id, params.itemId, input))
  })
}
