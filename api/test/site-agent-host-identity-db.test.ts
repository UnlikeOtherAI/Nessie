import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { createApiCorsOptions } from '../src/lib/server-origin-policy.js'
import { registerSiteAgentEmbedRoutes } from '../src/routes/site-agent-embed.js'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import type { HumanAuthorityAdmission, HumanAuthorityDecision, HumanAuthorityReceipt } from '@nessie/runtime'
import { configureSiteAgentHostIdentity } from '../src/services/site-agent-host-authority.js'
import { issueSiteAgentHostHandoff, redeemSiteAgentHostHandoff,
  SiteAgentHostPublicKey, siteAgentHostAudience } from '../src/services/site-agent-host-handoff.js'
import { loadSiteAgentAuthority } from '../src/services/site-agent-authority.js'
import { answerSiteAgent } from '../src/services/site-agent-chat.js'
import { requireSiteAgentObservation } from '../src/services/site-agent-observations.js'
import { fixture, ORIGIN } from './site-agent-pilot-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('host signing key accepts only a public pinned RSA key', async () => {
  const keys = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...await exportJWK(keys.publicKey), kid: 'test-key', alg: 'RS256', use: 'sig' }
  assert.equal(SiteAgentHostPublicKey.safeParse(jwk).success, true)
  assert.equal(SiteAgentHostPublicKey.safeParse({ ...jwk, d: 'private-key' }).success, false)
  assert.equal(SiteAgentHostPublicKey.safeParse({ ...jwk, alg: 'HS256' }).success, false)
})

const setup = async () => {
  const f = await fixture()
  const sponsor = structuredClone(f.actors[0]!)
  sponsor.actionContext.uoaIdentity!.assuranceCredentialId = randomUUID()
  let admitted = true
  const decide = (): HumanAuthorityDecision => admitted ? { status: 'allowed', recheckBy: null,
    entitlements: { kind: 'uoa', organizationId: sponsor.tenant.organizationId, userId: sponsor.actor.actorId,
      organizationRole: 'admin', teamIds: [sponsor.tenant.teamId!],
      teamRoles: { [sponsor.actionContext.uoaIdentity!.teamId]: 'admin' } } }
    : { status: 'denied', interactionRequired: true }
  const admission: HumanAuthorityAdmission = Object.assign(async () => decide(), {
    prepare: async () => ({ decision: decide(), receipt: {} as HumanAuthorityReceipt }),
    consume: async () => decide(),
  })
  const keys = await generateKeyPair('RS256')
  const publicKey = SiteAgentHostPublicKey.parse({ ...await exportJWK(keys.publicKey),
    kid: 'test-key', alg: 'RS256', use: 'sig' })
  const tenant = 'tenant_opaque_kilomayo'
  await configureSiteAgentHostIdentity(f.prisma, admission, sponsor, f.installation.id,
    { publicKey, externalTenantRef: tenant, enabled: true })
  const assertion = async (overrides: Record<string, string | number> = {}) => {
    const now = Math.floor(Date.now() / 1000)
    return new SignJWT({ iss: ORIGIN, aud: siteAgentHostAudience(f.installation.publicId),
      sub: 'person_opaque_00000001', sid: 'session_opaque_0000001', tenant,
      installationId: f.installation.publicId, hostOrigin: ORIGIN, jti: randomUUID(),
      iat: now, exp: now + 30, ...overrides })
      .setProtectedHeader({ alg: 'RS256', typ: 'site-agent-host+jwt', kid: publicKey.kid }).sign(keys.privateKey)
  }
  const issue = async (overrides?: Record<string, string | number>) =>
    issueSiteAgentHostHandoff(f.prisma, admission, f.installation.publicId, await assertion(overrides))
  const redeem = (token: string, origin = ORIGIN) => redeemSiteAgentHostHandoff(f.prisma,
    f.installation.publicId, origin, token, randomUUID())
  const deps = { ...f.deps, humanAuthority: admission }
  return { ...f, sponsor, admission, publicKey, tenant, assertion, issue, redeem, deps,
    revoke: () => { admitted = false } }
}

