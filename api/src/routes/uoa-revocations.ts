import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { parseUoaRevocationKeys, receiveUoaRevocation, UoaRevocationConflictError,
  verifyUoaRevocationDelivery } from '@nessie/runtime'
import type { RequestWithRawBody } from '../lib/server-context.js'
import { sendApiError } from '../lib/api.js'

/** Machine-only signed intake. UOA setup and enablement stay in UOA. */
export const registerUoaRevocationRoutes = (
  app: FastifyInstance,
  deps: { prisma: PrismaClient; realtimeHub?: { publishUoaChange(organizationId: string | null): Promise<void> } },
  env: NodeJS.ProcessEnv = process.env,
): void => {
  const audience = env.UOA_DOMAIN?.trim()
  const keys = parseUoaRevocationKeys(env.UOA_REVOCATION_KEYS)
  app.post('/api/auth/uoa/revocations', { config: { public: true }, bodyLimit: 65_536 }, async (request, reply) => {
    const rawBody = (request as RequestWithRawBody).rawBody
    if (!audience || !keys.size || !rawBody) {
      return sendApiError(reply, 401, 'UOA_REVOCATION_INVALID', 'Invalid revocation delivery')
    }
    const verified = verifyUoaRevocationDelivery({ rawBody, audience, keys,
      keyId: request.headers['x-uoa-revocation-key-id'],
      timestamp: request.headers['x-uoa-revocation-timestamp'], signature: request.headers['x-uoa-revocation-signature'] })
    if (!verified.ok) return sendApiError(reply, 401, 'UOA_REVOCATION_INVALID', 'Invalid revocation delivery')
    try { await receiveUoaRevocation(deps.prisma, audience, verified.event) }
    catch (error) {
      if (error instanceof UoaRevocationConflictError) {
        return sendApiError(reply, 409, 'UOA_REVOCATION_CONFLICT', 'Revocation delivery conflicts with an existing receipt')
      }
      throw error
    }
    // The receipt is the record; this only stops other processes reusing a held decision.
    await deps.realtimeHub?.publishUoaChange(verified.event.org_id ?? null).catch(() => undefined)
    return reply.code(202).send({ ok: true, version: 1, event_id: verified.event.id })
  })
}
