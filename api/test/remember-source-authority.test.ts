import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, type Prisma } from '@prisma/client'
import { SignJWT, createLocalJWKSet, exportJWK, jwtVerify } from 'jose'
import { requestHash, type SourceAuthorizationRequest } from '@remember-ninja/learning'
import { RememberAuthorityError } from '@nessie/memory'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerRememberSourceAuthorityRoutes, type RememberSourceRouteDeps } from '../src/routes/remember-source-authority.js'
import { authorizeRememberProcessor } from '../src/services/remember-processor-consent.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const issuer = 'https://api.remember.ninja'
const audience = 'https://api.nessie.works'
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://identity.test', clientSecret: 'test-only',
  configUrl: `${audience}/.well-known/uoa.json`, kid: 'nessie-test',
  privateKeyPem: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), sourceDomain: 'nessie.works' }

const fixture = async () => {
  const prisma = new PrismaClient()
  const prefix = randomUUID()
  const ids = { org: randomUUID(), team: randomUUID(), user: randomUUID(), agent: randomUUID() }
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: ids.user },
    tenant: { organizationId: ids.org, teamId: ids.team }, actionContext: { requestId: randomUUID(), teamId: ids.team,
      uoaIdentity: { subject: prefix, organizationId: 'external-org', teamId: 'external-team', tokenVersion: 5 } } }
  const cohort = { scope: 'personal' as const, subject: prefix, organizationId: 'external-org', teamId: 'external-team', agentId: ids.agent }
  const binding = { subject: prefix, organizationId: 'external-org', teamId: 'external-team', tokenVersion: 5,
    localOrganizationId: ids.org, localTeamId: ids.team, agentId: ids.agent, requestId: actor.actionContext.requestId,
    runId: null, destinationId: `knowledge:${ids.agent}`, operation: 'memory.read' as const,
    bodyHash: requestHash({ endpoint: 'discover', body: {} }), grantId: randomUUID() }
  const source = { kind: 'artifact' as const, id: randomUUID(), rootId: '', revision: 'v1', epoch: 0 }
  source.rootId = source.id
  const request = { binding, cohort: null, processorId: null, sources: [],
    revisionSources: [{ revisionId: 'allowed', cohort, sources: [source] }] }
  const input: SourceAuthorizationRequest = { ...request, requestHash: requestHash(request) }
  const jwk = await exportJWK(keys.publicKey)
  const now = Math.floor(Date.now() / 1000)
  const token = async (claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) =>
    new SignJWT({ iss: issuer, aud: audience, sub: prefix, iat: now, exp: now + 30,
      jti: `${prefix}:${randomUUID()}`, requestHash: input.requestHash, ...claims })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: 'remember-test', ...header }).sign(keys.privateKey)
  const app = Fastify()
  const start = (overrides: Partial<RememberSourceRouteDeps> = {}) => {
    registerRememberSourceAuthorityRoutes(app, { prisma, proofOptions: {
      issuer, audience, key: createLocalJWKSet({ keys: [{ ...jwk, kid: 'remember-test', alg: 'RS256' }] }),
    }, signingSettings: () => settings, ...overrides })
  }
  const send = (proof?: string, body: unknown = input) => app.inject({ method: 'POST',
    url: '/api/internal/remember/source-authorize', payload: body,
    headers: proof ? { 'X-Remember-Source-Request': proof } : {} })
  const grant = () => prisma.learningSourceGrant.create({ data: { id: binding.grantId,
    binding: binding as Prisma.InputJsonObject, actorContext: actor as Prisma.InputJsonObject,
    request: { endpoint: 'discover', cohort: null }, expiresAt: new Date(Date.now() + 30_000), checksRemaining: 100 } })
  return { prisma, prefix, ids, actor, cohort, binding, source, input, now, token, start, send, grant,
    cleanup: async () => {
      await app.close()
      await prisma.learningAuthorityRequest.deleteMany({ where: { jti: { startsWith: `${prefix}:` } } })
      await prisma.learningSourceGrant.deleteMany({ where: { id: binding.grantId } })
      await prisma.learningCohort.deleteMany({ where: { organizationId: ids.org } })
      await prisma.$disconnect()
    } }
}

