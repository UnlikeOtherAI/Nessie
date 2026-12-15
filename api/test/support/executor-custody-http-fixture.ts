import assert from 'node:assert/strict'
import { createPublicKey, randomUUID, verify } from 'node:crypto'
import Fastify from 'fastify'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { originalCodingFixture } from '../../../packages/executor-manage/test/original-coding-fixture.js'
import { assignmentSettings } from '../../../packages/executor-manage/test/private-assignment-fixture.js'
import { registerExecutorRoutes } from '../../src/routes/executors.js'
import { registerApiErrorHandler } from '../../src/lib/error-handler.js'
import { createUoaIdentityDirectory } from '../../src/services/uoa-identity-directory.js'
import { createRateLimiter } from '../../src/services/rate-limit.js'
import { createRealtimeDeliveryEntitlements } from '../../src/realtime/delivery-entitlements.js'
import type { RouteDeps } from '../../src/routes/types.js'

/** Real HTTP route handlers, signed UOA/factor messages and actual custody/Prisma; no admission stubs. */
export const executorCustodyHttpFixture = async () => {
  const f = await originalCodingFixture()
  const environment = { UOA_BASE_URL: assignmentSettings.authBaseUrl, UOA_DOMAIN: assignmentSettings.sourceDomain,
    UOA_CONFIG_URL: assignmentSettings.configUrl, UOA_JWKS_URL: 'https://nessie.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/callback', UOA_CONFIG_JWT_KID: assignmentSettings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(assignmentSettings.privateKeyPem).toString('base64'),
    UOA_CLIENT_SECRET: assignmentSettings.clientSecret }
  const assignmentPublicKey = createPublicKey(assignmentSettings.privateKeyPem)
  const saved = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]))
  Object.assign(process.env, environment)
  const challenges = new Map<string, { subject: string; digest: string; expiresAt: number; consumed: boolean }>()
  const fetchImpl = async (url: URL, init?: RequestInit) => {
    if (!url.pathname.startsWith('/auth/action-verification/')) {
      if (url.pathname !== '/org/me') return f.transport.fetchImpl(url, init)
      const response = await f.transport.fetchImpl(url, init)
      const payload = await response.json() as { org: Record<string, unknown> }
      return new Response(JSON.stringify({ org: { ...payload.org, team_directory: [{
        orgId: f.externalOrgId, teamId: f.externalTeamId, name: 'Synthetic team', orgName: 'Synthetic organisation',
      }] } }), { status: response.status })
    }
    const token = new Headers(init?.headers).get('x-uoa-subject-assertion')!
    const [header, payload, signature] = token.split('.')
    assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), assignmentPublicKey,
      Buffer.from(signature!, 'base64url')), true)
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as { sub: string }
    const body = JSON.parse(String(init?.body)) as { actionDigest: string; challengeId?: string; code?: string }
    assert.equal(typeof body.actionDigest, 'string')
    const userId = [...f.subjects].find(([, subject]) => subject === claims.sub)?.[0]
    if (!userId || !f.allowed.has(userId)) return new Response('{}', { status: 403 })
    if (url.pathname.endsWith('/start')) {
      const challengeId = randomUUID(), expiresAt = Date.now() + 60_000
      challenges.set(challengeId, { subject: claims.sub, digest: body.actionDigest, expiresAt, consumed: false })
      return new Response(JSON.stringify({ challengeId, expiresAt: new Date(expiresAt).toISOString(),
        twoFactorRequired: false }), { status: 200 })
    }
    const challenge = challenges.get(body.challengeId ?? '')
    if (!challenge || challenge.consumed || challenge.expiresAt <= Date.now() || body.code !== '123456'
      || challenge.subject !== claims.sub || challenge.digest !== body.actionDigest) return new Response('{}', { status: 403 })
    challenge.consumed = true
    return new Response(JSON.stringify({ verified: true, actionDigest: challenge.digest }), { status: 200 })
  }
  const transport = { ...f.transport, fetchImpl }
  const app = Fastify()
  let actor = f.owner
  const events: unknown[] = []
  const deps = { prisma: f.prisma, humanAuthority: f.admission, encryptionKeyRing: f.encryption,
    config: { storage: { maxUploadBytes: 1024 }, api: { rateLimit: {
      stepUpIp: { max: 1000, windowMs: 60_000 }, stepUpAccount: { max: 1000, windowMs: 60_000 },
    } } }, rateLimiter: createRateLimiter(f.prisma), uoaAssuranceResolver: f.assuranceResolver,
    executorAuthorityTransport: transport, requireActorContext: () => actor,
    requireUserActor: (current: AuthorizedActionContext) => current.actor.actorType === 'user',
    realtimeHub: { publishWs: async (scopes: unknown, event: unknown) => { events.push({ scopes, event }) } },
    uoaIdentityDirectory: createUoaIdentityDirectory({ rosterDeps: { ...transport, assuranceResolver: f.assuranceResolver } }),
    personDisplays: createLivePersonDisplayResolver({ ...transport, assuranceResolver: f.assuranceResolver }),
  } as unknown as RouteDeps
  registerApiErrorHandler(app)
  registerExecutorRoutes(app, deps)
  const delivery = createRealtimeDeliveryEntitlements(f.prisma, f.admission)
  const stepUpLink = async (person: AuthorizedActionContext) => {
    const identity = person.actionContext.uoaIdentity!
    assert.ok(await f.raw.integratedProduct.findUnique({ where: { slug: 'nessie' } }), 'normal migrations seed the product')
    await f.raw.productAccountLink.upsert({ where: { organizationId_userId_productSlug: {
      organizationId: f.organizationId, userId: person.actor.actorId, productSlug: 'nessie',
    } }, create: { organizationId: f.organizationId, userId: person.actor.actorId, productSlug: 'nessie',
      status: 'linked', uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
      activeOrgId: identity.organizationId, activeTeamId: identity.teamId }, update: {
      status: 'linked', uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
      activeOrgId: identity.organizationId, activeTeamId: identity.teamId,
    } })
  }
  const preparedRegrant = async (targetId: string) => {
    const prepared = await app.inject({ method: 'POST', url: '/api/v1/executors/executor-access-changes', payload: {
      executorId: f.executorId, change: { kind: 'private_assignment', action: 'set',
        assignment: { principalKind: 'user', userId: targetId, role: 'admin' } },
    } })
    assert.equal(prepared.statusCode, 200, prepared.body)
    const change = prepared.json().data as { accessChangeId: string; confirmationToken: string }
    const verification = await app.inject({ method: 'POST',
      url: `/api/v1/executors/executor-access-changes/${change.accessChangeId}/verification`,
      payload: { confirmationToken: change.confirmationToken } })
    assert.equal(verification.statusCode, 200, verification.body)
    const confirmed = await app.inject({ method: 'POST', url: `/api/v1/executors/executor-access-changes/${change.accessChangeId}/confirm`,
      payload: { confirmationToken: change.confirmationToken,
        ssoVerification: { challengeId: verification.json().data.challengeId, code: '123456' } } })
    assert.equal(confirmed.statusCode, 200, confirmed.body)
    return change.accessChangeId
  }
  const cleanup = async () => {
    await app.close()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await f.cleanup()
  }
  return { ...f, app, deps, delivery, events, stepUpLink, preparedRegrant,
    as: (person: AuthorizedActionContext) => { actor = person }, cleanup }
}
