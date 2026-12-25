import {
  CrmAuthorityParamsSchema,
  CrmCatalogSchema,
  CrmProfileReviewSchema,
  CrmProfileProposalSchema,
  CrmProfileInstallSchema,
  CrmProfileAdvanceSchema,
  CrmProfileSetupResultSchema,
  CrmProfileMappingWriteSchema,
  CrmObjectDefineWriteSchema,
  CrmRelationWriteSchema,
  CrmRelationsPageSchema,
  CrmContinuationSchema,
  CrmMutationResultSchema,
} from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { parseInput } from '../../lib/api.js'
import { createCrmProfileSetupService } from '../../services/comms/crm-records/profile-setup.js'
import { createCrmRelationService } from '../../services/comms/crm-records/relations.js'
import { createCrmObjectDefinitionService } from '../../services/comms/crm-records/object-definition.js'
import type { CrmProfileDeps } from '../../services/comms/crm-records/access.js'
import { registerCrmJournalRoutes } from './crm-journal.js'
import { registerCrmRecordWatchRoutes } from './crm-record-watch.js'

const RecordParams = CrmAuthorityParamsSchema.extend({
  objectId: z.string().min(1).max(200),
  recordId: z.string().min(1).max(200),
})
const RelationsQuery = z
  .object({
    relationId: z.string().min(1).max(200),
    relationDirection: z.enum(['from', 'to']),
    direction: z.literal('forward').optional(),
    history: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    cursor: z.string().max(2048).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict()
  .transform(({ relationDirection, ...query }) => ({ ...query, direction: relationDirection }))
const BASE = '/api/v1/comms/crm-profiles/:provider/:teamId'
export const registerCrmProfileRoutes = (
  app: FastifyInstance,
  deps: CrmProfileDeps,
  handlers: {
    actorFor: (
      request: FastifyRequest,
      reply: FastifyReply,
      mutation?: boolean,
    ) => AuthorizedActionContext | null
    answer: (reply: FastifyReply, action: () => Promise<unknown>) => Promise<unknown>
  },
) => {
  const setup = createCrmProfileSetupService(deps)
  const relations = createCrmRelationService(deps)
  const objects = createCrmObjectDefinitionService(deps)
  const { actorFor, answer } = handlers
  registerCrmJournalRoutes(app, deps, handlers)
  registerCrmRecordWatchRoutes(app, deps, handlers)
  app.get(`${BASE}/catalog`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(CrmAuthorityParamsSchema, request.params, reply)
    if (!actor || !params) return reply
    return answer(reply, async () => CrmCatalogSchema.parse(await setup.catalog(actor, params)))
  })
  app.get(`${BASE}/setup`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(CrmAuthorityParamsSchema, request.params, reply)
    if (!actor || !params) return reply
    return answer(reply, async () =>
      CrmProfileSetupResultSchema.nullable().parse(await setup.status(actor, params)),
    )
  })
  const mutations = [
    {
      path: 'review',
      schema: CrmProfileReviewSchema,
      run: async (
        actor: AuthorizedActionContext,
        scope: z.infer<typeof CrmAuthorityParamsSchema>,
        input: z.infer<typeof CrmProfileReviewSchema>,
      ) => CrmProfileProposalSchema.parse(await setup.review(actor, scope, input.mapping)),
    },
    {
      path: 'install',
      schema: CrmProfileInstallSchema,
      run: async (
        actor: AuthorizedActionContext,
        scope: z.infer<typeof CrmAuthorityParamsSchema>,
        input: z.infer<typeof CrmProfileInstallSchema>,
      ) => CrmProfileSetupResultSchema.parse(await setup.install(actor, scope, input)),
    },
    {
      path: 'advance',
      schema: CrmProfileAdvanceSchema,
      run: async (
        actor: AuthorizedActionContext,
        scope: z.infer<typeof CrmAuthorityParamsSchema>,
        input: z.infer<typeof CrmProfileAdvanceSchema>,
      ) => CrmProfileSetupResultSchema.parse(await setup.advance(actor, scope, input)),
    },
    {
      path: 'mapping',
      schema: CrmProfileMappingWriteSchema,
      run: async (
        actor: AuthorizedActionContext,
        scope: z.infer<typeof CrmAuthorityParamsSchema>,
        input: z.infer<typeof CrmProfileMappingWriteSchema>,
      ) => CrmMutationResultSchema.parse(await setup.mapping(actor, scope, input)),
    },
    {
      path: 'objects',
      schema: CrmObjectDefineWriteSchema,
      run: async (
        actor: AuthorizedActionContext,
        scope: z.infer<typeof CrmAuthorityParamsSchema>,
        input: z.infer<typeof CrmObjectDefineWriteSchema>,
      ) => CrmMutationResultSchema.parse(await objects.define(actor, scope, input)),
    },
  ] as const
  for (const mutation of mutations)
    app.post(`${BASE}/${mutation.path}`, async (request, reply) => {
      const actor = actorFor(request, reply, true)
      const params = parseInput(CrmAuthorityParamsSchema, request.params, reply)
      const body = parseInput(mutation.schema as z.ZodType<unknown>, request.body, reply)
      if (!actor || !params || !body) return reply
      return answer(reply, () => mutation.run(actor, params, body as never))
    })
  app.post(`${BASE}/objects/continue`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(CrmAuthorityParamsSchema, request.params, reply)
    const body = parseInput(CrmContinuationSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () =>
      CrmMutationResultSchema.parse(await objects.confirm(actor, params, body.continuation)),
    )
  })
  const recordBase = `${BASE}/objects/:objectId/records/:recordId`
  app.get(`${recordBase}/relations/pending`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(RecordParams, request.params, reply)
    if (!actor || !params) return reply
    reply.header('Cache-Control', 'private, no-store')
    return answer(reply, async () =>
      CrmMutationResultSchema.nullable().parse(
        await relations.pending(actor, params, params.objectId, params.recordId),
      ),
    )
  })
  app.get(`${recordBase}/relations`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = parseInput(RecordParams, request.params, reply)
    const query = parseInput(RelationsQuery, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    return answer(reply, async () =>
      CrmRelationsPageSchema.parse(
        await relations.list(actor, params, params.objectId, params.recordId, query),
      ),
    )
  })
  app.post(`${recordBase}/relations`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(RecordParams, request.params, reply)
    const body = parseInput(CrmRelationWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () =>
      CrmMutationResultSchema.parse(
        await relations.write(actor, params, params.objectId, params.recordId, body),
      ),
    )
  })
  app.post(`${recordBase}/relations/continue`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(RecordParams, request.params, reply)
    const body = parseInput(CrmContinuationSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () =>
      CrmMutationResultSchema.parse(
        await relations.confirm(actor, params, params.objectId, params.recordId, body.continuation),
      ),
    )
  })
}
