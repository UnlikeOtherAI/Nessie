import { registerClientTaskRoutes } from './client-tasks.js'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  CrmScopeParamsSchema, CrmRecordParamsSchema, CrmRecordKindSchema, CrmRecordWriteSchema,
  CrmFieldWriteSchema, CrmFieldArchiveSchema, CrmContinuationSchema, CrmObjectSchema,
  CrmRecordDetailSchema, CrmDirectorySchema, CrmMutationResultSchema, MAX_PAGE_LIMIT,
  ClientProfileRoleSchema, CrmRecordLifecycleSchema, CrmRecordStateSchema, CrmRevisionsSchema,
  CrmBulkUpsertSchema, CrmBulkUpsertResultSchema, CrmBulkTaskParamsSchema, CRM_BULK_UPSERT_MAX_BYTES,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { createCrmRecordService } from '../../services/comms/crm-records/service.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import { registerCrmProfileRoutes } from './crm-profiles.js'
import { deepCrmConnectionFor, sendCustomerProviderError } from './customer-read.js'
import { publishContactsTeamHint } from '../../realtime/publish-invalidation.js'

const ListParams = z.object({ kind: CrmRecordKindSchema }).strict()
const ListQuery = z.object({
  teamId: z.string().uuid().optional(),
  objectId: z.string().min(1).max(200).optional(),
  query: z.string().trim().min(1).max(200).optional(),
  role: ClientProfileRoleSchema.optional(),
  recordState: CrmRecordStateSchema.default('active'),
  cursor: z.string().max(2048).optional(),
  direction: z.literal('forward').optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(25) }).strict()
const FieldParams = CrmScopeParamsSchema.extend({ fieldKey: z.string().min(1).max(200) })
const BASE = '/api/v1/comms/crm-records/:kind/:provider/:teamId'

