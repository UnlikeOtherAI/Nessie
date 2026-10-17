import type { FastifyReply, FastifyRequest } from 'fastify'
import { MeResponseSchema } from '@nessie/schemas'
import { z } from 'zod'

import { LoginRequestSchema } from '../contracts/auth.js'
import { createApiResponse, parseApiResponse, sendApiError } from '../lib/api.js'
import { authenticateLocalPassword } from '../services/local-password-login.js'
import { RefreshTokenIssuanceError } from '../services/refresh-token-issuance.js'
import { buildMeResponse } from '../services/auth.js'
import type { IssueRefreshCookie } from './auth-shared.js'
import type { RouteDeps } from './types.js'

type LocalLoginDeps = Pick<RouteDeps,
  | 'buildLocalSession'
  | 'config'
  | 'fileService'
  | 'ledgerIdentity'
  | 'prisma'
  | 'sharedModelClient'
>

/** Deliver the local password path after the route's shared admission checks. */
export const handleLocalPasswordLogin = async (
  request: FastifyRequest,
  reply: FastifyReply,
  body: z.infer<typeof LoginRequestSchema>,
  deps: LocalLoginDeps,
  issueRefreshCookie: IssueRefreshCookie,
) => {
  const localLogin = await authenticateLocalPassword(body, {
    buildLocalSession: deps.buildLocalSession,
    config: deps.config,
    fileService: deps.fileService,
    ledgerIdentity: deps.ledgerIdentity,
    modelClient: deps.sharedModelClient,
    onBootstrapError: (error) => request.log.error({ err: error }, 'global_agent_bootstrap_failed'),
    prisma: deps.prisma,
    userAgent: request.headers['user-agent'] ?? null,
  })
  if (localLogin.kind === 'refused') {
    const status = localLogin.code === 'PASSWORD_REQUIRED' ? 400
      : localLogin.code === 'PASSWORD_AUTH_DISABLED' ? 403 : 401
    sendApiError(reply, status, localLogin.code, localLogin.message, localLogin.path)
    return reply
  }
  try {
    await issueRefreshCookie(request, reply, {
      userId: localLogin.user.id,
      organizationId: localLogin.claims.org,
      sessionId: localLogin.session.sessionId,
      providerId: localLogin.claims.providerId,
      providerType: localLogin.claims.providerType,
      expectedPasswordHash: localLogin.user.passwordHash,
    })
  } catch (error) {
    if (error instanceof RefreshTokenIssuanceError) {
      sendApiError(reply, 401, 'INVALID_CREDENTIALS', 'Invalid email or password')
      return reply
    }
    throw error
  }
  return createApiResponse({
    token: localLogin.session.token,
    me: parseApiResponse(MeResponseSchema,
      await buildMeResponse(deps.prisma, localLogin.user, localLogin.claims, deps.config)),
  })
}