databaseTest('fixed RSA proof rejects tampering before authority and atomically rejects concurrent replay', async () => {
  const f = await fixture()
  let calls = 0
  f.start({ authority: async (_deps, input) => {
    calls += 1
    return { binding: input.binding, cohort: input.cohort, requestHash: input.requestHash,
      processorId: input.processorId, mayProcess: false, allowedRevisionIds: [], allowedSources: [],
      checkedAt: f.now, expiresAt: f.now + 30, admission: null, verificationHash: null }
  } })
  try {
    assert.equal((await f.send()).statusCode, 403)
    for (const claims of [{ aud: 'https://wrong.test' }, { aud: [audience, 'https://other.test'] },
      { iss: 'https://wrong.test' }, { sub: 'different-human' }, { exp: f.now + 31 },
      { iat: f.now + 1 }, { exp: f.now - 1 }, { requestHash: 'f'.repeat(64) }]) {
      assert.equal((await f.send(await f.token(claims))).statusCode, 403)
    }
    assert.equal((await f.send(await f.token({}, { kid: '' }))).statusCode, 403)
    assert.equal((await f.send(await f.token({}, { typ: 'at+jwt' }))).statusCode, 403)
    assert.equal((await f.send(await f.token(), { ...f.input, processorId: 'jina' })).statusCode, 403)
    const forged = (await f.token()).split('.')
    forged[2] = `${forged[2]![0] === 'a' ? 'b' : 'a'}${forged[2]!.slice(1)}`
    assert.equal((await f.send(forged.join('.'))).statusCode, 403)
    const symmetric = await new SignJWT({ iss: issuer, aud: audience, sub: f.prefix, iat: f.now,
      exp: f.now + 30, jti: `${f.prefix}:symmetric`, requestHash: f.input.requestHash })
      .setProtectedHeader({ alg: 'HS256', kid: 'remember-test', typ: 'JWT' }).sign(new Uint8Array(32).fill(7))
    assert.equal((await f.send(symmetric)).statusCode, 403)
    assert.equal(calls, 0)
    const proof = await f.token()
    const results = await Promise.all([f.send(proof), f.send(proof)])
    assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 403])
    assert.equal(calls, 1)
    const success = results.find(result => result.statusCode === 200)!
    const signed = await jwtVerify(success.json().decisionToken, keys.publicKey, {
      algorithms: ['RS256'], issuer: audience, audience: issuer,
    })
    assert.equal(signed.payload.sub, f.prefix)
    assert.equal((signed.payload.decision as { requestHash: string }).requestHash, f.input.requestHash)
    assert.ok(signed.payload.exp! - signed.payload.iat! <= 30)
  } finally { await f.cleanup() }
})

databaseTest('real grant callbacks consume fresh checks and deny revoked authority while reporting outages as unavailable', async () => {
  const f = await fixture()
  let disposition: 'allow' | 'deny' | 'outage' = 'allow'
  f.start({ authorityDependencies: { liveAuthority: async () => {
    if (disposition !== 'allow') throw new RememberAuthorityError(disposition === 'deny' ? 'authority_revoked' : 'uoa_unavailable')
  } } })
  try {
    await f.grant()
    // Unsupported artifact has no fabricated ACL/content adapter: request succeeds with no allowed records.
    const first = await f.send(await f.token())
    assert.equal(first.statusCode, 200)
    const verified = await jwtVerify(first.json().decisionToken, keys.publicKey)
    assert.deepEqual((verified.payload.decision as { allowedRevisionIds: string[] }).allowedRevisionIds, [])
    assert.equal((await f.prisma.learningSourceGrant.findUniqueOrThrow({ where: { id: f.binding.grantId } })).checksRemaining, 99)
    const fresh = await f.send(await f.token())
    assert.equal(fresh.statusCode, 200)
    disposition = 'deny'
    assert.equal((await f.send(await f.token())).statusCode, 403)
    disposition = 'outage'
    assert.equal((await f.send(await f.token())).statusCode, 503)
    disposition = 'allow'
    await f.prisma.learningSourceGrant.update({ where: { id: f.binding.grantId }, data: { checksRemaining: 1 } })
    const last = await Promise.all([f.send(await f.token()), f.send(await f.token())])
    assert.deepEqual(last.map(result => result.statusCode).sort(), [200, 403])
  } finally { await f.cleanup() }
})

databaseTest('signed callbacks exclude the same persons private evidence from a sibling team', async () => {
  const f = await fixture()
  let sourceTeam = f.ids.team
  f.start({ authorityDependencies: {
    liveAuthority: async () => {},
    externalSourceLoader: async ({ source }) => ({ source, content: 'private fixture correction',
      basis: [{ scopeType: 'user', scopeId: f.ids.user }], channelId: source.id, teamId: sourceTeam,
      publicChannel: false, humanAuthorId: f.ids.user,
      disclosureSources: [{ sourceChannelId: source.id, sourceAuthorUserId: f.ids.user }] }),
  } })
  const allowed = async () => {
    const response = await f.send(await f.token())
    assert.equal(response.statusCode, 200)
    const signed = await jwtVerify(response.json().decisionToken, keys.publicKey)
    return signed.payload.decision as { allowedRevisionIds: string[]; allowedSources: unknown[] }
  }
  try {
    await f.grant()
    assert.deepEqual((await allowed()).allowedRevisionIds, ['allowed'])
    sourceTeam = randomUUID()
    const denied = await allowed()
    assert.deepEqual(denied.allowedRevisionIds, [])
    assert.deepEqual(denied.allowedSources, [])
    sourceTeam = f.ids.team
    assert.deepEqual((await allowed()).allowedRevisionIds, ['allowed'])
  } finally { await f.cleanup() }
})