export const registerCommsCrmRecordRoutes = (app: FastifyInstance, deps: RouteDeps,
  service = createCrmRecordService({ prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps), encryptionKeyRing: deps.encryptionKeyRing })) => {
  registerClientTaskRoutes(app, deps)
  const actorFor = (request: FastifyRequest, reply: FastifyReply, mutation = false) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || (mutation && (!deps.requireUserActor(actor, reply) || !requireMailMutationRequest(request,
      reply, deps)))) {
      return null
    }
    return actor
  }
  const answer = async (reply: FastifyReply, action: () => Promise<unknown>) => {
    try { return createApiResponse(await action()) }
    catch (error) {
      if (error instanceof CrmRecordError) return sendApiError(reply, error.status, error.code, error.code,
        undefined, error.createAttemptState ? { createAttemptState: error.createAttemptState }
          : error.rowIndex !== undefined ? { rowIndex: error.rowIndex } : undefined)
      if (sendCustomerProviderError(reply, error)) return reply
      if (error instanceof z.ZodError) return sendApiError(reply, 502, 'CRM_INVALID_RESPONSE', 'CRM_INVALID_RESPONSE')
      throw error
    }
  }
  registerCrmProfileRoutes(app, { prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps), encryptionKeyRing: deps.encryptionKeyRing }, { actorFor, answer })
  app.get('/api/v1/comms/crm-records/:kind', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(ListParams, request.params, reply, 'params')
    const query = parseInput(ListQuery, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    return answer(reply, async () => CrmDirectorySchema.parse(await service.list(actor, params.kind, query)))
  })
  for (const scopedBase of [BASE, `${BASE}/objects/:objectId`]) {
  app.get(`${scopedBase}/schema`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(CrmScopeParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    return answer(reply, async () => CrmObjectSchema.parse(await service.schema(actor, params)))
  })
  app.get(`${scopedBase}/revisions`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(CrmScopeParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    return answer(reply, async () => CrmRevisionsSchema.parse(await service.revisions(actor, params)))
  })
  // Room for DeepCRM's 10,000-row limit; the service refuses rows over CRM_BULK_UPSERT_MAX_BYTES.
  app.post(`${scopedBase}/records/bulk-upsert`, { bodyLimit: CRM_BULK_UPSERT_MAX_BYTES + 1024 * 1024 },
    async (request, reply) => {
      const actor = actorFor(request, reply, true)
      const params = parseInput(CrmScopeParamsSchema, request.params, reply, 'params')
      const body = parseInput(CrmBulkUpsertSchema, request.body, reply)
      if (!actor || !params || !body) return reply
      return answer(reply, async () => {
        const res = CrmBulkUpsertResultSchema.parse(await service.bulkUpsert(actor, params, body))
        publishContactsTeamHint(deps.realtimeHub, actor)
        return res
      })
    })
  app.get(`${scopedBase}/records/bulk-upsert/:taskId`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(CrmBulkTaskParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    if (!deps.requireUserActor(actor, reply)) return reply
    const { taskId, ...scope } = params
    return answer(reply, async () => CrmBulkUpsertResultSchema.parse(await service.bulkTask(actor, scope, taskId)))
  })
  app.get(`${scopedBase}/records/:recordId`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(CrmRecordParamsSchema, request.params, reply, 'params')
    const query = parseInput(z.object({ includeDeleted: z.enum(['true', 'false']).optional() }).strict(), request.query, reply)
    if (!actor || !params || !query) return reply
    return answer(reply, async () => CrmRecordDetailSchema.parse(await service.get(actor, params, params.recordId,
      { includeDeleted: query.includeDeleted === 'true' })))
  })
  app.post(`${scopedBase}/records`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(CrmScopeParamsSchema, request.params, reply, 'params')
    const body = parseInput(CrmRecordWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () => {
      const res = CrmMutationResultSchema.parse(await service.write(actor, params,
        { ...body, operation: 'create' }))
      publishContactsTeamHint(deps.realtimeHub, actor)
      return res
    })
  })
  app.patch(`${scopedBase}/records/:recordId`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(CrmRecordParamsSchema, request.params, reply, 'params')
    const body = parseInput(CrmRecordWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () => {
      const res = CrmMutationResultSchema.parse(await service.write(actor, params,
        { ...body, operation: 'update', recordId: params.recordId }))
      publishContactsTeamHint(deps.realtimeHub, actor)
      return res
    })
  })
  for (const operation of ['delete', 'restore'] as const) {
    app.post(`${scopedBase}/records/:recordId/${operation}`, async (request, reply) => {
      const actor = actorFor(request, reply, true)
      const params = parseInput(CrmRecordParamsSchema, request.params, reply, 'params')
      const body = parseInput(CrmRecordLifecycleSchema, request.body, reply)
      if (!actor || !params || !body) return reply
      return answer(reply, async () => {
        const res = CrmMutationResultSchema.parse(await service.write(actor, params,
          { ...body, operation, recordId: params.recordId }))
        publishContactsTeamHint(deps.realtimeHub, actor)
        return res
      })
    })
  }
  app.post(`${scopedBase}/fields`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(CrmScopeParamsSchema, request.params, reply, 'params')
    const body = parseInput(CrmFieldWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () => {
      const res = CrmMutationResultSchema.parse(await service.write(actor, params,
        { ...body, operation: 'define' }))
      publishContactsTeamHint(deps.realtimeHub, actor)
      return res
    })
  })
  app.put(`${scopedBase}/fields/:fieldKey`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(FieldParams, request.params, reply, 'params')
    const body = parseInput(CrmFieldWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    if (body.field.key !== params.fieldKey) return sendApiError(reply, 400, 'CRM_FIELD_IMMUTABLE',
      'CRM_FIELD_IMMUTABLE')
    return answer(reply, async () => {
      const res = CrmMutationResultSchema.parse(await service.write(actor, params,
        { ...body, operation: 'edit' }))
      publishContactsTeamHint(deps.realtimeHub, actor)
      return res
    })
  })
  app.post(`${scopedBase}/fields/:fieldKey/archive`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(FieldParams, request.params, reply, 'params')
    const body = parseInput(CrmFieldArchiveSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () => {
      const res = CrmMutationResultSchema.parse(await service.write(actor, params,
        { ...body, operation: 'archive', fieldKey: params.fieldKey }))
      publishContactsTeamHint(deps.realtimeHub, actor)
      return res
    })
  })
  app.post(`${scopedBase}/continue`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(CrmScopeParamsSchema, request.params, reply, 'params')
    const body = parseInput(CrmContinuationSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () => CrmMutationResultSchema.parse(await service.confirm(actor, params,
      body.continuation)))
  })
  }
}
