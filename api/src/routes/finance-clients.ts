import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { FinanceClientCapabilitiesSchema, FinanceClientSearchQuerySchema, FinanceClientResolveQuerySchema,
  FinanceClientPageSchema, FinanceClientResolutionSchema, FinanceClientNamespaceTransitionSchema,
  FinanceClientNamespaceSchema, FinanceClientCreateAdmissionQuerySchema, FinanceClientCreateAdmissionSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createFinanceClientService } from '../services/finance-clients/service.js'
import { financeClientFailure } from '../services/finance-clients/errors.js'
import { deepCrmConnectionFor } from '../services/comms/customer-provider-resolution.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const EmptyQuery = z.object({}).strict()
const BASE = '/api/finance/clients'

export const financeClientServiceFor = (deps: RouteDeps) => createFinanceClientService({
  prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
  secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
  deepCrm: deepCrmConnectionFor(deps),
})

/** CRM reads only; the namespace transition is installation reference metadata, never a provider write. */
export const registerFinanceClientRoutes = (app: FastifyInstance, deps: RouteDeps,
  service = financeClientServiceFor(deps)) => {
  const actorFor = async (request: FastifyRequest, reply: FastifyReply, mutation = false) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply) || !await deps.requireSuperAdmin(actor, reply)
      || (mutation && !requireMailMutationRequest(request, reply, deps))) return null
    return actor
  }
  const answer = async (reply: FastifyReply, action: () => Promise<unknown>) => {
    reply.header('Cache-Control', 'private, no-store')
    try { return createApiResponse(await action()) }
    catch (error) {
      const failure = financeClientFailure(error)
      return sendApiError(reply, failure.status, failure.code, failure.code, undefined,
        { state: failure.state, ...(failure.namespaceId ? { namespaceId: failure.namespaceId } : {}) })
    }
  }
  app.get(`${BASE}/capabilities`, async (request, reply) => {
    const actor = await actorFor(request, reply)
    if (!actor || !parseInput(EmptyQuery, request.query, reply, 'query')) return reply
    return answer(reply, async () => {
      const result = await service.capabilities(actor)
      if (!await deps.requireSuperAdmin(actor, reply)) return undefined
      return FinanceClientCapabilitiesSchema.parse(result)
    })
  })
  app.get(`${BASE}/create-admission`, async (request, reply) => {
    const actor = await actorFor(request, reply)
    if (!actor) return reply
    const query = parseInput(FinanceClientCreateAdmissionQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    return answer(reply, async () => {
      const result = await service.createAdmission(actor, query)
      if (!await deps.requireSuperAdmin(actor, reply)) return undefined
      return FinanceClientCreateAdmissionSchema.parse(result)
    })
  })
  app.get(BASE, async (request, reply) => {
    const actor = await actorFor(request, reply)
    if (!actor) return reply
    const query = parseInput(FinanceClientSearchQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    return answer(reply, async () => {
      const result = await service.search(actor, query)
      if (!await deps.requireSuperAdmin(actor, reply)) return undefined
      return FinanceClientPageSchema.parse(result)
    })
  })
  app.get(`${BASE}/resolve`, async (request, reply) => {
    const actor = await actorFor(request, reply)
    if (!actor) return reply
    const reference = parseInput(FinanceClientResolveQuerySchema, request.query, reply, 'query')
    if (!reference) return reply
    return answer(reply, async () => {
      const result = await service.resolve(actor, reference)
      if (!await deps.requireSuperAdmin(actor, reply)) return undefined
      return FinanceClientResolutionSchema.parse(result)
    })
  })
  // Deliberate machine-only operator doorway for deployment/recovery, not a second CRM settings UI.
  app.post(`${BASE}/namespace-transition`, async (request, reply) => {
    const actor = await actorFor(request, reply, true)
    if (!actor || !parseInput(EmptyQuery, request.query, reply, 'query')) return reply
    const input = parseInput(FinanceClientNamespaceTransitionSchema, request.body, reply)
    if (!input) return reply
    return answer(reply, async () => FinanceClientNamespaceSchema.parse(
      await service.transitionNamespace(actor, input)))
  })
}
