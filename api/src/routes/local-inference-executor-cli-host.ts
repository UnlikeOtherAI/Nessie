import { authorizeExecutorDaemonControlCall } from '@nessie/executor-manage'
import { LocalCliHostRequestSchema, LocalCliHostResponseSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { LocalCliHostRevokedError, registerLocalCliEngineHost } from '../services/local-cli-engine-hosts.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

/**
 * Claude Code or Codex on a paired computer, offered or withdrawn by the
 * computer's owner (executor/docs/local-cli-engines.md → "Register"). Signed
 * with the machine key over every field but the signature, and authorized
 * exactly as `/api/local-inference/daemon/executor-host`: live connection
 * epoch, signature, freshness. After registration the host speaks the
 * unchanged local-inference protocol.
 */
export const registerLocalInferenceExecutorCliHostRoute = (
  app: FastifyInstance,
  { prisma }: RouteDeps,
): void => {
  app.post('/api/local-inference/daemon/executor-cli-host', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(LocalCliHostRequestSchema, request.body, reply)
    if (!body) return reply
    const { signature, ...payload } = body
    try {
      const answer = await authorizeExecutorDaemonControlCall(prisma, {
        connectionEpoch: body.connectionEpoch, executorId: body.executorId, observedAt: body.observedAt,
        payload, signature, type: 'local_inference.cli_host',
      }, (tx) => registerLocalCliEngineHost(tx, {
        executorId: body.executorId, engine: body.engine, profileId: body.profileId, available: body.available,
        ...(body.reason ? { reason: body.reason } : {}),
      }))
      return createApiResponse(LocalCliHostResponseSchema.parse(answer))
    } catch (error) {
      if (error instanceof LocalCliHostRevokedError) {
        sendApiError(reply, 409, 'LOCAL_HOST_REVOKED', error.message)
        return reply
      }
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
