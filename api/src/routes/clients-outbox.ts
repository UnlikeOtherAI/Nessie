import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { OutboxEditSchema, OutboxRevisionSchema, OutboxSendBackSchema, OutboxListQuerySchema,
  OutboxPageSchema, OutboxSummarySchema, OutboxItemSchema } from '@nessie/schemas'
import { ClientsOutboxError, OUTBOX_INCLUDE, changeClientsOutboxItem, validateOutboxMessage,
  type CommsSmsRuntime } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadOutboxItem, outboxAccessWhere, outboxItemViews, outboxSummary,
  readOutboxItem } from '../services/comms/outbox-read.js'
import { sendOutboxItem } from '../services/comms/outbox-send.js'
import { sendBackOutboxItem } from '../services/comms/outbox-rewrite.js'
import { outboxEvidenceReader } from '../services/comms/outbox-evidence.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const Id = z.object({ id: z.string().uuid() }).strict()
export const registerClientsOutboxRoutes = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null) => {
  const readDeps = { ...deps, readOutboxEvidence: outboxEvidenceReader(deps) }
  const paths = ['/api/comms/outbox/summary', '/api/comms/outbox', '/api/comms/outbox/:id']
  for (const path of paths) app.get(path, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    try {
      if (path.endsWith('/summary')) return createApiResponse(OutboxSummarySchema.parse(await outboxSummary(deps, actor)))
      if (path.endsWith('/:id')) {
        const params = parseInput(Id, request.params, reply, 'params')
        return params ? createApiResponse(OutboxItemSchema.parse(await readOutboxItem(readDeps, actor,
          params.id))) : reply
      }
      const query = parseInput(OutboxListQuerySchema, request.query, reply, 'query')
      if (!query) return reply
      const access = await outboxAccessWhere(deps, actor)
      const where = { AND: [access, {
        ...(query.conversationId ? { sentMessage: { conversationId: query.conversationId } } : { status: query.view }),
        ...(query.request ? { requestId: query.request } : {}),
      }] }
      const [rows, total, anyItem, selectedRequest] = await Promise.all([
        deps.prisma.clientsOutboxItem.findMany({ where: {
          AND: [where, query.cursor ? { id: { gt: query.cursor } } : {}] },
          include: OUTBOX_INCLUDE, orderBy: { id: 'asc' }, take: query.limit + 1 }),
        deps.prisma.clientsOutboxItem.count({ where }),
        deps.prisma.clientsOutboxItem.findFirst({ where: access, select: { id: true } }),
        query.request ? deps.prisma.clientsOutboxItem.findFirst({
          where: { AND: [access, { requestId: query.request }] },
          select: { request: { select: { id: true, title: true, agent: { select: { name: true } } } } },
        }) : null,
      ])
      const page = rows.slice(0, query.limit)
      const requests = [...new Map(page.map(row => [row.requestId, { id: row.requestId, title: row.request.title,
        agentName: row.request.agent.name, waiting: 0 }])).values()]
      if (selectedRequest && !requests.some(request => request.id === selectedRequest.request.id)) {
        requests.push({ id: selectedRequest.request.id, title: selectedRequest.request.title,
          agentName: selectedRequest.request.agent.name, waiting: 0 })
      }
      return createApiResponse(OutboxPageSchema.parse({ items: await outboxItemViews(deps, actor, page), requests,
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null, total, hasAny: Boolean(anyItem) }))
    } catch (error) {
      if (error instanceof ClientsOutboxError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })
  for (const action of ['edit', 'send', 'send-back', 'retry-rewrite', 'skip', 'restore'] as const) {
    app.post(`/api/comms/outbox/:id/${action}`, async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !deps.requireUserActor(actor, reply) || !requireMailMutationRequest(request, reply,
        deps)) return reply
      const params = parseInput(Id, request.params, reply, 'params')
      if (!params) return reply
      try {
        if (action === 'edit') {
          const input = parseInput(OutboxEditSchema, request.body, reply)
          if (!input) return reply
          const item = await loadOutboxItem(deps, actor, params.id)
          validateOutboxMessage(item.channel, (item.recipient as { address: string }).address, input.message)
          await changeClientsOutboxItem(deps.prisma, item, input.expectedRevision,
            { subject: input.message.subject ?? null, body: input.message.body })
        } else if (action === 'send-back') {
          const input = parseInput(OutboxSendBackSchema, request.body, reply)
          if (!input) return reply
          await sendBackOutboxItem(deps, actor, params.id, input)
        } else {
          const input = parseInput(OutboxRevisionSchema, request.body, reply)
          if (!input) return reply
          if (action === 'retry-rewrite') {
            const item = await loadOutboxItem(deps, actor, params.id)
            if (!item.sentBackNote) throw new ClientsOutboxError(409, 'OUTBOX_CHANGED',
              'No note is waiting to be rewritten.')
            await sendBackOutboxItem(deps, actor, item.id, { ...input, note: item.sentBackNote,
              everyWaiting: true }, true)
          } else if (action === 'send') await sendOutboxItem({ ...deps, sms }, actor, params.id, input.expectedRevision)
          else {
            const item = await loadOutboxItem(deps, actor, params.id)
            await changeClientsOutboxItem(deps.prisma, item, input.expectedRevision, action === 'skip'
              ? { status: 'skipped', skippedAt: new Date(), skippedByUserId: actor.actor.actorId }
              : { status: 'to_review', skippedAt: null, skippedByUserId: null },
                action === 'restore' ? 'skipped' : 'to_review')
          }
        }
        return createApiResponse(await readOutboxItem(readDeps, actor, params.id))
      } catch (error) {
        if (error instanceof ClientsOutboxError) return sendApiError(reply, error.status, error.code, error.message)
        throw error
      }
    })
  }
}
