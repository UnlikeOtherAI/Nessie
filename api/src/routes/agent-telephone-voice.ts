import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { AgentTelephoneVoiceError, createAgentTelephoneVoice, TelephoneVoiceAgentId,
  TelephoneVoiceInput } from '../services/voice/telephony/agent-telephone-voice.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ agentId: TelephoneVoiceAgentId }).strict()

const respond = async (reply: FastifyReply, run: () => Promise<unknown>) => {
  try { return createApiResponse(await run()) } catch (error) {
    if (error instanceof AgentTelephoneVoiceError) return sendApiError(reply, error.status, error.code, error.message)
    throw error
  }
}

/** The Settings tab owns telephone speech; ordinary text model selection stays independent. */
export const registerAgentTelephoneVoiceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const voice = createAgentTelephoneVoice(deps)
  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  app.get('/api/v1/agents/voice/telephone/models', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    return respond(reply, () => voice.models(actor))
  })
  app.get('/api/v1/agents/:agentId/telephone-voice', async (request, reply) => {
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    const actor = actorFor(request, reply)
    if (!actor) return reply
    return respond(reply, () => voice.get(actor, params.agentId))
  })
  app.put('/api/v1/agents/:agentId/telephone-voice', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(TelephoneVoiceInput, request.body, reply)
    if (!params || !body) return reply
    const actor = actorFor(request, reply)
    if (!actor) return reply
    return respond(reply, () => voice.set(actor, params.agentId, body))
  })
}
