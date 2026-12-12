import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { createUoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { hashPassword } from '../src/auth/password.js'
import { sendApiError } from '../src/lib/api.js'
import { registerSecretRoutes } from '../src/routes/secrets.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { createLocalMemorySecretVault } from '../src/services/secret-vault.js'
import { vaultAuthorityFixture } from './secret-vault-authority-fixture.js'

/**
 * On an organisation bound to the sign-in service, presence is proved through
 * the service's own action verification — the code it sends, bound to this
 * exact request — and never by a local password, even when one exists. Every
 * UOA answer here is synthetic; nothing leaves the process.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a bound person proves presence with the sign-in service\'s code, once, and then sees their secret', async (t) => {
  const f = await vaultAuthorityFixture(t)
  const identity = f.source.actionContext.uoaIdentity!
  await f.prisma.productAccountLink.create({ data: { activeOrgId: identity.organizationId,
    activeTeamId: identity.teamId, organizationId: f.organization.id, productSlug: 'nessie', status: 'linked',
    uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion, userId: f.user.id } })
  // A local password on a bound account is not the authority and is never asked for.
  await f.prisma.user.update({ where: { id: f.user.id }, data: { passwordHash: await hashPassword('a local password') } })

  const challenges: { challengeId: string; actionDigest: string }[] = []
  const verifications: { actionDigest: string; code: string }[] = []
  const transport = { ...f.transport, fetchImpl: async (url: URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, string> : {}
    if (url.pathname === '/auth/action-verification/start') {
      const challenge = { actionDigest: body.actionDigest!, challengeId: randomUUID() }
      challenges.push(challenge)
      assert.equal(body.description, 'Show saved passwords and keys in Nessie')
      return new Response(JSON.stringify({ challengeId: challenge.challengeId,
        expiresAt: new Date(Date.now() + 600_000).toISOString(), twoFactorRequired: false }))
    }
    if (url.pathname === '/auth/action-verification/verify') {
      verifications.push({ actionDigest: body.actionDigest!, code: body.code! })
      const known = challenges.find((challenge) => challenge.challengeId === body.challengeId)
      if (!known || known.actionDigest !== body.actionDigest || body.code !== '424242') {
        return new Response(JSON.stringify({ error: { code: 'VERIFICATION_FAILED', message: 'no' } }), { status: 401 })
      }
      return new Response(JSON.stringify({ actionDigest: body.actionDigest, verified: true }))
    }
    return f.transport.fetchImpl(url)
  } }
  const actor = await f.actor()
  let current: AuthorizedActionContext = { ...actor,
    actionContext: { ...actor.actionContext, sessionId: 'bound-session' } }
  const app = Fastify()
  t.after(() => app.close())
  app.decorateRequest('actorContext', null)
  app.addHook('preHandler', async (request) => {
    request.actorContext = current
    request.authenticatedWith = 'session'
  })
  const vault = createLocalMemorySecretVault()
  const rule = { max: 1_000, windowMs: 600_000 }
  registerSecretRoutes(app, {
    config: { api: { rateLimit: { secretRevealAccount: rule, stepUpAccount: rule, stepUpIp: rule } } },
    executorAuthorityTransport: transport,
    prisma: f.prisma,
    rateLimiter: createRateLimiter(f.prisma),
    requireActorContext: (request: FastifyRequest, reply: FastifyReply) => request.actorContext
      ?? (sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required'), null),
    secretVault: () => vault,
    uoaAssuranceResolver: createUoaAssuranceResolver(f.prisma, 'synthetic-vault-authority-test-ring'),
  } as unknown as RouteDeps, f.transport)

  const value = `obviously-fake-${randomUUID()}`
  const created = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets',
    payload: { name: 'BOUND_KEY', scopeType: 'personal', value } })
  assert.equal(created.statusCode, 201, created.body)
  const reference = (created.json() as { data: { reference: string } }).data.reference

  const state = await app.inject({ method: 'GET', url: '/api/v1/workflows/secrets/reveal-verification' })
  assert.deepEqual(state.json().data, { method: 'sso_code', verifiedUntil: null })
  const password = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification',
    payload: { currentPassword: 'a local password' } })
  assert.equal(password.statusCode, 400, password.body)
  assert.equal(password.json().error.code, 'SECRET_REVEAL_CODE_REQUIRED', 'a bound account never signs in again with a password')

  const first = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification/challenge', payload: {} })
  assert.equal(first.statusCode, 200, first.body)
  const second = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification/challenge', payload: {} })
  assert.notEqual(challenges[0]!.actionDigest, challenges[1]!.actionDigest, 'each request has its own digest')
  const challengeId = second.json().data.challengeId as string

  const wrong = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification',
    payload: { verification: { challengeId, code: '000000' } } })
  assert.equal(wrong.statusCode, 403, wrong.body)
  assert.equal(wrong.json().error.code, 'SECRET_REVEAL_VERIFICATION_FAILED')
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/reveal`, payload: {} }))
    .json().error.code, 'SECRET_REVEAL_VERIFICATION_REQUIRED')

  const right = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification',
    payload: { verification: { challengeId, code: '424242' } } })
  assert.equal(right.statusCode, 200, right.body)
  assert.equal(verifications.at(-1)!.actionDigest, challenges[1]!.actionDigest, 'the code is checked against its own request')
  const again = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification',
    payload: { verification: { challengeId, code: '424242' } } })
  assert.equal(again.statusCode, 409, again.body)
  assert.equal(again.json().error.code, 'SECRET_REVEAL_CHALLENGE_STALE', 'one code proves one request')

  const shown = await app.inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/reveal`, payload: {} })
  assert.equal(shown.statusCode, 200, shown.body)
  assert.equal(shown.json().data.value, value)

  // A session that carries no sign-in-service proof cannot be asked for a code.
  current = { ...current, actionContext: { ...current.actionContext, sessionId: 'other-session',
    uoaIdentity: { ...identity, tokenVersion: null } } } as AuthorizedActionContext
  const none = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification/challenge', payload: {} })
  assert.equal(none.json().error?.code, 'SECRET_REVEAL_VERIFICATION_UNAVAILABLE', none.body)
})
