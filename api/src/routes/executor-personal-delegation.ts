import { personalChatgptDeploymentAvailable, personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import { authorizeExecutorDaemonControlCall, verifyExecutorDaemonSignature } from '@nessie/executor-manage'
import { ExecutorChatgptDelegationChallengeRequestSchema, ExecutorChatgptDelegationConfirmSchema,
  ExecutorChatgptDisconnectSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { consumeExecutorPersonalChallenge, disconnectExecutorPersonalProfile,
  issueExecutorPersonalChallenge, prepareExecutorPersonalChallengeAuthority } from '../services/executor-personal-delegation.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

/** Machine attestation is limited to a server-built, one-use authority, followed by companion key proof. */
export const registerExecutorPersonalDelegationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/local-inference/daemon/personal-disconnect', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorChatgptDisconnectSchema, request.body, reply)
    if (!body) return reply
    const { signature, ...payload } = body
    try {
      const expectedServerOrigin = resolvePublicOrigin(request, deps.config)
      const result = await authorizeExecutorDaemonControlCall(deps.prisma, { ...body, payload,
        signature, type: 'chatgpt.disconnect' }, tx => disconnectExecutorPersonalProfile(tx, deps.config, {
          ...body, expectedServerOrigin,
        }))
      return createApiResponse(result)
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      return sendApiError(reply, 403, 'CHATGPT_DISCONNECT_UNAVAILABLE', 'The local profile could not be disconnected.')
    }
  })
  app.post('/api/local-inference/daemon/personal-challenge', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorChatgptDelegationChallengeRequestSchema, request.body, reply)
    if (!body) return reply
    if (!personalChatgptDeploymentAvailable(deps.config)) {
      return sendApiError(reply, 403, 'CHATGPT_DEPLOYMENT_UNAVAILABLE', 'ChatGPT is unavailable here.')
    }
    const { signature, ...payload } = body
    try {
      const serverOrigin = resolvePublicOrigin(request, deps.config)
      const executor = await deps.prisma.executor.findUnique({ where: { id: body.executorId },
        select: { machinePublicKey: true } })
      if (!executor?.machinePublicKey || !verifyExecutorDaemonSignature(executor.machinePublicKey, 'chatgpt.challenge', payload, signature)) {
        throw new Error('CHATGPT_KEY_PROOF_INVALID')
      }
      const prepared = await prepareExecutorPersonalChallengeAuthority(deps.prisma, deps.config, body,
        { humanAuthority: deps.humanAuthority })
      const result = await authorizeExecutorDaemonControlCall(deps.prisma, { ...body, payload,
        signature, type: 'chatgpt.challenge' }, (tx) => issueExecutorPersonalChallenge(tx, deps.config, {
          ...body, expectedServerOrigin: serverOrigin,
        }, { prepared }))
      return createApiResponse(result)
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      if (personalInferenceAuthorityIsUnavailable(error)) {
        return sendApiError(reply, 503, 'PERSONAL_INFERENCE_AUTHORITY_UNAVAILABLE',
          'Account authority is temporarily unavailable. Try again shortly.')
      }
      return sendApiError(reply, 403, 'CHATGPT_AUTHORITY_UNAVAILABLE',
        'The owner or selected team no longer authorizes this connection.')
    }
  })
  app.post('/api/local-inference/daemon/personal-delegation', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorChatgptDelegationConfirmSchema, request.body, reply)
    if (!body) return reply
    if (!personalChatgptDeploymentAvailable(deps.config)) {
      return sendApiError(reply, 403, 'CHATGPT_DEPLOYMENT_UNAVAILABLE', 'ChatGPT is unavailable here.')
    }
    const { signature, ...payload } = body
    try {
      const serverOrigin = resolvePublicOrigin(request, deps.config)
      const executor = await deps.prisma.executor.findUnique({ where: { id: body.executorId },
        select: { machinePublicKey: true } })
      if (!executor?.machinePublicKey || !verifyExecutorDaemonSignature(executor.machinePublicKey, 'chatgpt.delegate', payload, signature)) {
        throw new Error('CHATGPT_KEY_PROOF_INVALID')
      }
      const prepared = await prepareExecutorPersonalChallengeAuthority(deps.prisma, deps.config, body,
        { humanAuthority: deps.humanAuthority })
      const result = await authorizeExecutorDaemonControlCall(deps.prisma, { ...body, payload,
        signature, type: 'chatgpt.delegate' }, (tx) => consumeExecutorPersonalChallenge(tx, deps.config, {
          ...body, expectedServerOrigin: serverOrigin,
        }, { prepared }))
      return createApiResponse(result)
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      if (personalInferenceAuthorityIsUnavailable(error)) {
        return sendApiError(reply, 503, 'PERSONAL_INFERENCE_AUTHORITY_UNAVAILABLE',
          'Account authority is temporarily unavailable. Try again shortly.')
      }
      return sendApiError(reply, 403, 'CHATGPT_AUTHORITY_UNAVAILABLE', 'The account authority could not be verified.')
    }
  })
}
