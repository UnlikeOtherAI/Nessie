import { createHash } from 'node:crypto'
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
import { issueSiteAgentSessionHandoff, readSiteAgentSessionHandoff } from '../services/site-agent-session-handoff.js'
import { findSiteAgentInstallation, resolveSiteAgentHostOrigin } from '../services/site-agent-surface.js'
import { resolveUoaLocalSessionContext } from '../services/uoa-session-context.js'
import { loadSessionUserById } from '../services/users.js'
import { resolveUoaRoleClaims } from '../services/uoa-roles.js'
import { resolveExternalTeamSelection } from '../services/identity-display.js'
import { buildMeResponse } from '../services/auth.js'
import { rateLimitFor } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import type { IssueRefreshCookie } from './auth-shared.js'
import type { RouteDeps } from './types.js'

const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const codeDigest = (token: string) => createHash('sha256').update('nessie:debug-login:v1:').update(token).digest('hex')
const siteAgent = z.object({ installationId: z.string().uuid(), hostOrigin: z.string().url() }).strict()
const issueSchema = z.object({ previousToken: code.optional(), siteAgent: siteAgent.optional() }).strict()
const adminIssueSchema = z.object({ previousToken: code.optional() }).strict()
const redeemSchema = z.object({ token: z.string().min(43).max(4096), siteAgent: siteAgent.optional() }).strict()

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
  const issue = async (request: FastifyRequest, reply: FastifyReply, mode: 'site-agent' | 'admin') => {
    if (!(await guard(request, reply))) return reply
    const source = request.authenticatedState ?? await deps.authenticateRequest(request, reply)
    if (!source) return reply
    let previousToken: string | undefined
    let siteAgentInput: z.infer<typeof siteAgent> | undefined
    if (mode === 'admin') {
      const body = parseInput(adminIssueSchema, request.body, reply)
      if (!body) return reply
      previousToken = body.previousToken
    } else {
      const body = parseInput(issueSchema, request.body, reply)
      if (!body) return reply
      if (!body.siteAgent) {
        return sendApiError(reply, 403, 'SITE_AGENT_CONTEXT_INVALID', 'This website registration is unavailable.')
      }
      previousToken = body.previousToken
      siteAgentInput = body.siteAgent
    }
    const rawToken = readRefreshCookie(request)
    const record = rawToken ? await deps.prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(rawToken) }, select: refreshTokenSelect,
    }) : null
    if (source.claims.providerType !== 'uoa' || !source.claims.uoaIdentity || !record
      || record.frameSession || record.userId !== source.claims.sub || record.sessionId !== source.claims.sid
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
      const installation = siteAgentInput ? await findSiteAgentInstallation(deps.prisma,
        { publicId: siteAgentInput.installationId }) : null
      if (siteAgentInput && (!installation
        || !resolveSiteAgentHostOrigin(deps, installation, siteAgentInput.hostOrigin))) {
        return sendApiError(reply, 403, 'SITE_AGENT_CONTEXT_INVALID', 'This website registration is unavailable.')
      }
      const issuedAt = Date.now()
      const grant = await upstream.issue({ configUrl: prepared.credential.configUrl,
        refreshToken: prepared.refreshToken, previousToken })
      const url = process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN
        ?? request.headers.origin
      if (!url || !['http:', 'https:'].includes(new URL(url).protocol)) {
        throw new Error('A public app URL is required')
      }
      // A receiving device may use a different hostname. Preserve the issuing
      // config without putting a URL in the code or accepting one from the device.
      if (!siteAgentInput) await deps.prisma.debugLoginRoute.create({ data: {
        codeDigest: codeDigest(grant.token), configUrl: prepared.credential.configUrl,
        expiresAt: new Date(issuedAt + grant.expiresIn * 1000),
      } })
      const token = siteAgentInput ? issueSiteAgentSessionHandoff({ ...siteAgentInput,
        subject: prepared.expectedIdentity.subject, organizationId: prepared.expectedIdentity.organizationId,
        teamId: prepared.expectedIdentity.teamId, code: grant.token, configUrl: prepared.credential.configUrl,
      }, deps.authSecret) : grant.token
      return createApiResponse({ token, expiresIn: siteAgentInput ? 60 : grant.expiresIn, url: new URL(url).origin })
    } catch {
      return siteAgentInput
        ? sendApiError(reply, 503, 'SITE_AGENT_SESSION_UNAVAILABLE', 'Chat could not reconnect. Please retry.')
        : sendApiError(reply, 403, 'LOGIN_CODE_UNAVAILABLE',
          'A login code could not be created. Sign in again and retry.')
    }
  }
  app.post('/api/auth/debug-login/issue', (request, reply) => issue(request, reply, 'site-agent'))
  app.post('/api/auth/debug-login/admin-issue', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !await deps.requireSuperAdmin(actor, reply)) return reply
    return issue(request, reply, 'admin')
  })
  app.post('/api/auth/debug-login/redeem', { config: { public: true } }, async (request, reply) => {
    if (!(await guard(request, reply))) return reply
    const body = parseInput(redeemSchema, request.body, reply)
    if (!body) return reply
    let stage = 'handoff'
    try {
      if (body.siteAgent && request.headers.origin !== deps.siteAgentFrameOrigin) {
        return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the protected site agent frame.')
      }
      const handoff = body.siteAgent ? readSiteAgentSessionHandoff(body.token, body.siteAgent, deps.authSecret) : null
      if (body.siteAgent) {
        const installation = handoff && await findSiteAgentInstallation(deps.prisma,
          { publicId: handoff.installationId })
        if (!installation || !handoff || !resolveSiteAgentHostOrigin(deps, installation, handoff.hostOrigin)) {
          return sendApiError(reply, 403, 'SITE_AGENT_CONTEXT_INVALID', 'The website context expired.')
        }
      } else if (!code.safeParse(body.token).success) {
        return sendApiError(reply, 401, 'LOGIN_CODE_INVALID', 'This login code is invalid.')
      }
      stage = 'configuration'
      const route = handoff ? null : await deps.prisma.debugLoginRoute.findUnique({
        where: { codeDigest: codeDigest(body.token) }, select: { configUrl: true, expiresAt: true },
      })
      if (route && route.expiresAt.getTime() <= Date.now()) throw new Error('Login code expired')
      stage = 'upstream'
      // UOA enforces one-time use and revocation. An unscoped code issued
      // directly by UOA uses the configured public app entry point.
      const exchange = await upstream.redeem(handoff?.code ?? body.token, handoff?.configUrl ?? route?.configUrl)
      const identity = exchange.identity
      const selected = resolveExternalTeamSelection(identity.team)
      const uoaIdentity = { subject: identity.externalSubject,
        organizationId: selected.organizationId!, teamId: selected.teamId!, tokenVersion: identity.uoaTokenVersion,
        assuranceCredentialId: identity.assuranceCredentialId }
      if (handoff && (identity.externalSubject !== handoff.subject
        || selected.organizationId !== handoff.organizationId || selected.teamId !== handoff.teamId)) {
        return sendApiError(reply, 403, 'SITE_AGENT_CONTEXT_INVALID', 'The selected team changed. Reconnect chat.')
      }
      stage = 'assurance'
      await persistUoaExchangeAssurance(deps.prisma, exchange, deps.encryptionKeyRing)
      stage = 'binding'
      const link = await deps.prisma.productAccountLink.findFirst({
        where: { productSlug: 'nessie', status: 'linked', uoaSub: identity.externalSubject,
          organization: { externalOrgId: uoaIdentity.organizationId } }, select: { userId: true },
      })
      if (!link) throw new Error('Missing existing subject binding')
      const roles = resolveUoaRoleClaims(identity.team, uoaIdentity.teamId)
      if (!roles.orgRole || !roles.teamRole) throw new Error('Current UOA roles are required')
      const authority = { assuranceResolver: deps.uoaAssuranceResolver }
      stage = 'context'
      const context = await upstream.resolveContext(deps.prisma,
        { identity: uoaIdentity, userId: link.userId }, authority)
      const user = await upstream.loadUser(deps.prisma, link.userId)
      if (!user) throw new Error('Missing subject')
      stage = 'session'
      const session = await deps.buildSessionForUser({ userId: user.id,
        organizationId: context.organizationId, projectId: context.projectId,
        teamId: context.teamId, roles: [roles.orgRole], providerId: 'uoa', providerType: 'uoa', uoaIdentity })
      stage = 'profile'
      const me = MeResponseSchema.parse(
        await upstream.buildMe(deps.prisma, user, session.claims, deps.config, authority))
      stage = 'refresh'
      const refresh = await issueRefreshCookie(request, reply, { ...(handoff ? { frameSession: true } : {}),
        userId: user.id, organizationId: context.organizationId,
        sessionId: session.sessionId, providerId: 'uoa', providerType: 'uoa',
        uoaSession: { exchange, identity: uoaIdentity } })
      return createApiResponse({ token: session.token, ...(refresh ?? {}), me })
    } catch {
      request.log.warn({ event: 'login_code_redemption_failed', stage, embedded: Boolean(body.siteAgent) },
        'Login code redemption failed')
      return sendApiError(reply, 401, 'LOGIN_CODE_INVALID', 'This login code expired, was renewed, or was already used.')
    }
  })
}
