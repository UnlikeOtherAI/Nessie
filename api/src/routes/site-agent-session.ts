import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { hashRefreshToken } from '../services/refresh-token-crypto.js'
import { revokeUserSession } from '../services/refresh-session-management.js'
import { uoaFamilyLogout } from '../services/uoa-family-logout.js'
import { rateLimitFor } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

const End = z.object({ frameRefreshToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict()

/** Possession retires only this frame's independent refresh family; the host family is never involved. */
export const registerSiteAgentSessionEndRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/auth/site-agent/end', { config: { public: true } }, async (request, reply) => {
    if (request.headers.origin !== deps.siteAgentFrameOrigin) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the protected site agent frame.')
    }
    if (!(await guardAuthRequest(deps.rateLimiter, rateLimitFor(deps.config, 'refreshIp'), request, reply))) {
      return reply
    }
    const body = parseInput(End, request.body, reply)
    if (!body) return reply
    reply.header('Cache-Control', 'no-store')
    const record = await deps.prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(body.frameRefreshToken) },
      select: { frameSession: true, sessionId: true, userId: true },
    })
    if (record?.frameSession) {
      await revokeUserSession(deps.prisma, record.userId, record.sessionId,
        uoaFamilyLogout(deps.encryptionKeyRing))
      deps.invalidateSessionRevocationCache?.(record.sessionId)
      await deps.realtimeHub?.publishSessionRevocation(record.sessionId).catch(() => undefined)
    }
    return createApiResponse({ ended: true })
  })
}
