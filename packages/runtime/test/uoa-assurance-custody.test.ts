import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { configureUoaAssuranceCustody, resolveUoaAssuranceReference } from '../src/uoa-assurance-custody.js'
import { encryptWithKeyRing, toEncryptionKeyRing } from '../src/secret-crypto.js'
import { validateUoaAssurance } from '../src/uoa-assurance-validation.js'
import { createUoaSubjectAssertion } from '../src/uoa-delegated-identity.js'

const key = 'isolated-test-encryption-key-with-sufficient-length'
const identity = { subject: 'person', organizationId: 'org-a', teamId: 'team-a', tokenVersion: 7,
  assuranceCredentialId: randomUUID() }
const sealed = encryptWithKeyRing(toEncryptionKeyRing(key), 'uoa.assurance', 'confidential-upstream-reference')
const record = { ...identity, id: identity.assuranceCredentialId, assuranceId: 'assurance-upstream',
  ...sealed, clientDomain: 'nessie.example', revokedAt: null, expiresAt: new Date(Date.now() + 60_000) }
const configure = (row: unknown) => configureUoaAssuranceCustody({ uoaAssuranceCredential: {
  findUnique: async () => row,
} } as unknown as Pick<PrismaClient, 'uoaAssuranceCredential'>, key)

test('custody requires exact immutable scope and never borrows another proof', async () => {
  configure(record)
  assert.equal(await resolveUoaAssuranceReference(identity), 'confidential-upstream-reference')
  for (const change of [{ subject: 'other' }, { organizationId: 'other' }, { teamId: 'other' }, { tokenVersion: 8 }]) {
    await assert.rejects(resolveUoaAssuranceReference({ ...identity, ...change }), /UOA_ASSURANCE_REQUIRED/)
  }
  for (const row of [null, { ...record, revokedAt: new Date() }, { ...record, expiresAt: new Date(0) }]) {
    configure(row)
    await assert.rejects(resolveUoaAssuranceReference(identity), /UOA_ASSURANCE_REQUIRED/)
  }
})

test('corrupt confidential proof is unavailable, never a proofless downgrade', async () => {
  configure({ ...record, authTag: 'invalid' })
  await assert.rejects(resolveUoaAssuranceReference(identity), /UOA_ASSURANCE_CUSTODY_INVALID/)
})

test('product assertion resolves confidential proof at signing and excludes local custody id', async () => {
  configure(record)
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const assertion = await createUoaSubjectAssertion({ authBaseUrl: 'https://auth.example',
    clientSecret: 'secret', configUrl: 'https://nessie.example/config', kid: 'test',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
    sourceDomain: 'nessie.example' }, identity, 'https://auth.example/org')
  const payload = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
  assert.equal(payload.assurance_ref, 'confidential-upstream-reference')
  assert.equal(payload.assuranceCredentialId, undefined)
  assert.deepEqual(payload.active, { orgId: 'org-a', teamId: 'team-a' })
  assert.ok(!JSON.stringify(identity).includes('confidential-upstream-reference'))
})


test('use-time admission preserves authoritative deadlines and rejects missing, stale or failed proof', async () => {
  configure(record)
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://auth.example', clientSecret: 'secret',
    configUrl: 'https://nessie.example/config', kid: 'test',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(), sourceDomain: 'nessie.example' }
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
