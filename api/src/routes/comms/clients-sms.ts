import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { SmsDomainError } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { shareSmsNumber } from '../../services/comms/share-sms.js'
import { connectClientsSmsNumber, listClientsSmsNumbers, readClientsPersonalSms } from '../../services/comms/clients-sms.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'

const audience = z.enum(['personal', 'team'])
const selection = z.object({ audience, id: z.string().uuid(), revision: z.number().int().nonnegative() }).strict()
const cursor = z.union([z.object({ at: z.string().datetime(), id: z.string().uuid() }).strict(), z.object({}).strict()])
const respond = async <T>(reply: FastifyReply, read: () => Promise<T>) => {
  try { return createApiResponse(await read()) } catch (error) {
    if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code, 'Number unavailable.')
    throw error
  }
}

export const registerClientsSmsRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  app.get('/api/v1/comms/sms/numbers', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(z.object({ audience }).strict(), request.query, reply, 'query')
    if (!input) return reply
    return respond(reply, () => listClientsSmsNumbers(deps, actor, input.audience))
  })
  app.post('/api/v1/comms/sms/share', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(z.object({ id: z.string().uuid(), teamId: z.string().uuid(),
      address: z.string().min(1).max(64), revision: z.number().int().nonnegative() }).strict(), request.body, reply)
    if (!input) return reply
    return respond(reply, () => shareSmsNumber(deps, actor, input))
  })
  app.post('/api/v1/comms/sms/connect', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(selection, request.body, reply)
    if (!input) return reply
    return respond(reply, () => connectClientsSmsNumber(deps, actor, input))
  })
  app.get('/api/v1/comms/sms/numbers/:id/messages', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ id: z.string().uuid() }), request.params, reply, 'params')
    const page = parseInput(cursor, request.query, reply, 'query')
    if (!params || !page) return reply
    return respond(reply, () => readClientsPersonalSms(deps, actor, params.id, 'at' in page ? page : undefined))
  })
}
