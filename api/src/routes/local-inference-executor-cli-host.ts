import { authorizeExecutorDaemonControlCall, EXECUTOR_ERROR_CODES, ExecutorError } from '@nessie/executor-manage'
import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { LOCAL_CLI_ENGINES, LocalCliHostRequestSchema, LocalCliHostResponseSchema,
  type LocalCliHostRequest, type LocalCliHostResponse } from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

/** A revoked or drifted host: never a 404, which the computer reads as "Nessie doesn't offer this yet". */
class LocalCliHostUnavailableError extends Error {
  override readonly name = 'LocalCliHostUnavailableError'
}

/**
 * Offers or withdraws one engine connection on the calling executor
 * (executor docs/local-cli-engines.md §1). The executor's own pairing fixes
 * the organisation and custodian; the body names only which engine and
 * account, so nothing here can borrow another person's computer.
 */
export const registerLocalCliHost = async (
  tx: Prisma.TransactionClient, body: LocalCliHostRequest, now = new Date(),
): Promise<LocalCliHostResponse> => {
  const executor = await tx.executor.findUnique({
    where: { id: body.executorId },
    select: { id: true, organizationId: true, pairingOwnerUserId: true },
  })
  if (!executor) throw new Error('Authorized executor disappeared.')
  // Two registrations of one engine connection cannot both create its host.
  const key = `local-inference-cli-host:${executor.id}:${body.engine}:${body.profileId ?? 'default'}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`
  const existing = await tx.localInferenceHost.findFirst({
    where: { executorId: executor.id, role: 'local_cli', cliEngine: body.engine, cliProfileId: body.profileId },
    select: { connectionEpoch: true, custodianUserId: true, id: true, organizationId: true, revokedAt: true,
      cliWithdrawnAt: true },
  })
  const observedAt = new Date(body.observedAt)
  if (!body.available) {
    // A withdrawal of nothing, or of a revoked host, has nothing left to fence.
    if (existing && !existing.revokedAt) {
      const withdrawnAt = existing.cliWithdrawnAt && existing.cliWithdrawnAt > observedAt
        ? existing.cliWithdrawnAt
        : Number.isNaN(observedAt.getTime()) ? now : observedAt
      await tx.localInferenceHost.update({
        where: { id: existing.id },
        data: {
          cliWithdrawnReason: body.reason ?? null, cliWithdrawnAt: withdrawnAt,
          // The old epoch's socket is refused from here on (claim, accept, heartbeat).
          ...(existing.cliWithdrawnAt ? {} : { connectionEpoch: { increment: 1 }, lastSeenAt: null }),
        },
      })
      if (!existing.cliWithdrawnAt) await tx.localInferenceHostSequence.deleteMany({ where: { hostId: existing.id } })
    }
    return { withdrawn: true }
  }
  if (existing) {
    // Custody cannot drift, and a revoked host stays revoked until the owner
    // pairs the computer again (the same rule as the local-weights host).
    if (existing.revokedAt || existing.organizationId !== executor.organizationId
      || existing.custodianUserId !== executor.pairingOwnerUserId) {
      throw new LocalCliHostUnavailableError('This engine connection was disconnected from Nessie.')
    }
    if (existing.cliWithdrawnAt) {
      // Refuse replayed `{ available: true }` requests observed at or before withdrawal.
      if (!Number.isNaN(observedAt.getTime()) && observedAt <= existing.cliWithdrawnAt) {
        throw new ExecutorError(EXECUTOR_ERROR_CODES.HEARTBEAT_STALE, 'Stale engine registration rejected.')
      }
      await tx.localInferenceHost.update({ where: { id: existing.id },
        data: { cliWithdrawnReason: null, cliWithdrawnAt: null } })
    }
    return { connectionEpoch: String(existing.connectionEpoch), hostId: existing.id,
      organizationId: existing.organizationId }
  }
  const created = await tx.localInferenceHost.create({
    data: {
      cliEngine: body.engine, cliProfileId: body.profileId, custodianUserId: executor.pairingOwnerUserId,
      displayLabel: LOCAL_CLI_ENGINES[body.engine].label, executorId: executor.id,
      organizationId: executor.organizationId, role: 'local_cli', transport: 'executor',
    },
    select: { connectionEpoch: true, id: true, organizationId: true },
  })
  return { connectionEpoch: String(created.connectionEpoch), hostId: created.id,
    organizationId: created.organizationId }
}

export const registerLocalInferenceExecutorCliHostRoute = (app: FastifyInstance, { prisma }: RouteDeps): void => {
  app.post('/api/local-inference/daemon/executor-cli-host', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(LocalCliHostRequestSchema, request.body, reply)
    if (!body) return reply
    // Every field but the signature is signed, `profileId: null` included.
    const { signature, ...payload } = body
    try {
      const answer = await authorizeExecutorDaemonControlCall(prisma, {
        connectionEpoch: body.connectionEpoch, executorId: body.executorId, observedAt: body.observedAt,
        payload, signature, type: 'local_inference.cli_host',
      }, (tx) => registerLocalCliHost(tx, body))
      return createApiResponse(LocalCliHostResponseSchema.parse(answer))
    } catch (error) {
      if (error instanceof LocalCliHostUnavailableError) {
        sendApiError(reply, 409, 'LOCAL_HOST_UNAVAILABLE', error.message)
        return reply
      }
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
