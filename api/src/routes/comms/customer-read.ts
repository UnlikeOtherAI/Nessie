import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  CommsCustomerDirectoryPageSchema, CommsCustomerSummarySchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { loadCommsConversationAccess } from '../../services/comms/access.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import { CustomerProviderError } from '../../services/comms/customer-provider.js'
import {
  customerViewer, resolveCustomerProvider, type DeepCrmConnection,
} from '../../services/comms/customer-provider-resolution.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail.js'

const ListQuery = z.object({
  teamId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
  query: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
}).strict()

const CustomerParams = z.object({
  provider: z.enum(['deepcrm', 'hubspot']),
  teamId: z.string().min(1),
  recordId: z.string().min(1).max(200),
})

const CreateBody = z.object({
  teamId: z.string().uuid(),
  displayName: z.string().trim().min(1).max(200),
  email: z.string().email().optional(),
}).strict()

export const sendCustomerProviderError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof CustomerProviderError)) return false
  const status = error.code === 'UNAUTHORIZED' ? 403
    : error.code === 'UNAVAILABLE' ? 503 : 502
  sendApiError(reply, status, `CRM_${error.code}`, error.message)
  return true
}

/** This instance's DeepCRM endpoint and the caller identity built at startup. */
export const deepCrmConnectionFor = (deps: RouteDeps): DeepCrmConnection => ({
  mcpUrl: deps.config.integrations.deepCrmMcpUrl,
  identity: deps.deepCrmMcpIdentity ?? null,
})

export const registerCommsCustomerReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const secretResolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  const deepCrm = deepCrmConnectionFor(deps)
  const providerFor = (
    authority: Parameters<typeof resolveCustomerProvider>[0]['authority'],
    viewer: Parameters<typeof resolveCustomerProvider>[0]['viewer'],
  ) => resolveCustomerProvider({ authority, viewer, secretResolver, deepCrm })

  app.get('/api/comms/customers', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(ListQuery, request.query, reply, 'query')
    if (!query) return reply
    if (query.cursor && !query.teamId) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose a team to continue its customer page.')
    }
    const access = query.conversationId
      ? await loadCommsConversationAccess(deps.prisma, actor, query.conversationId) : null
    if (query.conversationId && !access) {
      return sendApiError(reply, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found')
    }
    const conversationTeamIds = access
      ? new Set(access.conversation.streams.map((row) => row.stream.endpoint.teamId)) : null
    const authorities = (await listVisibleCustomerAuthorities(deps.prisma, actor))
      .filter((authority) => (!query.teamId || authority.teamId === query.teamId)
        && (!conversationTeamIds || conversationTeamIds.has(authority.teamId)))
    const records = []
    const scopes = []
    for (const authority of authorities) {
      try {
        const provider = await providerFor(authority, customerViewer(actor, request.id))
        const page = await provider.list({
          ...(query.query ? { query: query.query } : {}),
          ...(query.cursor ? { cursor: query.cursor } : {}),
          limit: query.limit ?? 25,
        })
        records.push(...page.records)
        scopes.push({ teamId: authority.teamId, provider: authority.provider, status: 'ready', nextCursor: page.nextCursor })
      } catch (error) {
        if (!(error instanceof CustomerProviderError)) throw error
        scopes.push({ teamId: authority.teamId, provider: authority.provider, status: error.code, nextCursor: null })
      }
    }
    return createApiResponse(CommsCustomerDirectoryPageSchema.parse({
      records,
      scopes,
      nextCursor: query.teamId ? scopes[0]?.nextCursor ?? null : null,
    }))
  })

  app.get('/api/comms/customers/:provider/:teamId/:recordId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(CustomerParams, request.params, reply, 'params')
    if (!params) return reply
    const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor))
      .find((row) => row.provider === params.provider
        && (row.externalTeamId ?? row.teamId) === params.teamId)
    if (!authority) return sendApiError(reply, 404, 'CUSTOMER_NOT_FOUND', 'Customer not found')
    try {
      const provider = await providerFor(authority, customerViewer(actor, request.id))
      const customer = await provider.get(params.recordId)
      if (!customer) return sendApiError(reply, 404, 'CUSTOMER_NOT_FOUND', 'Customer not found')
      return createApiResponse(CommsCustomerSummarySchema.parse(customer))
    } catch (error) {
      if (sendCustomerProviderError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/comms/customers', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!deps.requireUserActor(actor, reply) || !requireMailMutationRequest(request, reply, deps)) return reply
    const body = parseInput(CreateBody, request.body, reply)
    if (!body) return reply
    const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor))
      .find((row) => row.teamId === body.teamId)
    if (!authority) return sendApiError(reply, 404, 'CRM_SCOPE_NOT_FOUND', 'CRM scope not found')
    try {
      const provider = await providerFor(authority, customerViewer(actor, request.id))
      const customer = await provider.create({ displayName: body.displayName, email: body.email })
      return reply.code(201).send(createApiResponse(CommsCustomerSummarySchema.parse(customer)))
    } catch (error) {
      if (sendCustomerProviderError(reply, error)) return reply
      throw error
    }
  })
}
