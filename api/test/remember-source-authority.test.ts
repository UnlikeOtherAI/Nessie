import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { SignJWT, jwtVerify } from 'jose'
import { requestHash } from '@remember-ninja/learning'
import { RememberAuthorityError } from '@nessie/memory'
import { rememberCallbackFixture, rememberFixtureKeys } from './helpers/remember-callback-fixture.js'
import { authorizeRememberProcessor } from '../src/services/remember-processor-consent.js'

const databaseTest = test
const issuer = 'https://api.remember.ninja'
const audience = 'https://api.nessie.works'
const keys = rememberFixtureKeys
const fixture = rememberCallbackFixture

databaseTest('fixed RSA proof rejects tampering before authority and atomically rejects concurrent replay', async () => {
  const f = await fixture()
  let calls = 0
  f.start({ authority: async (_deps, input) => {
    calls += 1
    return { binding: input.binding, cohort: input.cohort, requestHash: input.requestHash,
      processorId: input.processorId, mayProcess: false, mayForget: false, allowedRevisionIds: [], allowedSources: [],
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
    await f.grant()
    f.start({ authority: async (_deps, input) => {
      calls += 1
      return { binding: input.binding, cohort: input.cohort, requestHash: input.requestHash,
        processorId: input.processorId, mayProcess: false, mayForget: false, allowedRevisionIds: [], allowedSources: [],
        checkedAt: f.now, expiresAt: f.now + 30, admission: null, verificationHash: null }
    } }, 1)
    const proof = await f.token()
    const results = await Promise.all([f.send(proof), f.send(proof, f.input, 1)])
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
    assert.equal(await f.budget(), 99)
    const fresh = await f.send(await f.token())
    assert.equal(fresh.statusCode, 200)
    disposition = 'deny'
    assert.equal((await f.send(await f.token())).statusCode, 403)
    disposition = 'outage'
    assert.equal((await f.send(await f.token())).statusCode, 503)
    disposition = 'allow'
    await f.offline.query('UPDATE security.learning_callback_sources SET checks_remaining=1 WHERE grant_id=$1', [f.binding.grantId])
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
  try { await f.scope(async () => {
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
  }) } finally { await f.cleanup() }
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
    await f.scope(() => f.prisma.learningCohort.create({ data: { organizationId: f.ids.org, userId: f.ids.user,
      agentId: f.ids.agent, teamId: f.ids.team, scope: 'personal', mode: 'remember', policyVersion: 'test', processorId: 'jina' } }))
    const request = { ...f.input, processorId: 'jina', revisionSources: [...f.input.revisionSources,
      { revisionId: 'denied-other-human', cohort: f.cohort, sources: [other] }] }
    const { requestHash: previousHash, ...body } = request
    assert.equal(previousHash, f.input.requestHash)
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
    assert.equal(await f.budget(), 99)
  } finally { await f.cleanup() }
})
