import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { register } from 'node:module'
import test, { beforeEach, type TestContext } from 'node:test'
import Fastify, { type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import type { RouteDeps } from '../src/routes/types.js'
import { issueSessionToken, verifySessionToken } from '../src/auth/session.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createActorContextFromClaims } from '../src/services/auth.js'
import { createSessionIssuers } from '../src/services/session-issuers.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { uoaEnv, withUoaEnv } from './uoa-auth.fixture.js'

// Agent provisioning is outside this route-authority regression. Keep the real
// route, session mint, membership readers, original custody and profile readers.
const bootstrapUrl = new URL('../src/services/system-agents-bootstrap.js', import.meta.url).href
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && new URL(specifier, context.parentURL).href === ${JSON.stringify(bootstrapUrl)}) {
    return { shortCircuit: true, url: 'data:text/javascript,export const attemptSystemAgentsBootstrap = async () => {}' }
  }
  return nextResolve(specifier, context)
}`)}`, import.meta.url)
const { registerAuthSecurityRoutes } = await import('../src/routes/auth-security.js')

beforeEach(mockPinnedFetch)
const databaseTest = process.env.DATABASE_URL ? test : test.skip
const secret = 'context-switch-route-fixture'

const fixture = async (t: TestContext, bound: boolean) => {
  const db = new PrismaClient()
  const app = Fastify()
  const organization = await db.organization.create({ data: bound ? { externalOrgId: randomUUID() } : {} })
  const user = await db.user.create({ data: bound ? { uoaSub: randomUUID() }
    : { email: `${randomUUID()}@example.test`, displayName: 'Local fixture' } })
  t.after(async () => {
    await app.close()
    await db.uoaAssuranceCredential.deleteMany({ where: { subject: user.uoaSub ?? user.id } })
    await db.organization.delete({ where: { id: organization.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  })
  const project = await db.project.create({ data: { organizationId: organization.id, name: 'Route fixture' } })
  const team = await db.team.create({ data: { projectId: project.id,
    ...(bound ? { externalOrgId: organization.externalOrgId, externalTeamId: randomUUID() } : {}) } })
  await db.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  if (!bound) {
    await db.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'admin' } })
    await db.projectMember.create({ data: { projectId: project.id, userId: user.id } })
    await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  }
  const proofId = randomUUID()
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 7, assuranceCredentialId: proofId }
  const reference = `original-${randomUUID()}`
  const encryption = toEncryptionKeyRing(secret)
  if (bound) await db.uoaAssuranceCredential.create({ data: {
    id: proofId, assuranceId: randomUUID(), clientDomain: uoaEnv.UOA_DOMAIN,
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(encryption, 'uoa.assurance', reference),
  } })
  const resolver = createUoaAssuranceResolver(db, encryption)
  let status = 200
  let authorizations = 0
  t.mock.method(globalThis, 'fetch', async (input: URL, init?: RequestInit) => {
    assert.equal(bound, true, 'Local switches must not contact UOA')
    assert.equal(new URL(String(input)).pathname, '/org/me')
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')!
    assert.equal(JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()).assurance_ref, reference)
    if (status !== 200) return new Response('{}', { status })
    return Response.json({ self_identity: { subject: identity.subject, email: 'current@example.test',
      display_name: 'Canonical person', avatar_image_url: null }, org: {
      org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'admin' },
      team_directory: [{ orgId: identity.organizationId, teamId: identity.teamId,
        name: 'Fixture team', orgName: 'Fixture organisation' }],
    } })
  })
  const authorize: typeof authorizeUoaRequest = (org, original) => {
    authorizations++
    assert.deepEqual(original, identity, 'The route must retain the presenting session proof')
    return authorizeUoaRequest(org, original, { assuranceResolver: resolver })
  }
  const providerType = bound ? 'uoa' : 'local-bootstrap'
  const session = await issueSessionToken({ sub: user.id, org: organization.id, proj: project.id, team: team.id,
    roles: ['admin'], providerId: providerType, providerType, tv: user.tokenVersion,
    ...(bound ? { uoaIdentity: identity } : {}) }, secret, 300)
  registerApiErrorHandler(app)
  registerAuthSecurityRoutes(app, {
    prisma: db, authSecret: secret, authorizeUoa: authorize, uoaAssuranceResolver: resolver,
    config: { mode: 'local', auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false } },
    getAuthorizationToken: (request: FastifyRequest) => request.headers.authorization?.slice('Bearer '.length) ?? null,
    requireActorContext: () => createActorContextFromClaims(session.claims),
    buildSessionForUser: createSessionIssuers({ authSecret: secret, defaultProviderType: providerType,
      prisma: db, tokenTtlSeconds: 300, authorizeUoaRequest: authorize }).buildSessionForUser,
  } as unknown as RouteDeps, async (_request, reply) => { reply.header('set-cookie', 'fixture-local-refresh=issued; HttpOnly') })
  const request = () => app.inject({ method: 'POST', url: '/api/auth/switch-context',
    headers: { authorization: `Bearer ${session.token}` },
    payload: { organizationId: organization.id, projectId: project.id, teamId: team.id } })
  return { db, request, session, proofId, identity, authorizations: () => authorizations,
    setStatus: (value: number) => { status = value } }
}

databaseTest('HTTP context switch uses app-owned original custody and recovers after temporary refusal', async t => {
  await withUoaEnv(async () => {
    const f = await fixture(t, true)
    const accepted = await f.request()
    assert.equal(accepted.statusCode, 200, accepted.body)
    assert.equal(accepted.headers['set-cookie'], undefined, 'UOA keeps its existing refresh family')
    assert.equal(accepted.json().data.me.user.displayName, 'Canonical person')
    assert.equal(f.authorizations(), 2, 'Both route admission and mint use the app-owned resolver')
    const verified = await verifySessionToken(accepted.json().data.token, secret)
    assert.ok(verified.ok)
    assert.equal(verified.claims.sid, f.session.sessionId)
    assert.deepEqual(verified.claims.uoaIdentity, f.identity)

    for (const [upstreamStatus, expectedStatus, code] of [
      [403, 401, 'REFRESH_REAUTH_REQUIRED'], [429, 503, 'UOA_AUTHORIZATION_UNAVAILABLE'],
    ] as const) {
      f.setStatus(upstreamStatus)
      const refused = await f.request()
      assert.equal(refused.statusCode, expectedStatus, refused.body)
      assert.equal(refused.json().error.code, code)
      assert.equal(refused.json().data, undefined)
      assert.equal(refused.headers['set-cookie'], undefined)
      assert.equal((await f.db.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: f.proofId } })).revokedAt, null)
    }
    f.setStatus(200)
    assert.equal((await f.request()).statusCode, 200)
    await f.db.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
    assert.equal((await f.request()).statusCode, 401, 'Revoked original custody still refuses the switch')
  })
})

databaseTest('HTTP local context switch uses local membership and issues its refresh cookie', async t => {
  const f = await fixture(t, false)
  const accepted = await f.request()
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.match(String(accepted.headers['set-cookie']), /fixture-local-refresh=issued/)
  assert.equal(accepted.json().data.me.user.displayName, 'Local fixture')
  assert.equal(f.authorizations(), 0)
})