dbTest('visitor handoffs are single-use, origin/tenant/session bound and never create a human account', async () => {
  const f = await setup()
  try {
    const before = await f.prisma.user.count()
    const jwt = await f.assertion()
    const grant = await issueSiteAgentHostHandoff(f.prisma, f.admission, f.installation.publicId, jwt)
    await assert.rejects(issueSiteAgentHostHandoff(f.prisma, f.admission, f.installation.publicId, jwt))
    await assert.rejects(f.redeem(grant.token, 'https://other.example.test'))
    const actor = await f.redeem(grant.token)
    assert.equal(actor.actor.actorType, 'agent')
    assert.equal(actor.actor.actorId, f.installation.agentId)
    assert.equal(actor.actionContext.effectiveUserId, undefined)
    assert.equal(actor.actionContext.uoaIdentity, undefined)
    assert.equal(actor.actionContext.billingOrigin?.userId, f.sponsor.actor.actorId)
    assert.equal(actor.actionContext.billingOrigin?.uoaIdentity?.assuranceCredentialId,
      f.sponsor.actionContext.uoaIdentity?.assuranceCredentialId)
    assert.equal((await loadSiteAgentAuthority({ ...f.deps, actor })).canTeach, false)
    await assert.rejects(f.redeem(grant.token))
    await assert.rejects(f.issue({ tenant: 'another_opaque_tenant' }))
    await assert.rejects(f.issue({ installationId: randomUUID() }))
    await assert.rejects(f.issue({ exp: Math.floor(Date.now() / 1000) - 1 }))
    await assert.rejects(f.issue({ exp: Math.floor(Date.now() / 1000) + 120 }))
    assert.equal(await f.prisma.user.count(), before)
  } finally { await f.close() }
})

dbTest('two product people have isolated observations while sponsor attribution stays separate', async () => {
  const f = await setup()
  try {
    const a = await f.redeem((await f.issue()).token)
    const b = await f.redeem((await f.issue({ sub: 'person_opaque_00000002' })).token)
    const input = f.input(); input.page.routeTemplate = '/'
    const answer = await answerSiteAgent(f.deps, a, input)
    const authority = await loadSiteAgentAuthority({ ...f.deps, actor: b })
    assert.notEqual(a.actionContext.sessionId, b.actionContext.sessionId)
    await assert.rejects(requireSiteAgentObservation(f.prisma, { installationId: f.installation.id,
      scope: authority.scope, observationId: answer.observationId,
      pageEpoch: input.page.epoch, instanceId: input.page.instanceId }))
    assert.equal(f.modelCalls[0]?.usage?.actorType, 'agent')
    assert.equal(f.modelCalls[0]?.usage?.userId, f.sponsor.actor.actorId)
    assert.equal(answer.canTeach, false)
    assert.equal(answer.procedureCandidate, undefined)
  } finally { await f.close() }
})

