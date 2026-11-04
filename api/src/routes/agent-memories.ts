import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { createRememberClient, loadRememberConnection, RememberRequestError } from '@nessie/memory'
import { createUoaDelegatedIdentityService } from '@nessie/runtime'
import {
  AgentMemoryEditBodySchema,
  AgentMemoryListQuerySchema,
  AgentMemorySettingsBodySchema,
  RememberSourceAuthorizationRequestSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  AgentMemoryError,
  checkMemoryConnection,
  editAgentMemory,
  forgetAgentMemory,
  listAgentMemories,
  memoryConnectionStatus,
  readAgentMemory,
  readAgentMemorySettings,
  writeAgentMemorySettings,
  type AgentMemoriesDeps,
} from '../services/agent-memories.js'
import {
  createRememberKeyResolver,
  decideMemorySources,
  MemorySourceAuthorityError,
  signMemorySourceDecision,
  verifyRememberSourceRequest,
  type MemorySourceAuthorityDeps,
  type RememberKeyResolver,
} from '../services/memory-source-authority.js'
import type { RouteDeps } from './types.js'
import { setAgentMemoryReliable } from '../services/agent-memory-reliability.js'

/**
 * The Memories view and the memory service connection
 * (docs/standards/agent-memories.md). Every route reads or changes memories
 * as the signed-in person, inside their selected team; the internal
 * source-authorize route answers the memory service's source check.
 */

export type AgentMemoryRouteDeps = Pick<RouteDeps, 'isAgentAccessibleToActor' | 'requireActorContext' | 'humanAuthority'> & {
  memories: AgentMemoriesDeps
  /** Remember's signing keys for the callback proof; defaults to its published JWKS. */
  rememberKeys?: RememberKeyResolver
  sourceAuthority?: Partial<MemorySourceAuthorityDeps>
}

const agentParams = z.object({ agentId: z.string().uuid() }).strict()
const revisionParams = agentParams.extend({ revisionId: z.string().min(1).max(512) }).strict()

const FAILURE_STATUS = {
  delegation_missing: 502,
  identity_required: 409,
  not_configured: 409,
  refused: 502,
  unavailable: 503,
} as const

const FAILURE_MESSAGE = {
  delegation_missing: 'The memory service has not been granted to this Nessie in UnlikeOtherAI yet.',
  identity_required: 'Sign in with UnlikeOtherAI in this team to use memories.',
  not_configured: 'The memory service is not set up on this Nessie.',
  refused: 'The memory service refused the request.',
  unavailable: 'The memory service did not answer. Try again shortly.',
} as const

const sendFailure = (reply: FastifyReply, failure: unknown) => {
  if (failure instanceof AgentMemoryError) return sendApiError(reply, failure.status, failure.code, failure.message)
  if (failure instanceof RememberRequestError) {
    return sendApiError(reply, FAILURE_STATUS[failure.failure], `MEMORY_${failure.failure.toUpperCase()}`,
      FAILURE_MESSAGE[failure.failure], undefined, { failure: failure.failure })
  }
  throw failure
}

/** The memory service connection as this process's environment configures it, built once. */
export const createAgentMemoriesDeps = (deps: Pick<RouteDeps, 'prisma' | 'realtimeHub' | 'uoaAssuranceResolver'>): AgentMemoriesDeps => {
  const connection = loadRememberConnection()
  return {
    client: connection
      ? createRememberClient({
        connection,
        delegation: createUoaDelegatedIdentityService({ prisma: deps.prisma,
          settings: { ...connection.signing, assuranceResolver: deps.uoaAssuranceResolver } }),
      })
      : null,
    connection,
    pool: deps.realtimeHub.pool,
    prisma: deps.prisma,
  }
}

