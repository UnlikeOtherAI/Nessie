import { authorizeExecutorDaemonControlCall } from '@nessie/executor-manage'
import { ExecutorChatgptDelegationChallengeRequestSchema, ExecutorChatgptDelegationConfirmSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { consumeExecutorPersonalChallenge, issueExecutorPersonalChallenge } from '../services/executor-personal-delegation.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

/** Machine attestation is limited to a server-built, one-use authority, followed by companion key proof. */
export const registerExecutorPersonalDelegationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/local-inference/daemon/personal-challenge', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorChatgptDelegationChallengeRequestSchema, request.body, reply)
    if (!body) return reply
    if (deps.config.mode === 'hosted') {
      return sendApiError(reply, 403, 'CHATGPT_DEPLOYMENT_UNAVAILABLE', 'ChatGPT is unavailable here.')
    }
    const origin = new URL(body.serverOrigin)
    // The key-signed API origin must be the actual endpoint, not an arbitrary tenant or browser return URL.
    if (origin.origin !== body.serverOrigin || origin.host !== request.host
      || origin.protocol !== `${request.protocol}:`) {
      return sendApiError(reply, 403, 'CHATGPT_ORIGIN_INVALID', 'The paired server origin does not match.')
    }
    const { signature, ...payload } = body
    try {
      const result = await authorizeExecutorDaemonControlCall(deps.prisma, { ...body, payload,
        signature, type: 'chatgpt.challenge' }, (tx) => issueExecutorPersonalChallenge(tx, deps.config, body))
      return createApiResponse(result)
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      return sendApiError(reply, 403, 'CHATGPT_AUTHORITY_UNAVAILABLE',
        'The owner or selected team no longer authorizes this connection.')
    }
  })
  app.post('/api/local-inference/daemon/personal-delegation', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorChatgptDelegationConfirmSchema, request.body, reply)
    if (!body) return reply
    if (deps.config.mode === 'hosted') {
      return sendApiError(reply, 403, 'CHATGPT_DEPLOYMENT_UNAVAILABLE', 'ChatGPT is unavailable here.')
    }
    const { signature, ...payload } = body
    try {
      const result = await authorizeExecutorDaemonControlCall(deps.prisma, { ...body, payload,
        signature, type: 'chatgpt.delegate' }, (tx) => consumeExecutorPersonalChallenge(tx, deps.config, body))
      return createApiResponse(result)
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      return sendApiError(reply, 403, 'CHATGPT_AUTHORITY_UNAVAILABLE', 'The account authority could not be verified.')
    }
  })
}
