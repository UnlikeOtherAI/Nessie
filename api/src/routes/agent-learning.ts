import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { LearningEndpoints, type AdmissionAuthority } from '@remember-ninja/learning'
import { createRememberLearningClient, RememberAuthorityError } from '@nessie/memory'
import { LearningConfigurationBodySchema, LearningConfigurationQuerySchema,
  LearningEditBodySchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readLearningConfiguration, writeLearningConfiguration, checkLearningConnection, LearningConfigurationError } from '../services/learning-configuration.js'
import { assertLearningDocumentWrite, reviseLearningDocument } from '../services/learning-document.js'
import type { RouteDeps } from './types.js'

const agentParams = z.object({ agentId: z.string().uuid() }).strict()
const operationParams = agentParams.extend({ operation: z.enum(['discover', 'inventory', 'materialise', 'forget', 'suspend']) }).strict()
const error = (reply: Parameters<typeof sendApiError>[0], failure: unknown) => {
  if (failure instanceof LearningConfigurationError) {
    return sendApiError(reply, failure.status, failure.code, failure.code)
  }
  const status = (failure as { status?: number })?.status
  const code = failure instanceof RememberAuthorityError ? failure.code : (failure as { code?: string })?.code
  return sendApiError(reply, typeof status === 'number' && status >= 400 && status <= 599 ? status : 503,
    code ?? 'MEMORY_UNAVAILABLE', 'Memory is unavailable. Check its connection and access, then try again.')
}

/** Canonical Remember bytes are proxied, never copied into a second editable page. */
export const registerAgentLearningRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/agents/:agentId/learning/check-connection', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(agentParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    if (!(await deps.isAgentAccessibleToActor(actor, params.agentId))) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    try { return createApiResponse(await checkLearningConnection(deps.prisma, actor, params.agentId)) }
    catch (failure) { return error(reply, failure) }
  })
  app.get('/api/agents/:agentId/learning/configuration', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(agentParams, request.params, reply, 'params')
    const query = parseInput(LearningConfigurationQuerySchema, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    if (!(await deps.isAgentAccessibleToActor(actor, params.agentId))) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    try { return createApiResponse(await readLearningConfiguration(deps.prisma,
      actor, params.agentId, query.scope, query.teamId ?? null)) }
    catch (failure) { return error(reply, failure) }
  })
  app.put('/api/agents/:agentId/learning/configuration', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(agentParams, request.params, reply, 'params')
    const body = parseInput(LearningConfigurationBodySchema, request.body, reply)
    if (!actor || !params || !body) return reply
    if (!(await deps.isAgentAccessibleToActor(actor, params.agentId))) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    try { return createApiResponse(await writeLearningConfiguration(deps.prisma, actor, params.agentId, body)) }
    catch (failure) { return error(reply, failure) }
  })
  app.post('/api/agents/:agentId/learning/edit', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(agentParams, request.params, reply, 'params')
    const body = parseInput(LearningEditBodySchema, request.body, reply)
    if (!actor || !params || !body) return reply
    if (!(await deps.isAgentAccessibleToActor(actor, params.agentId))) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    try { return createApiResponse(await reviseLearningDocument(deps.prisma, actor, params.agentId, body)) }
    catch (failure) { return error(reply, failure) }
  })
  app.post('/api/agents/:agentId/learning/:operation', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(operationParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    if (!(await deps.isAgentAccessibleToActor(actor, params.agentId))) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    const parsed = LearningEndpoints[params.operation].input.safeParse(request.body)
    if (!parsed.success) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid memory request')
    try {
      let client = createRememberLearningClient({ prisma: deps.prisma }, { actorContext: actor,
        agentId: params.agentId, runId: null, destinationId: `knowledge:${params.agentId}` })
      if (params.operation === 'forget') {
        const value = LearningEndpoints.forget.input.parse(parsed.data)
        const inventory = await client.call('inventory', { recordId: value.recordId, limit: 1 })
        const owned = inventory.records[0]
        if (!owned || owned.recordId !== value.recordId) return sendApiError(reply, 403, 'MEMORY_WRITE_DENIED', 'Memory write denied')
        assertLearningDocumentWrite(actor, owned)
        client = createRememberLearningClient({ prisma: deps.prisma }, { actorContext: actor, agentId: params.agentId,
          runId: null, destinationId: `knowledge:${params.agentId}`, cohort: owned.cohort, forgetAuthorized: true })
      }
      if (params.operation === 'suspend') {
        const value = LearningEndpoints.suspend.input.parse(parsed.data)
        // Writes name the exact version the person inspected; no caller flag grants scope.
        const revisionId = value.revisionId
        if (typeof revisionId !== 'string') return sendApiError(reply, 400, 'MEMORY_VERSION_REQUIRED', 'Select a memory version first')
        const loaded = await client.call('materialise', { revisionId, mode: 'inspection', maxTokens: 1_000_000 })
        if (loaded.status !== 'materialised') return sendApiError(reply, 409, 'MEMORY_VERSION_UNAVAILABLE', 'Memory version unavailable')
        assertLearningDocumentWrite(actor, loaded.revision)
        const admission: AdmissionAuthority = { markdownHash: loaded.revision.canonicalHash, role: loaded.revision.role,
          support: loaded.revision.support, explicitSubjectInstruction: false, risk: loaded.revision.risk,
          mayEdit: true, mayActivate: false, approvalRef: null }
        client = createRememberLearningClient({ prisma: deps.prisma }, { actorContext: actor, agentId: params.agentId,
          runId: null, destinationId: `knowledge:${params.agentId}`, admission })
      }
      return createApiResponse(await client.call(params.operation, parsed.data as never))
    } catch (failure) { return error(reply, failure) }
  })
}
