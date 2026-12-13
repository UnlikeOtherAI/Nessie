import type { FastifyInstance } from 'fastify'
import { createT3FiniteReadGateway } from '@nessie/executor-manage'
import { decodeExecutorT3ToolInput, executorT3ToolOperations,
  type ExecutorT3ToolRequest } from '@nessie/schemas/t3-session'
import { T3FiniteReadBodySchema, T3FiniteReadParamsSchema, T3FiniteReadResultSchema }
  from '@nessie/schemas/t3-session/finite-read'
import { createApiResponse, parseInput, parseOutput, sendApiError } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { requestRecord } from '../lib/request-input.js'
import type { RouteDeps } from './types.js'

/** UI/WebMCP human ingress. The constructor selects the trusted UI admission
 * branch; neither payload nor query can select an actor, origin or tool grant.
 * MCP uses its separate actor constructor over the same canonical broker.
 */
export function registerT3FiniteReadRoutes(app: FastifyInstance, deps: RouteDeps): void {
  app.post('/api/v1/executors/:executorId/t3/finite-reads', { bodyLimit: 131_072 }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!actor.tenant.teamId) {
      return sendApiError(reply, 403, 'T3_TOOL_SELECTED_TEAM_REQUIRED', 'Select a team before reading sessions.')
    }
    const params = parseInput(T3FiniteReadParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(T3FiniteReadBodySchema, request.body, reply)
    if (!body) return reply
    if (Object.keys(requestRecord.parse(request.query)).length) {
      return sendApiError(reply, 400, 'T3_FINITE_READ_INPUT_INVALID', 'Session read queries are not supported.')
    }
    const operation = executorT3ToolOperations().find(candidate => candidate.method === body.method
      && candidate.kind === 'finite' && candidate.receipt === 'none')
    if (!operation) return sendApiError(reply, 503, 'T3_OPERATION_UNBOUND', 'Session read is unavailable.')
    let decoded: ExecutorT3ToolRequest
    try {
      decoded = decodeExecutorT3ToolInput(operation, { executorId: params.executorId,
        environmentId: body.environmentId, input: body.input })
    } catch {
      return sendApiError(reply, 400, 'T3_FINITE_READ_INPUT_INVALID', 'Invalid session read input.')
    }
    const gateway = createT3FiniteReadGateway({ prisma: deps.prisma, humanAuthority: deps.humanAuthority,
      encryptionKeyRing: deps.encryptionKeyRing, publicOrigin: resolvePublicOrigin(request, deps.config) })
    const controller = new AbortController()
    const abort = () => { controller.abort() }
    request.raw.once('aborted', abort)
    reply.raw.once('close', abort)
    if (request.raw.aborted || reply.raw.destroyed) abort()
    try {
      const result = await gateway.execute(actor, operation, decoded, { signal: controller.signal })
      controller.signal.throwIfAborted()
      return createApiResponse(parseOutput(T3FiniteReadResultSchema, result))
    } finally {
      request.raw.off('aborted', abort)
      reply.raw.off('close', abort)
    }
  })
}
