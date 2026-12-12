import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, resolveUoaAssuranceReference } from '../src/uoa-assurance-custody.js'
import { encryptWithKeyRing, toEncryptionKeyRing } from '../src/secret-crypto.js'
import { UOA_DECISION_MAX_AGE_MS, validateUoaAssurance } from '../src/uoa-assurance-validation.js'
import { createUoaSubjectAssertion } from '../src/uoa-delegated-identity.js'
import { agentGrantReference, uoaProofClaims } from '../src/uoa-proof-claims.js'

const key = 'isolated-test-encryption-key-with-sufficient-length'
const identity = { subject: 'person', organizationId: 'org-a', teamId: 'team-a', tokenVersion: 7,
  assuranceCredentialId: randomUUID() }
const sealed = encryptWithKeyRing(toEncryptionKeyRing(key), 'uoa.assurance', 'confidential-upstream-reference')
const record = { ...identity, id: identity.assuranceCredentialId, assuranceId: 'assurance-upstream',
  ...sealed, clientDomain: 'nessie.example', revokedAt: null, expiresAt: new Date(Date.now() + 60_000) }
const resolverFor = (row: unknown) => createUoaAssuranceResolver({ uoaAssuranceCredential: {
  findUnique: async () => row,
} } as unknown as Pick<PrismaClient, 'uoaAssuranceCredential'>, key)

test('custody requires exact immutable scope and never borrows another proof', async () => {
  const assuranceResolver = resolverFor(record)
  assert.equal(await resolveUoaAssuranceReference(identity, assuranceResolver), 'confidential-upstream-reference')
  for (const change of [{ subject: 'other' }, { organizationId: 'other' }, { teamId: 'other' }, { tokenVersion: 8 }]) {
    await assert.rejects(resolveUoaAssuranceReference({ ...identity, ...change }, assuranceResolver),
      /UOA_ASSURANCE_REQUIRED/)
  }
  for (const row of [null, { ...record, id: randomUUID() }, { ...record, revokedAt: new Date() },
    { ...record, expiresAt: new Date(0) }]) {
    await assert.rejects(resolveUoaAssuranceReference(identity, resolverFor(row)), /UOA_ASSURANCE_REQUIRED/)
  }
})

test('corrupt confidential proof is unavailable, never a proofless downgrade', async () => {
  const assuranceResolver = resolverFor({ ...record, authTag: 'invalid' })
  await assert.rejects(resolveUoaAssuranceReference(identity, assuranceResolver), /UOA_ASSURANCE_CUSTODY_INVALID/)
})

test('custody resolves through the supplied transaction instead of the app pool', async () => {
  const app = { uoaAssuranceCredential: { findUnique: async () => {
    throw new Error('app pool must not be used inside a transaction')
  } } } as unknown as Pick<PrismaClient, 'uoaAssuranceCredential'>
  const transaction = { uoaAssuranceCredential: { findUnique: async () => record } } as unknown as
    Pick<PrismaClient, 'uoaAssuranceCredential'>
  assert.equal(await resolveUoaAssuranceReference(identity, createUoaAssuranceResolver(app, key), transaction),
    'confidential-upstream-reference')
})

test('product assertion resolves confidential proof at signing and excludes local custody id', async () => {
  const assuranceResolver = resolverFor(record)
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const assertion = await createUoaSubjectAssertion({ authBaseUrl: 'https://auth.example',
    clientSecret: 'secret', configUrl: 'https://nessie.example/config', kid: 'test',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
    sourceDomain: 'nessie.example', assuranceResolver }, identity, 'https://auth.example/org')
  const payload = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
  assert.equal(payload.assurance_ref, 'confidential-upstream-reference')
  assert.equal(payload.assuranceCredentialId, undefined)
  assert.deepEqual(payload.active, { orgId: 'org-a', teamId: 'team-a' })
  assert.ok(!JSON.stringify(identity).includes('confidential-upstream-reference'))
})


test('a grant custody row signs as agent_grant, never as a session proof', async () => {
  const handle = randomUUID()
  const grant = { ...record, kind: 'agent_grant', agentGrantRequestId: randomUUID(),
    ...encryptWithKeyRing(toEncryptionKeyRing(key), 'uoa.assurance', handle) }
  const assuranceResolver = resolverFor(grant)
  assert.equal(await resolveUoaAssuranceReference(identity, assuranceResolver), agentGrantReference(handle))
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const assertion = await createUoaSubjectAssertion({ authBaseUrl: 'https://auth.example',
    clientSecret: 'secret', configUrl: 'https://nessie.example/config', kid: 'test',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
    sourceDomain: 'nessie.example', assuranceResolver }, identity, 'https://auth.example/org')
  const payload = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
  assert.equal(payload.agent_grant, handle)
  assert.equal(payload.assurance_ref, undefined)
  assert.deepEqual(uoaProofClaims('session-reference'), { assurance_ref: 'session-reference' })
  assert.deepEqual(uoaProofClaims(undefined), {})
})