databaseTest('JWKS outage is unavailable and never invokes source authority', async () => {
  const f = await fixture()
  let calls = 0
  f.start({ proofOptions: { issuer, audience, key: async () => { throw new TypeError('network unavailable') } },
    authority: async () => { calls += 1; throw new Error('must not reach authority') } })
  try { assert.equal((await f.send(await f.token())).statusCode, 503); assert.equal(calls, 0) }
  finally { await f.cleanup() }
})

databaseTest('processor permission requires every accepted exact cohort and never follows ordinary read permission', async () => {
  const f = await fixture()
  const request = { processorId: 'jina', binding: f.binding, cohort: null, sources: [f.source],
    revisionSources: f.input.revisionSources, actorContext: f.actor }
  try {
    assert.equal(await authorizeRememberProcessor(f.prisma, request), false)
    const config = await f.prisma.learningCohort.create({ data: { organizationId: f.ids.org,
      userId: f.ids.user, teamId: f.ids.team, agentId: f.ids.agent, scope: 'personal', mode: 'remember', policyVersion: 'test', processorId: 'jina' } })
    assert.equal(await authorizeRememberProcessor(f.prisma, request), true)
    assert.equal(await authorizeRememberProcessor(f.prisma, { ...request, processorId: 'other' }), false)
    assert.equal(await authorizeRememberProcessor(f.prisma, { ...request, sources: [...request.sources,
      { ...f.source, id: randomUUID() }] }), false)
    const shared = { ...f.cohort, scope: 'shared' as const, subject: null, teamId: 'external-team' }
    assert.equal(await authorizeRememberProcessor(f.prisma, { ...request,
      revisionSources: [...request.revisionSources, { revisionId: 'shared', cohort: shared, sources: [f.source] }] }), false)
    await f.prisma.learningCohort.update({ where: { id: config.id }, data: { processorId: null } })
    assert.equal(await authorizeRememberProcessor(f.prisma, request), false)
  } finally { await f.cleanup() }
})

databaseTest('processor sees only accepted graphs and refuses private other-human or unknown derived provenance', async () => {
  const f = await fixture()
  const other = { ...f.source, id: randomUUID(), rootId: '' }
  other.rootId = other.id
  let derived = false
  let seen: string[] = []
  f.start({ authorityDependencies: {
    liveAuthority: async () => {},
    externalSourceLoader: async ({ source }) => ({ source, content: 'fixture content',
      basis: [{ scopeType: 'user', scopeId: f.ids.user }], channelId: source.id, teamId: f.ids.team,
      publicChannel: false, humanAuthorId: source.id === other.id ? 'other-human' : derived ? null : f.ids.user,
      disclosureSources: [{ sourceAuthorUserId: derived ? null : source.id === other.id ? 'other-human' : f.ids.user,
        sourceChannelId: source.id }] }),
    authorizeProcessor: async input => { seen = input.revisionSources.map(row => row.revisionId)
      return authorizeRememberProcessor(f.prisma, input) },
  } })
  try {
    await f.grant()
    await f.prisma.learningCohort.create({ data: { organizationId: f.ids.org, userId: f.ids.user,
      agentId: f.ids.agent, teamId: f.ids.team, scope: 'personal', mode: 'remember', policyVersion: 'test', processorId: 'jina' } })
    const request = { ...f.input, processorId: 'jina', revisionSources: [...f.input.revisionSources,
      { revisionId: 'denied-other-human', cohort: f.cohort, sources: [other] }] }
    const { requestHash: _unused, ...body } = request
    const hash = requestHash(body)
    const response = await f.send(await f.token({ requestHash: hash }), { ...body, requestHash: hash })
    assert.equal(response.statusCode, 200)
    const verified = await jwtVerify(response.json().decisionToken, keys.publicKey)
    const decision = verified.payload.decision as { allowedRevisionIds: string[]; mayProcess: boolean }
    assert.deepEqual(decision.allowedRevisionIds, ['allowed'])
    assert.equal(decision.mayProcess, true)
    assert.deepEqual(seen, ['allowed'])
    derived = true
    const unknown = await f.send(await f.token({ requestHash: hash }), { ...body, requestHash: hash })
    const denied = await jwtVerify(unknown.json().decisionToken, keys.publicKey)
    assert.equal((denied.payload.decision as { mayProcess: boolean }).mayProcess, false)
  } finally { await f.cleanup() }
})

databaseTest('a grant that expires during live authority lookup cannot authorize a callback', async () => {
  const f = await fixture()
  let clock = Date.now()
  f.start({ authorityDependencies: { now: () => clock, liveAuthority: async () => { clock += 31_000 } } })
  try {
    await f.grant()
    assert.equal((await f.send(await f.token())).statusCode, 403)
    assert.equal((await f.prisma.learningSourceGrant.findUniqueOrThrow({ where: { id: f.binding.grantId } })).checksRemaining, 99)
  } finally { await f.cleanup() }
})
