import { CommsCustomerImportChoiceSchema, CommsCustomerImportCreateSchema, CommsCustomerImportExecuteSchema,
  CommsCustomerImportMappingBodySchema, CommsCustomerImportPeopleSchema, CommsCustomerImportRetrySchema,
  CommsCustomerImportSelectionSchema, COMMS_CUSTOMER_IMPORT_LIMITS } from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { createCustomerImportDeps } from '../../services/comms/customer-import/create-deps.js'
import { CustomerImportError } from '../../services/comms/customer-import/errors.js'
import type { CustomerImportDeps } from '../../services/comms/customer-import/deps.js'
import { createCustomerImport, previewCustomerImport, mapCustomerImport, validateCustomerImport,
  confirmCustomerImport, cancelCustomerImport } from '../../services/comms/customer-import/preparation.js'
import { chooseCustomerImportPeople, prepareCustomerImport } from '../../services/comms/customer-import/auto-prepare.js'
import { executeCustomerImportPage } from '../../services/comms/customer-import/execution.js'
import { listCustomerImportPeople } from '../../services/comms/customer-import/people.js'
import { continueCustomerImportRead } from '../../services/comms/customer-import/remote-read.js'
import { exportCustomerImportIssues } from '../../services/comms/customer-import/export.js'
import { readCustomerImport } from '../../services/comms/customer-import/view.js'
import { listCustomerImportSources } from '../../services/comms/customer-import/sources.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'
import { sendCustomerProviderError } from './customer-read.js'

const Id = z.object({ id: z.string().uuid() }).strict()
const ProgressQuery = z.object({ afterOrdinal: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(200) }).strict()
const PeopleQuery = z.object({ afterOrdinal: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(COMMS_CUSTOMER_IMPORT_LIMITS.peoplePage)
    .default(COMMS_CUSTOMER_IMPORT_LIMITS.peoplePage) }).strict()
const SourcesQuery = z.object({ query: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().uuid().optional() }).strict()
const Empty = z.object({}).strict()

export const registerCommsCustomerImportRoutes = (app: FastifyInstance, deps: RouteDeps,
  overrides: Partial<CustomerImportDeps> = {}): void => {
  const service = { ...createCustomerImportDeps(deps), ...overrides }
  const act = async (request: FastifyRequest, reply: FastifyReply, mutation: boolean,
    operation: (actor: NonNullable<ReturnType<RouteDeps['requireActorContext']>>) => Promise<unknown>) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!deps.requireUserActor(actor, reply)) return reply
    if (mutation && !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    reply.header('Cache-Control', 'no-store')
    try { return await operation(actor) } catch (error) {
      if (error instanceof CustomerImportError) return sendApiError(reply, error.status, error.code, error.message)
      if (sendCustomerProviderError(reply, error)) return reply
      throw error
    }
  }
  app.get('/api/v1/comms/customer-imports/sources', (request, reply) => act(request, reply, false, async (actor) => {
    const query = parseInput(SourcesQuery, request.query, reply, 'query')
    if (!query) return reply
    return createApiResponse(await listCustomerImportSources(service.source, actor, query.query, query.cursor))
  }))
  app.post('/api/v1/comms/customer-imports', { bodyLimit: Math.ceil(COMMS_CUSTOMER_IMPORT_LIMITS.bytes / 3) * 4 + 4096 },
    (request, reply) => act(request, reply, true, async (actor) => {
      const body = parseInput(CommsCustomerImportCreateSchema, request.body, reply)
      if (!body) return reply
      return reply.code(201).send(createApiResponse(await createCustomerImport(service, actor, body)))
    }))
  app.get('/api/v1/comms/customer-imports/:id', (request, reply) => act(request, reply, false, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    const query = parseInput(ProgressQuery, request.query, reply, 'query')
    if (!params || !query) return reply
    return createApiResponse(await readCustomerImport(service, actor, params.id, query.afterOrdinal, query.limit))
  }))
  app.post('/api/v1/comms/customer-imports/:id/preview', (request, reply) => act(request, reply, true, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(CommsCustomerImportSelectionSchema, request.body, reply)
    if (!params || !body) return reply
    return createApiResponse(await previewCustomerImport(service, actor, params.id, body))
  }))
  app.put('/api/v1/comms/customer-imports/:id/mapping', (request, reply) => act(request, reply, true, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(CommsCustomerImportMappingBodySchema, request.body, reply)
    if (!params || !body) return reply
    return createApiResponse(await mapCustomerImport(service, actor, params.id, body.mappings))
  }))
  app.get('/api/v1/comms/customer-imports/:id/people', (request, reply) => act(request, reply, false, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    const query = parseInput(PeopleQuery, request.query, reply, 'query')
    if (!params || !query) return reply
    return createApiResponse(CommsCustomerImportPeopleSchema.parse(
      await listCustomerImportPeople(service, actor, params.id, query.afterOrdinal, query.limit)))
  }))
  app.put('/api/v1/comms/customer-imports/:id/choice', (request, reply) => act(request, reply, true, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(CommsCustomerImportChoiceSchema, request.body, reply)
    if (!params || !body) return reply
    return createApiResponse(await chooseCustomerImportPeople(service, actor, params.id, body))
  }))
  const mutations = { suggest: previewCustomerImport, validate: validateCustomerImport,
    confirm: confirmCustomerImport, cancel: cancelCustomerImport,
    read: continueCustomerImportRead, prepare: prepareCustomerImport }
  for (const [action, operation] of Object.entries(mutations)) {
    app.post(`/api/v1/comms/customer-imports/:id/${action}`, (request, reply) => act(request, reply, true, async (actor) => {
      const params = parseInput(Id, request.params, reply, 'params')
      if (!params || !parseInput(Empty, request.body ?? {}, reply)) return reply
      return createApiResponse(await operation(service, actor, params.id))
    }))
  }
  app.post('/api/v1/comms/customer-imports/:id/execute-next-page', (request, reply) => act(request, reply, true, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(CommsCustomerImportExecuteSchema, request.body, reply)
    if (!params || !body) return reply
    return createApiResponse(await executeCustomerImportPage(service, actor, params.id, body.mappingHash))
  }))
  app.post('/api/v1/comms/customer-imports/:id/retry-row', (request, reply) => act(request, reply, true, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(CommsCustomerImportRetrySchema, request.body, reply)
    if (!params || !body) return reply
    return createApiResponse(await executeCustomerImportPage(service, actor, params.id, body.mappingHash, body.ordinal))
  }))
  app.get('/api/v1/comms/customer-imports/:id/issues.csv', (request, reply) => act(request, reply, false, async (actor) => {
    const params = parseInput(Id, request.params, reply, 'params')
    if (!params) return reply
    const csv = await exportCustomerImportIssues(service, actor, params.id)
    return reply.header('Content-Disposition', 'attachment; filename="client-import-issues.csv"')
      .header('Cache-Control', 'no-store').type('text/csv; charset=utf-8').send(csv)
  }))
}
