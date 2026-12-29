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
  setT3SessionFavorites,
  setT3SessionModel,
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
/** The catalogue a phone already holds, by its key; empty asks for it. */
const DetailQuerySchema = z.object({ catalog: z.string().max(64).optional() })
export const T3SessionModelSchema = z.object({
  provider: z.string().min(1).max(60),
  model: z.string().min(1).max(120),
  options: z.array(z.object({
    id: z.string().min(1).max(120), value: z.union([z.string().max(1024), z.boolean()]),
  }).strict()).max(40).optional(),
}).strict()
const FavoritesBodySchema = z.object({
  changes: z.array(z.object({
    provider: z.string().min(1).max(60), model: z.string().min(1).max(200), favorite: z.boolean(),
  }).strict()).min(1).max(20),
}).strict()
const SendBodySchema = T3SessionModelSchema.partial().extend({
  message: z.string().min(1).max(32_000),
  runtimeMode: z.enum(['approval-required', 'auto-accept-edits', 'auto', 'full-access']).optional(),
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
    if (!call) return reply
    const query = parseInput(DetailQuerySchema, request.query, reply)
    return query ? answer(reply, await readT3Session(deps, call.actor, call.target, query.catalog)) : reply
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

  app.put('/api/v1/executors/:id/t3-sessions/:threadId/model', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const body = parseInput(T3SessionModelSchema, request.body, reply)
    return body ? answer(reply, await setT3SessionModel(deps, call.actor, call.target, body)) : reply
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/favorites', async (request, reply) => {
    const call = admit(request, reply)
    if (!call) return reply
    const body = parseInput(FavoritesBodySchema, request.body, reply)
    return body ? answer(reply, await setT3SessionFavorites(deps, call.actor, call.target, body.changes)) : reply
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
