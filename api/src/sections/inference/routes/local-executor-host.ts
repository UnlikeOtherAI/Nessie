import { authorizeExecutorDaemonControlCall } from '@nessie/executor-manage'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseRequest } from '../../../platform/http.js'
import { sendExecutorError } from '../../../routes/executor-route-errors.js'
import {
  LocalInferenceExecutorHostBodySchema,
  LocalInferenceExecutorHostSchema,
} from '../contracts/local-inference.js'
import type { InferenceSectionDeps } from '../deps.js'

export type LocalInferenceExecutorHostDeps = Pick<InferenceSectionDeps, 'prisma'>

/**
 * Paired-executor local-inference host resolution route, mounted under `/api/v1/inference`.
 */
export const registerLocalInferenceExecutorHostRoute = (
  app: FastifyInstance,
  { prisma }: LocalInferenceExecutorHostDeps,
): void => {
  app.post(
    '/local/daemon/executor-host',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const parsed = parseRequest({ body: LocalInferenceExecutorHostBodySchema }, request, reply)
      if (!parsed) return reply
      const { body } = parsed

      try {
        const host = await authorizeExecutorDaemonControlCall(
          prisma,
          {
            connectionEpoch: body.connectionEpoch,
            executorId: body.executorId,
            observedAt: body.observedAt,
            payload: {
              connectionEpoch: body.connectionEpoch,
              executorId: body.executorId,
              observedAt: body.observedAt,
            },
            signature: body.signature,
            type: 'local_inference.host',
          },
          async (tx) => {
            const executor = await tx.executor.findUnique({
              where: { id: body.executorId },
              select: { id: true, organizationId: true, pairingOwnerUserId: true },
            })
            if (!executor) throw new Error('Authorized executor disappeared.')
            const existing = await tx.localInferenceHost.findUnique({
              where: { executorId: executor.id },
              select: {
                connectionEpoch: true,
                custodianUserId: true,
                id: true,
                organizationId: true,
                revokedAt: true,
              },
            })
            if (existing) {
              if (
                existing.revokedAt
                || existing.organizationId !== executor.organizationId
                || existing.custodianUserId !== executor.pairingOwnerUserId
              ) {
                throw new Error('Local inference host is unavailable.')
              }
              return {
                connectionEpoch: String(existing.connectionEpoch),
                hostId: existing.id,
                organizationId: existing.organizationId,
              }
            }
            const created = await tx.localInferenceHost.create({
              data: {
                custodianUserId: executor.pairingOwnerUserId,
                displayLabel: 'Paired executor',
                executorId: executor.id,
                organizationId: executor.organizationId,
                transport: 'executor',
              },
              select: { connectionEpoch: true, id: true, organizationId: true },
            })
            return {
              connectionEpoch: String(created.connectionEpoch),
              hostId: created.id,
              organizationId: created.organizationId,
            }
          },
        )
        return createApiResponse(LocalInferenceExecutorHostSchema.parse(host))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )
}
