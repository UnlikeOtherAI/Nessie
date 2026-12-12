import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { issueSessionToken } from '../../src/auth/session.js'
import { createApiResponse, sendApiError } from '../../src/lib/api.js'
import { requireSuperAdmin } from '../../src/lib/super-admin.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { isAuthSessionRevoked, recordAuthSession } from '../../src/services/auth-session-registry.js'
import { issueRefreshToken } from '../../src/services/refresh-token-issuance.js'
import { createRequestAdmission, getAuthorizationToken } from '../../src/services/request-admission.js'
import type { createFinanceClientFixture } from '../finance-clients-fixture.js'

type Fixture = Awaited<ReturnType<typeof createFinanceClientFixture>>
export const journeyLifetime = 2 * 60 * 60

/** A real signed person session for the fixture's superuser, admitted the way a browser's would be. */
export const issueJourneySession = async (f: Fixture, options: {
  secret?: string; userId?: string; human?: Fixture['human']; admission?: HumanAuthorityAdmission
} = {}) => {
  const secret = options.secret ?? randomBytes(32).toString('hex')
  const user = await f.prisma.user.findUniqueOrThrow({ where: { id: options.userId ?? f.state.actor.actor.actorId } })
  const human = options.human ?? f.human
  const identity = human.identity
  const session = await issueSessionToken({ sub: user.id, org: f.org.id, proj: f.team.projectId!,
    team: f.team.id, providerId: 'finance-journey', providerType: 'uoa', roles: ['member'],
    tv: user.tokenVersion, uoaIdentity: identity }, secret, journeyLifetime)
  await recordAuthSession(f.prisma, { sessionId: session.sessionId, userId: user.id })
  await issueRefreshToken(f.prisma, { userId: user.id, organizationId: f.org.id,
    providerId: session.claims.providerId, providerType: 'uoa', sessionId: session.sessionId,
    ttlSeconds: journeyLifetime, encryption: human.encryption, uoaSession: {
      configUrl: human.configUrl, identity, assurance: human.proof,
      refreshToken: randomBytes(32).toString('hex'),
      refreshTokenExpiresAt: new Date(session.expiresAt),
    } })
  const authenticate = createRequestAdmission({ authSecret: secret, prisma: f.prisma,
    getAuthorizationToken, isSessionRevokedById: id => isAuthSessionRevoked(f.prisma, id),
    humanAuthority: options.admission ?? human.admission })
  return { secret, session, authenticate }
}