export const registerAgentMemoryRoutes = (app: FastifyInstance, deps: AgentMemoryRouteDeps): void => {
  const { memories } = deps

  const withAgent = async (
    request: { params: unknown },
    reply: FastifyReply,
    params: typeof agentParams | typeof revisionParams,
  ): Promise<{ actor: AuthorizedActionContext; agentId: string; revisionId?: string } | null> => {
    const actor = deps.requireActorContext(request as never, reply)
    const parsed = parseInput(params, request.params, reply, 'params')
    if (!actor || !parsed) return null
    if (!(await deps.isAgentAccessibleToActor(actor, parsed.agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return null
    }
    return { actor, ...parsed }
  }

  app.get('/api/memory/connection', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    return createApiResponse(memoryConnectionStatus(memories, actor))
  })

  app.post('/api/memory/connection/check', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    return createApiResponse(await checkMemoryConnection(memories, actor))
  })

  app.get('/api/agents/:agentId/memory', async (request, reply) => {
    const scope = await withAgent(request, reply, agentParams)
    if (!scope) return reply
    try { return createApiResponse(await readAgentMemorySettings(memories, scope.actor, scope.agentId)) }
    catch (failure) { return sendFailure(reply, failure) }
  })

  app.put('/api/agents/:agentId/memory', async (request, reply) => {
    const scope = await withAgent(request, reply, agentParams)
    const body = scope ? parseInput(AgentMemorySettingsBodySchema, request.body, reply) : null
    if (!scope || !body) return reply
    try { return createApiResponse(await writeAgentMemorySettings(memories, scope.actor, scope.agentId, body.enabled)) }
    catch (failure) { return sendFailure(reply, failure) }
  })

  app.get('/api/agents/:agentId/memories', async (request, reply) => {
    const scope = await withAgent(request, reply, agentParams)
    const query = scope ? parseInput(AgentMemoryListQuerySchema, request.query, reply, 'query') : null
    if (!scope || !query) return reply
    let offset = query.offset
    if (query.cursor) {
      const value = Number(query.cursor.replace(/^memory-offset:/, ''))
      if (!query.cursor.startsWith('memory-offset:') || !Number.isInteger(value) || value < 0 || value > 100_000) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid memory cursor', 'query')
      }
      offset = value
    }
    try {
      const page = await listAgentMemories(memories, scope.actor, scope.agentId, { ...query, offset })
      return createApiResponse(page, { hasMore: page.nextOffset !== null,
        nextCursor: page.nextOffset === null ? null : `memory-offset:${page.nextOffset}`, prevCursor: null })
    }
    catch (failure) { return sendFailure(reply, failure) }
  })

  app.get('/api/agents/:agentId/memories/:revisionId', async (request, reply) => {
    const scope = await withAgent(request, reply, revisionParams)
    if (!scope?.revisionId) return reply
    try { return createApiResponse(await readAgentMemory(memories, scope.actor, scope.agentId, scope.revisionId)) }
    catch (failure) { return sendFailure(reply, failure) }
  })

  app.post('/api/agents/:agentId/memories/:revisionId/revisions', async (request, reply) => {
    const scope = await withAgent(request, reply, revisionParams)
    const body = scope ? parseInput(AgentMemoryEditBodySchema, request.body, reply) : null
    if (!scope?.revisionId || !body) return reply
    try {
      return createApiResponse(await editAgentMemory(memories, scope.actor, scope.agentId, scope.revisionId, body))
    } catch (failure) { return sendFailure(reply, failure) }
  })

  app.post('/api/agents/:agentId/memories/:revisionId/forget', async (request, reply) => {
    const scope = await withAgent(request, reply, revisionParams)
    if (!scope?.revisionId) return reply
    try { return createApiResponse(await forgetAgentMemory(memories, scope.actor, scope.agentId, scope.revisionId)) }
    catch (failure) { return sendFailure(reply, failure) }
  })

  app.put('/api/agents/:agentId/memories/:revisionId/reliable', async (request, reply) => {
    const scope = await withAgent(request, reply, revisionParams)
    const body = scope ? parseInput(z.object({ reliable: z.boolean() }).strict(), request.body, reply) : null
    if (!scope?.revisionId || !body) return reply
    try { return createApiResponse(await setAgentMemoryReliable(memories, scope.actor,
      scope.agentId, scope.revisionId, body.reliable)) }
    catch (failure) { return sendFailure(reply, failure) }
  })

  // Remember's callback. Public to the session middleware only: it carries
  // its own proof, Remember's signature over this exact request.
  let keys = deps.rememberKeys
  app.post('/api/internal/remember/source-authorize', { bodyLimit: 2 * 1024 * 1024, config: { public: true } },
    async (request, reply) => {
      const connection = memories.connection
      if (!connection) return reply.code(503).send({ error: 'source_authority_unavailable' })
      const parsed = RememberSourceAuthorizationRequestSchema.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_source_request' })
      try {
        keys ??= createRememberKeyResolver(connection.origin)
        await verifyRememberSourceRequest(request.headers['x-remember-source-request'], parsed.data, {
          connection, now: memories.now, resolveKey: keys,
        })
        const decision = await decideMemorySources({
          connection, humanAuthority: deps.humanAuthority, now: memories.now,
          pool: memories.pool, prisma: memories.prisma, ...deps.sourceAuthority,
        }, parsed.data)
        return reply.send({ decisionToken: signMemorySourceDecision(connection, decision, memories.now) })
      } catch (failure) {
        const status = failure instanceof MemorySourceAuthorityError ? failure.status : 503
        if (!(failure instanceof MemorySourceAuthorityError)) request.log.error({ err: failure },
          'memory source check failed')
        return reply.code(status).send({ error: status === 403 ? 'source_authority_denied' : 'source_authority_unavailable' })
      }
    })
}
