import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z, ZodError } from 'zod'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { FinanceDraftWriteSchema, FinanceDraftDeleteSchema, FinanceDraftInventoryQuerySchema,
  FinanceDraftMutationResultSchema, FinanceDraftRecordSchema, FinanceDraftInventorySchema,
  FinanceDraftReceiptReadbackSchema, FinanceDraftCapabilitiesSchema,
  FinanceDraftEvidenceQuerySchema, FinanceDraftEvidencePageSchema, FinanceDraftEvidenceSourceSchema } from '@nessie/schemas'
import { createApiResponse, isReplyAnswered, parseInput, sendApiError } from '../lib/api.js'
import { createFinanceDraftService } from '../services/finance-drafts/service.js'
import { FinanceMoneyError } from '../services/finance-money/index.js'
import { FinanceDraftError } from '../services/finance-drafts/errors.js'
import { FinanceDraftFileMetadataSchema } from '../services/finance-drafts/files.js'
import { createFinanceClientService } from '../services/finance-clients/service.js'
import { FinanceClientError } from '../services/finance-clients/errors.js'
import { deepCrmConnectionFor } from '../services/comms/customer-provider-resolution.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { FinanceEntityError, extractFinanceEntityQuery, readFinanceEntityRef } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const Base = '/api/v1/finance/drafts'
const readDraftEntity = (request: { query?: unknown; headers: Record<string, string | string[] | undefined> }) => {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  const ref = entityRef ?? readFinanceEntityRef(request)
  return { entityRef: ref ? { entityKey: ref } : undefined, query: rest }
}
const Id = z.string().uuid()
const Params = z.object({ draftId: Id }).strict()
const Empty = z.object({}).strict()
// An opaque browser generation only prevents reuse of a previously delivered preview cache entry.
const FileReadQuery = z.object({ requestId: Id.optional() }).strict()
/** Machine-only native draft foundation. No issue/send/payment or assistant interface. */
export const registerFinanceDraftRoutes = (app: FastifyInstance, deps: RouteDeps,
  service = createFinanceDraftService({ prisma: deps.prisma, fileService: deps.fileService,
    crmEndpoint: deepCrmConnectionFor(deps).mcpUrl,
    clients: createFinanceClientService({ prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
      secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
      deepCrm: deepCrmConnectionFor(deps) }) })) => {
  const actorFor = async (request: FastifyRequest, reply: FastifyReply, mutation = false) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)
      || (mutation && !requireMailMutationRequest(request, reply, deps))) return null
    return actor
  }
  const answer = async (reply: FastifyReply, action: () => Promise<unknown>) => {
    try {
      const result = await action()
      return isReplyAnswered(reply) ? reply : createApiResponse(result)
    }
    catch (error) {
      if (error instanceof FinanceDraftError || error instanceof FinanceClientError)
        return sendApiError(reply, error.status, error.code, error.code, undefined,
          error instanceof FinanceDraftError ? error.details : { state: error.state })
      if (error instanceof FinanceEntityError && error.code === 'not_found')
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'FINANCE_ENTITY_NOT_FOUND')
      if (error instanceof FinanceMoneyError) return sendApiError(reply, 400, 'FINANCE_DRAFT_MONEY_INVALID',
        'FINANCE_DRAFT_MONEY_INVALID', undefined, { reason: error.code })
      if (error instanceof ZodError) return sendApiError(reply, 400, 'FINANCE_DRAFT_INVALID', 'FINANCE_DRAFT_INVALID')
      // Never return SQL, accepted content or raw provider failures.
      return sendApiError(reply, 503, 'FINANCE_DRAFT_UNAVAILABLE', 'FINANCE_DRAFT_UNAVAILABLE')
    }
  }
  app.post(Base + '/evidence/query', async (request, reply) => {
    const actor = await actorFor(request, reply, true)
    if (!actor || !parseInput(Empty, request.query, reply, 'query')) return reply
    const input = parseInput(FinanceDraftEvidenceQuerySchema, request.body, reply)
    if (!input) return reply
    return answer(reply, async () => FinanceDraftEvidencePageSchema.parse(await service.evidence(actor, input)))
  })
  app.get(Base + '/evidence/:sourceKind/:sourceId/files/:attachmentId', async (request, reply) => {
    const actor = await actorFor(request, reply)
    if (!actor || !parseInput(FileReadQuery, request.query, reply, 'query')) return reply
    const params = parseInput(z.object({ sourceKind: FinanceDraftEvidenceSourceSchema.shape.kind,
      sourceId: Id, attachmentId: Id }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, async () => {
      const { stream, attachment, recheck } = await service.evidenceFile(actor,
        { kind: params.sourceKind, id: params.sourceId }, params.attachmentId)
      try { await recheck() } catch (error) { stream.destroy(); throw error }
      reply.header('Content-Type', attachment.mime)
      reply.header('X-Content-Type-Options', 'nosniff')
      reply.header('Content-Disposition', 'attachment')
      return reply.send(stream)
    })
  })
  app.get(Base + '/capabilities', async (request, reply) => {
    const actor = await actorFor(request, reply)
    if (!actor || !parseInput(Empty, request.query, reply, 'query')) return reply
    return answer(reply, async () => FinanceDraftCapabilitiesSchema.parse(await service.capabilities(actor)))
  })
  app.get(Base, async (request, reply) => {
    const actor = await actorFor(request, reply)
    if (!actor) return reply
    const { entityRef, query: rest } = readDraftEntity(request)
    const query = parseInput(FinanceDraftInventoryQuerySchema, rest, reply, 'query')
    if (!query) return reply
    return answer(reply, async () => FinanceDraftInventorySchema.parse(await service.list(actor, query, entityRef)))
  })
  app.get(Base + '/receipts/:key', async (request, reply) => {
    const actor = await actorFor(request, reply)
    const { entityRef, query: rest } = readDraftEntity(request)
    if (!actor || !parseInput(Empty, rest, reply, 'query')) return reply
    const params = parseInput(z.object({ key: Id }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, async () =>
      FinanceDraftReceiptReadbackSchema.parse(await service.receipt(actor, params.key, entityRef)))
  })
  app.get(Base + '/:draftId', async (request, reply) => {
    const actor = await actorFor(request, reply)
    const { entityRef, query: rest } = readDraftEntity(request)
    if (!actor || !parseInput(Empty, rest, reply, 'query')) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, async () =>
      FinanceDraftRecordSchema.parse(await service.get(actor, params.draftId, entityRef)))
  })
  app.put(Base + '/:draftId', async (request, reply) => {
    const actor = await actorFor(request, reply, true)
    const { entityRef, query: rest } = readDraftEntity(request)
    if (!actor || !parseInput(Empty, rest, reply, 'query')) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(FinanceDraftWriteSchema, request.body, reply)
    if (!params || !input) return reply
    if (params.draftId !== input.draftId) return sendApiError(reply, 400, 'FINANCE_DRAFT_ID_MISMATCH', 'FINANCE_DRAFT_ID_MISMATCH')
    return answer(reply, async () =>
      FinanceDraftMutationResultSchema.parse(await service.save(actor, input, entityRef)))
  })
  app.delete(Base + '/:draftId', async (request, reply) => {
    const actor = await actorFor(request, reply, true)
    const { entityRef, query: rest } = readDraftEntity(request)
    if (!actor || !parseInput(Empty, rest, reply, 'query')) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(FinanceDraftDeleteSchema, request.body, reply)
    if (!params || !input) return reply
    if (params.draftId !== input.draftId) return sendApiError(reply, 400, 'FINANCE_DRAFT_ID_MISMATCH', 'FINANCE_DRAFT_ID_MISMATCH')
    return answer(reply, async () =>
      FinanceDraftMutationResultSchema.parse(await service.delete(actor, input, entityRef)))
  })
  app.get(Base + '/:draftId/files/:attachmentId/source', async (request, reply) => {
    const actor = await actorFor(request, reply)
    const { entityRef, query: rest } = readDraftEntity(request)
    if (!actor || !parseInput(Empty, rest, reply, 'query')) return reply
    const params = parseInput(Params.extend({ attachmentId: Id }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, async () => FinanceDraftEvidenceSourceSchema.parse(
      await service.fileSource(actor, params.draftId, params.attachmentId, entityRef)))
  })
  app.get(Base + '/:draftId/files/:attachmentId/metadata', async (request, reply) => {
    const actor = await actorFor(request, reply)
    const { entityRef, query: rest } = readDraftEntity(request)
    if (!actor || !parseInput(Empty, rest, reply, 'query')) return reply
    const params = parseInput(Params.extend({ attachmentId: Id }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, async () => FinanceDraftFileMetadataSchema.parse(
      await service.fileMetadata(actor, params.draftId, params.attachmentId, entityRef)))
  })
  app.get(Base + '/:draftId/files/:attachmentId', async (request, reply) => {
    const actor = await actorFor(request, reply)
    const { entityRef, query: rest } = readDraftEntity(request)
    if (!actor || !parseInput(FileReadQuery, rest, reply, 'query')) return reply
    const params = parseInput(Params.extend({ attachmentId: Id }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return answer(reply, async () => {
      const { stream, attachment, recheck } = await service.file(actor, params.draftId, params.attachmentId, entityRef)
      try { await recheck() } catch (error) { stream.destroy(); throw error }
      reply.header('Content-Type', attachment.mime)
      reply.header('X-Content-Type-Options', 'nosniff')
      reply.header('Content-Disposition', 'attachment')
      return reply.send(stream)
    })
  })
}