dbTest('expiry, grant rotation and sponsor revocation fence outstanding handoffs and model results', async () => {
  const f = await setup()
  try {
    const expired = await f.issue()
    await f.prisma.siteAgentHostHandoff.updateMany({ data: { redeemBefore: new Date(0) },
      where: { authorization: { installationId: f.installation.id } } })
    await assert.rejects(f.redeem(expired.token))
    const old = await f.issue()
    await configureSiteAgentHostIdentity(f.prisma, f.admission, f.sponsor, f.installation.id,
      { publicKey: f.publicKey, externalTenantRef: f.tenant, enabled: true })
    await assert.rejects(f.redeem(old.token))
    const actor = await f.redeem((await f.issue()).token)
    f.onModel(() => f.revoke())
    const input = f.input(); input.page.routeTemplate = '/'
    await assert.rejects(answerSiteAgent(f.deps, actor, input), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
    await assert.rejects(f.issue(), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
  } finally { await f.close() }
})


dbTest('host HTTP routes use only one-use product admission and never fall back to a Nessie login', async () => {
  const f = await setup()
  const app = Fastify()
  const frameOrigin = 'https://frame.example.test'
  try {
    await app.register(cors, createApiCorsOptions({ allowedOrigins: new Set([frameOrigin]), mode: 'hosted' }))
    type Deps = Parameters<typeof registerSiteAgentEmbedRoutes>[1]
    registerSiteAgentEmbedRoutes(app, { prisma: f.prisma, humanAuthority: f.admission,
      siteAgentFrameOrigin: frameOrigin, siteAgentPilot: null,
      sharedModelClient: f.deps.modelClient as Deps['sharedModelClient'], ledgerIdentity: f.deps.ledgerIdentity,
      config: { mode: 'hosted', model: { baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek' } } as Deps['config'],
      requireActorContext: () => { throw new Error('A product visitor must not use ordinary Nessie authentication') },
      requireUserActor: (_actor): _actor is Parameters<Deps['requireUserActor']>[0] & {
        actor: { actorType: 'user'; actorId: string }
      } => false,
      isJsonContentType: (request) => request.headers['content-type']?.includes('application/json') ?? false,
    })
    const prefix = `/api/site-agent/host/${f.installation.publicId}`
    const exchange = await app.inject({ method: 'POST', url: `${prefix}/handoff`,
      payload: { assertion: await f.assertion() } })
    assert.equal(exchange.statusCode, 200, exchange.body)
    const headers = (token: string) => ({ origin: frameOrigin, 'x-nessie-site-origin': ORIGIN,
      'x-nessie-site-handoff': token })
    const preflight = await app.inject({ method: 'OPTIONS', url: `${prefix}/config`, headers: {
      origin: frameOrigin, 'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,x-nessie-site-origin,x-nessie-site-handoff',
    } })
    assert.equal(preflight.statusCode, 204, preflight.body)
    assert.equal(preflight.headers['access-control-allow-origin'], frameOrigin)
    assert.match(String(preflight.headers['access-control-allow-headers']), /x-nessie-site-handoff/u)
    const config = await app.inject({ method: 'POST', url: `${prefix}/config`, payload: {},
      headers: headers(exchange.json().data.token) })
    assert.equal(config.statusCode, 200, config.body)
    assert.equal(config.headers['access-control-allow-origin'], frameOrigin)
    assert.equal(config.json().data.canTeach, false)
    assert.equal(config.json().data.hostIdentity, true)
    const replay = await app.inject({ method: 'POST', url: `${prefix}/config`, payload: {},
      headers: headers(exchange.json().data.token) })
    assert.equal(replay.statusCode, 403, replay.body)
    const input = f.input(); input.page.routeTemplate = '/'
    const chat = await app.inject({ method: 'POST', url: `${prefix}/chat`, payload: input,
      headers: headers((await f.issue()).token) })
    assert.equal(chat.statusCode, 200, chat.body)
    assert.equal(chat.json().data.canTeach, false)
    const stale = (await f.issue()).token
    await configureSiteAgentHostIdentity(f.prisma, f.admission, f.sponsor, f.installation.id,
      { publicKey: f.publicKey, externalTenantRef: f.tenant, enabled: false })
    const disabled = await app.inject({ method: 'POST', url: `${prefix}/config`, payload: {}, headers: headers(stale) })
    assert.equal(disabled.statusCode, 403, disabled.body)
    const bootstrap = await app.inject({ url: `/api/site-agent/installations/${f.installation.publicId}`
      + `/bootstrap?origin=${encodeURIComponent(ORIGIN)}`, headers: { origin: ORIGIN } })
    assert.equal(bootstrap.statusCode, 200, bootstrap.body)
    assert.equal(bootstrap.json().data.hostIdentity, true, 'disabled sponsorship must keep the host-only frame mode')
  } finally { await app.close(); await f.close() }
})