test('use-time admission preserves authoritative deadlines and rejects missing, stale or failed proof', async () => {
  const assuranceResolver = resolverFor(record)
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://auth.example', clientSecret: 'secret',
    configUrl: 'https://nessie.example/config', kid: 'test',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
      sourceDomain: 'nessie.example', assuranceResolver }
  const deadline = new Date(Date.now() + 10_000).toISOString()
  let calls = 0
  let result = { ok: true, active: true, assurance_id: 'upstream-assurance',
    expires_at: new Date(Date.now() + 60_000).toISOString(), recheck_by: deadline,
    policy_generation: 2, method: 'sso' }
  const deps = { resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (_url: URL, init: RequestInit) => {
      calls++
      const body = JSON.parse(String(init.body))
      assert.deepEqual(body, { assurance_ref: 'confidential-upstream-reference', org_id: 'org-a', team_id: 'team-a' })
      return new Response(JSON.stringify(result), { status: 200 })
    } }
  const first = await validateUoaAssurance(settings, identity, deps)
  assert.equal(first.status, 'allowed')
  if (first.status === 'allowed') assert.equal(first.recheckBy.toISOString(), deadline)
  const missing = await validateUoaAssurance(settings, { ...identity, assuranceCredentialId: undefined }, deps)
  assert.deepEqual(missing, { status: 'denied', interactionRequired: true })
  assert.equal(calls, 1)
  result = { ...result, recheck_by: new Date(0).toISOString() }
  assert.equal((await validateUoaAssurance(settings, identity, deps)).status, 'denied')
  const failed = await validateUoaAssurance(settings, identity, { ...deps,
    fetchImpl: async () => new Response('', { status: 503 }) })
  assert.deepEqual(failed, { status: 'unavailable' })
})


test('separate app resolvers cannot replace each other or admit missing injection', async () => {
  const first = resolverFor(record)
  const second = resolverFor({ ...record, teamId: 'different-app-team' })
  await assert.rejects(resolveUoaAssuranceReference(identity), /UOA_ASSURANCE_CUSTODY_UNAVAILABLE/)
  await assert.rejects(resolveUoaAssuranceReference(identity, second), /UOA_ASSURANCE_REQUIRED/)
  assert.equal(await resolveUoaAssuranceReference(identity, first), 'confidential-upstream-reference')
  await assert.rejects(resolveUoaAssuranceReference({ ...identity, clientDomain: 'different.example' }, first),
    /UOA_ASSURANCE_REQUIRED/)
})

test('a UOA recheck deadline is kept up to thirty minutes and never beyond', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://auth.example', clientSecret: 'secret',
    configUrl: 'https://nessie.example/config', kid: 'test',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
    sourceDomain: 'nessie.example', assuranceResolver: resolverFor({ ...record,
      expiresAt: new Date(Date.now() + 4 * 60 * 60_000) }) }
  const answer = (recheckBy: number) => ({ resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => new Response(JSON.stringify({ ok: true, active: true, assurance_id: 'upstream-assurance',
      expires_at: new Date(Date.now() + 4 * 60 * 60_000).toISOString(),
      recheck_by: new Date(recheckBy).toISOString(), policy_generation: 2, method: 'sso' }), { status: 200 }) })
  const twentyMinutes = Date.now() + 20 * 60_000
  const kept = await validateUoaAssurance(settings, identity, answer(twentyMinutes))
  assert.equal(kept.status, 'allowed')
  if (kept.status === 'allowed') assert.equal(kept.recheckBy.getTime(), new Date(twentyMinutes).getTime())
  const before = Date.now()
  const capped = await validateUoaAssurance(settings, identity, answer(Date.now() + 2 * 60 * 60_000))
  assert.equal(capped.status, 'allowed')
  if (capped.status === 'allowed') {
    assert.ok(capped.recheckBy.getTime() <= Date.now() + UOA_DECISION_MAX_AGE_MS)
    assert.ok(capped.recheckBy.getTime() >= before + UOA_DECISION_MAX_AGE_MS)
  }
  assert.equal(UOA_DECISION_MAX_AGE_MS, 30 * 60_000)
})
