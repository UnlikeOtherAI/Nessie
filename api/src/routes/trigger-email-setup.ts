import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ClientsEmailTriggerSourceSchema, EmailTriggerSetupOptionsSchema,
  EmailTriggerSetupResultSchema, EmailTriggerSetupSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { configureEmailTrigger, EmailTriggerSetupError, CommsEndpointAgentError,
  readClientsEmailTriggerSources, readEmailTriggerSetupOptions, TriggerConfigRefusalError } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import { accountViewer } from '../services/accounts/account-viewer.js'

const Params = z.object({ agentId: z.string().uuid() }).strict()
const handleSetupError = (reply: FastifyReply, error: unknown): boolean => {
  // A refused field ("post it here" with no thread, or a thread that is not a conversation) is the caller's to fix.
  if (error instanceof TriggerConfigRefusalError) {
    sendApiError(reply, 400, error.code, error.message, error.refusals[0]?.path, { refusals: error.refusals })
    return true
  }
  if (!(error instanceof EmailTriggerSetupError || error instanceof CommsEndpointAgentError)) return false
  sendApiError(reply, error.status, error.code, error.message)
  return true
}

/** The common builder and requester tools share the writer; HTTP never receives a sending grant. */
export const registerEmailTriggerSetupRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const person = (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const missing = (reply: FastifyReply) => {
    sendApiError(reply, 404, 'EMAIL_TRIGGER_UNAVAILABLE', 'This email setup is not available in your selected team.')
    return reply
  }
  app.get('/api/v1/workflows/agents/:agentId/email-trigger-options', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    try {
      const options = await readEmailTriggerSetupOptions(
        deps.prisma, accountViewer(actor, deps), params.agentId, actor, undefined, deps,
      )
      return options ? createApiResponse(EmailTriggerSetupOptionsSchema.parse(options)) : missing(reply)
    } catch (error) {
      if (handleSetupError(reply, error)) return reply
      throw error
    }
  })
  app.get('/api/v1/workflows/agents/:agentId/trigger-sources', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    try {
      const viewer = accountViewer(actor, deps)
      if (!await readEmailTriggerSetupOptions(deps.prisma, viewer, params.agentId, actor)) return missing(reply)
      const sources = await readClientsEmailTriggerSources(deps.prisma, viewer, params.agentId, actor)
      return createApiResponse(ClientsEmailTriggerSourceSchema.array().parse(sources))
    } catch (error) {
      if (handleSetupError(reply, error)) return reply
      throw error
    }
  })
  app.post('/api/v1/workflows/agents/:agentId/email-trigger', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(EmailTriggerSetupSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const result = await configureEmailTrigger({ prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
        realtime: deps.realtimeHub }, accountViewer(actor, deps), actor, params.agentId, body)
      return createApiResponse(EmailTriggerSetupResultSchema.parse(result))
    } catch (error) {
      if (handleSetupError(reply, error)) return reply
      throw error
    }
  })
}