/** Register the browser doorway and shell reads for an already-issued fixture session. */
export function registerFinanceJourneyBrowser(app: FastifyInstance, f: Fixture,
  session: Awaited<ReturnType<typeof issueSessionToken>>, port: string | number | undefined,
  employeeSession?: Awaited<ReturnType<typeof issueSessionToken>>,
  repeatSession?: Awaited<ReturnType<typeof issueSessionToken>>) {
  const fixtureHost = '127.0.0.1:' + port
  const canStart = (request: FastifyRequest) => request.ip === '127.0.0.1'
    && request.headers.host === fixtureHost
    && ['none', 'same-origin'].includes(String(request.headers['sec-fetch-site']))
  const browserDoorway = (path: string, selected: typeof session) => app.get(path, { config: { public: true } },
    (request, reply) => {
      if (!canStart(request)) return reply.code(404).send()
      const token = JSON.stringify(selected.token)
      const mode = JSON.stringify(JSON.stringify({ mode: 'imported', token: selected.token }))
      return reply.header('Cache-Control', 'no-store')
        .header('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'none'")
        .header('X-Content-Type-Options', 'nosniff').type('text/html').send(
          `<!doctype html><meta charset="utf-8"><title>Finance fixture</title><script>
            localStorage.setItem('nessie.admin.token', ${token});
            localStorage.setItem('nessie.admin.token-mode', ${mode});
            location.replace('/finance');
          </script>`)
    })
  browserDoorway('/api/finance-journey/start', session)
  if (employeeSession) browserDoorway('/api/finance-journey/employee', employeeSession)
  if (repeatSession) browserDoorway('/api/finance-journey/employee-repeat', repeatSession)
  // The Vite entry point mounts the real shell; these thin shell readbacks only describe its synthetic sign-in.
  app.get('/api/auth/me', async (request, reply) => {
    const actor = request.actorContext
    if (!actor) return sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
    const current = await f.prisma.user.findUniqueOrThrow({ where: { id: actor.actor.actorId } })
    const employee = employeeSession?.claims.sub === current.id
    const signedIn = repeatSession && repeatSession.sessionId === actor.actionContext.sessionId ? repeatSession
      : employee && employeeSession ? employeeSession : session
    return createApiResponse({
      auth: { autoRedirectToSso: false, providerId: session.claims.providerId, providerType: 'uoa' },
      context: { bootstrapMode: false, channelId: null, organizationId: f.org.id,
        projectId: f.team.projectId, teamId: f.team.id },
      session: { issuedAt: new Date(signedIn.claims.iat * 1_000).toISOString(), sessionId: signedIn.sessionId },
      user: { id: current.id, superAdmin: current.superAdmin, displayName: employee ? 'Finance test employee' : 'Finance test operator',
        email: employee ? 'employee@finance.fixture.invalid' : 'operator@finance.fixture.invalid', roleIds: actor.actor.roles,
        preferences: { language: process.env.FINANCE_JOURNEY_LANGUAGE ?? 'en-GB' } },
    })
  })
  app.get('/api/auth/providers', { config: { public: true } }, () => createApiResponse([]))
  app.get('/api/v1/identity/themes', () => createApiResponse({ themes: [], organizationDefault: null, teamDefault: null,
    effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false }))
  app.get('/api/v1/identity/organizations/current', () => createApiResponse(null))
  app.get('/api/health', () => createApiResponse({ ok: true }))

}

/** Admit all Finance requests through the normal bearer, session registry and signed UOA decision. */
export const installJourneySession = async (app: FastifyInstance, f: Fixture, allowedCorsOrigins: Set<string>,
  employee: { userId: string; human: Fixture['human'] }, repeatHuman?: Fixture['human']) => {
  const { secret, session, authenticate } = await issueJourneySession(f)

  const employeeSession = await issueJourneySession(f, { ...employee, secret })
  const repeat = repeatHuman
    ? await issueJourneySession(f, { userId: employee.userId, human: repeatHuman, secret }) : undefined
  registerFinanceJourneyBrowser(app, f, session, process.env.NESSIE_API_PORT, employeeSession.session, repeat?.session)

  app.addHook('preHandler', async (request, reply) => {
    if (request.routeOptions.config.public === true
      || request.url === '/api/health' || request.url === '/api/finance-journey/start') return
    const token = getAuthorizationToken(request)
    const admit = token === employeeSession.session.token ? employeeSession.authenticate
      : repeat && token === repeat.session.token ? repeat.authenticate : authenticate
    if (!await admit(request, reply)) return
    request.authenticatedWith = 'session'
    if (request.url.startsWith('/api/v1/tasks') && !['GET', 'HEAD'].includes(request.method)) {
      return reply.code(405).send()
    }
  })

  return {
    prisma: f.prisma, authSecret: secret, encryptionKeyRing: f.serviceDeps.encryptionKeyRing,
    allowedCorsOrigins,
    config: { mode: 'hosted', integrations: { deepCrmMcpUrl: f.serviceDeps.deepCrm.mcpUrl } },
    requireActorContext(request: FastifyRequest, reply: FastifyReply) {
      if (request.actorContext) return request.actorContext
      sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return null
    },
    requireUserActor(actor: NonNullable<FastifyRequest['actorContext']>, reply: FastifyReply) {
      if (actor.actor.actorType === 'user') return true
      sendApiError(reply, 403, 'FORBIDDEN', 'User actor required')
      return false
    },
    requireSuperAdmin: requireSuperAdmin.bind(null, f.prisma),
    parseHeaderValue: (value?: string) => value?.trim() || undefined,
    isJsonContentType: (request: FastifyRequest) => /^(application\/json)(;|$)/i
      .test(String(request.headers['content-type'] ?? '')),
  } as Pick<RouteDeps, 'prisma' | 'authSecret' | 'encryptionKeyRing' | 'allowedCorsOrigins' | 'config' | 'requireActorContext'
    | 'requireUserActor' | 'requireSuperAdmin' | 'parseHeaderValue' | 'isJsonContentType'>
}
