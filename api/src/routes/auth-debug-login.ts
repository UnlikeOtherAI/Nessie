import { persistUoaExchangeAssurance } from '../services/uoa-assurance.js'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { MeResponseSchema } from '@nessie/schemas'
import { parseInput, createApiResponse, sendApiError } from '../lib/api.js'
import { readRefreshCookie } from '../lib/refresh-cookie.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { hashRefreshToken } from '../services/refresh-token-crypto.js'
import { refreshTokenSelect } from '../services/refresh-token-family.js'
import { prepareUoaRefresh } from '../services/refresh-token-uoa.js'
import { issueUoaDebugLogin, redeemUoaDebugLogin } from '../services/uoa-debug-login.js'
import { resolveUoaLocalSessionContext } from '../services/uoa-session-context.js'
import { loadSessionUserById } from '../services/users.js'
import { resolveUoaRoleClaims } from '../services/uoa-roles.js'
import { resolveExternalTeamSelection } from '../services/identity-display.js'
import { buildMeResponse } from '../services/auth.js'
import { guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import type { IssueRefreshCookie } from './auth-shared.js'
import type { RouteDeps } from './types.js'

const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const issueSchema = z.object({ previousToken: code.optional() }).strict()
const redeemSchema = z.object({ token: code }).strict()

export const registerAuthDebugLoginRoutes = (
  app: FastifyInstance, deps: RouteDeps, issueRefreshCookie: IssueRefreshCookie,
  upstream = { issue: issueUoaDebugLogin, redeem: redeemUoaDebugLogin,
    prepare: prepareUoaRefresh, resolveContext: resolveUoaLocalSessionContext,
    loadUser: loadSessionUserById, buildMe: buildMeResponse },
): void => {
  const guard = async (request: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    const origin = request.headers.origin
    if (origin && !isOriginAllowed({ allowedOrigins: deps.allowedCorsOrigins,
      mode: deps.config.mode, origin, teamHostBaseDomain: deps.teamHostBaseDomain })) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return false
    }
    reply.header('Cache-Control', 'no-store')
    return guardAuthRequest(deps.rateLimiter, rateLimitFor(deps.config, 'loginIp'), request, reply)
  }
  app.post('/api/auth/debug-login/issue', async (request, reply) => {
    if (!(await guard(request, reply))) return reply
    const source = await deps.authenticateRequest(request, reply)
    if (!source) return reply
    const body = parseInput(issueSchema, request.body, reply)
    if (!body) return reply
    const rawToken = readRefreshCookie(request)
    const record = rawToken ? await deps.prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(rawToken) }, select: refreshTokenSelect,
    }) : null
    if (source.claims.providerType !== 'uoa' || !source.claims.uoaIdentity || !record
      || record.userId !== source.claims.sub || record.sessionId !== source.claims.sid
      || record.revokedAt || record.expiresAt.getTime() <= Date.now()) {
      return sendApiError(reply, 403, 'UOA_SIGN_IN_REQUIRED', 'Sign in with UnlikeOtherAI to create a login code.')
    }
    try {
      const prepared = await upstream.prepare(deps.prisma, {
        encryption: deps.encryptionKeyRing, now: new Date(), presented: record,
      })
      if (prepared.expectedIdentity.subject !== source.claims.uoaIdentity.subject
        || prepared.expectedIdentity.teamId !== source.claims.uoaIdentity.teamId
        || prepared.expectedIdentity.organizationId !== source.claims.uoaIdentity.organizationId
        || prepared.expectedIdentity.tokenVersion !== source.claims.uoaIdentity.tokenVersion) {
        return sendApiError(reply, 403, 'SESSION_CHANGED', 'Sign in again to create a login code.')
      }
      const grant = await upstream.issue({ configUrl: prepared.credential.configUrl,
        refreshToken: prepared.refreshToken, previousToken: body.previousToken })
      const url = process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN
        ?? request.headers.origin
      if (!url || !['http:', 'https:'].includes(new URL(url).protocol)) {
        throw new Error('A public app URL is required')
      }
      return createApiResponse({ token: grant.token, expiresIn: grant.expiresIn, url: new URL(url).origin })
    } catch {
      return sendApiError(reply, 403, 'LOGIN_CODE_UNAVAILABLE', 'A login code could not be created. Sign in again and retry.')
    }
  })
  app.post('/api/auth/debug-login/redeem', { config: { public: true } }, async (request, reply) => {
    if (!(await guard(request, reply))) return reply
    const body = parseInput(redeemSchema, request.body, reply)
    if (!body) return reply
    try {
      const exchange = await upstream.redeem(body.token)
      await persistUoaExchangeAssurance(deps.prisma, exchange, deps.encryptionKeyRing)
      const identity = exchange.identity
      const selected = resolveExternalTeamSelection(identity.team)
      const uoaIdentity = { subject: identity.externalSubject,
        organizationId: selected.organizationId!, teamId: selected.teamId!,
        tokenVersion: identity.uoaTokenVersion, assuranceCredentialId: identity.assuranceCredentialId }
      const link = await deps.prisma.productAccountLink.findFirst({
        where: { productSlug: 'nessie', status: 'linked', uoaSub: identity.externalSubject,
          organization: { externalOrgId: uoaIdentity.organizationId } }, select: { userId: true },
      })
      if (!link) throw new Error('Missing existing subject binding')
      const roles = resolveUoaRoleClaims(identity.team, uoaIdentity.teamId)
      if (!roles.orgRole || !roles.teamRole) throw new Error('Current UOA roles are required')
      const context = await upstream.resolveContext(deps.prisma, { identity: uoaIdentity, userId: link.userId })
      const user = await upstream.loadUser(deps.prisma, link.userId)
      if (!user) throw new Error('Missing subject')
      const session = await deps.buildSessionForUser({ userId: user.id,
        organizationId: context.organizationId, projectId: context.projectId,
        teamId: context.teamId, roles: [roles.orgRole], providerId: 'uoa', providerType: 'uoa', uoaIdentity })
      await issueRefreshCookie(request, reply, { userId: user.id, organizationId: context.organizationId,
        sessionId: session.sessionId, providerId: 'uoa', providerType: 'uoa',
        uoaSession: { exchange, identity: uoaIdentity } })
      return createApiResponse({ token: session.token,
        me: MeResponseSchema.parse(await upstream.buildMe(deps.prisma, user, session.claims, deps.config)) })
    } catch {
      return sendApiError(reply, 401, 'LOGIN_CODE_INVALID', 'This login code expired, was renewed, or was already used.')
    }
  })
}
