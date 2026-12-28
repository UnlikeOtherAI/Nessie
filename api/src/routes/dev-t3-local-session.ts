import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { T3LocalThreadIdSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  inspectT3Session,
  interruptT3Session,
  readT3Session,
  readT3SessionHistory,
  readT3SessionItem,
  respondToT3Session,
  sendT3SessionMessage,
  type T3SessionResult,
} from '../services/dev-t3-session-actions.js'
import type { RouteDeps } from './types.js'

const ThreadParamsSchema = z.object({ id: z.string().uuid(), threadId: T3LocalThreadIdSchema })
const HistoryQuerySchema = z.object({
  cursor: z.string().min(1).max(4096),
  view: z.enum(['conversation', 'activity', 'work']).optional(),
  throughEntryId: z.string().min(1).max(1024).optional(),
}).strict()
const ItemQuerySchema = z.object({ itemId: z.string().min(1).max(1024) }).strict()
const SendBodySchema = z.object({
  message: z.string().min(1).max(32_000),
  provider: z.string().min(1).max(60).optional(),
  model: z.string().min(1).max(120).optional(),
  steer: z.boolean().optional(),
  mode: z.enum(['auto', 'steer', 'queue', 'start']).optional(),
  targetRunId: z.string().min(1).max(256).optional(),
  clientActionId: z.string().min(1).max(120).optional(),
}).strict()
const InterruptBodySchema = z.object({
  runId: z.string().min(1).max(256).optional(),
  force: z.boolean().optional(),
  reason: z.string().min(1).max(500).optional(),
}).strict()
const RespondBodySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('respond'),
    requestId: z.string().min(1).max(1024),
    decision: z.enum(['accept', 'acceptForSession', 'acceptAlways', 'decline', 'cancel']).optional(),
    feedback: z.string().max(4_000).optional(),
    answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  }).strict(),
  z.object({ kind: z.literal('dismiss'), requestId: z.string().min(1).max(1024) }).strict(),
])
const InspectBodySchema = z.object({ kind: z.enum(['diff', 'workspace']) }).strict()

export function registerDevT3LocalSessionRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const admit = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return null
    if (request.method === 'GET') reply.header('Cache-Control', 'no-store')
    return { actor, target: { executorId: params.id, threadId: params.threadId } }
  }
  const answer = (reply: FastifyReply, result: T3SessionResult<unknown>) =>
    result.ok ? createApiResponse(result.data) : sendApiError(reply, result.status, result.code, result.error)

  app.get('/api/v1/executors/:id/t3-sessions/:threadId', async (request, reply) => {
    const call = admit(request, reply)
    return call ? answer(reply, await readT3Session(deps, call.actor, call.target)) : reply
  })

  app.get('/api/v1/executors/:id/t3-sessions/:threadId/history', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const query = parseInput(HistoryQuerySchema, request.query, reply)
    return query ? answer(reply, await readT3SessionHistory(deps, call.actor, call.target, query)) : reply
  })

  app.get('/api/v1/executors/:id/t3-sessions/:threadId/items', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const query = parseInput(ItemQuerySchema, request.query, reply)
    return query ? answer(reply, await readT3SessionItem(deps, call.actor, call.target, query.itemId)) : reply
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/send', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const body = parseInput(SendBodySchema, request.body, reply)
    return body ? answer(reply, await sendT3SessionMessage(deps, call.actor, call.target, body)) : reply
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/interrupt', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const body = parseInput(InterruptBodySchema, request.body ?? {}, reply)
    return body ? answer(reply, await interruptT3Session(deps, call.actor, call.target, body)) : reply
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/respond', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const body = parseInput(RespondBodySchema, request.body, reply)
    return body ? answer(reply, await respondToT3Session(deps, call.actor, call.target, body)) : reply
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/inspect', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const body = parseInput(InspectBodySchema, request.body, reply)
    return body ? answer(reply, await inspectT3Session(deps, call.actor, call.target, body.kind)) : reply
  })
}
