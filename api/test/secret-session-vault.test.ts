import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { openSecret, AT_REST_SECRET_PURPOSE } from '@nessie/runtime'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { InfisicalVault } from '../src/services/infisical-vault.js'
import { sessionSecretFingerprint } from '../src/services/secret-session-fingerprint.js'

beforeEach(mockPinnedFetch)
const env = { INFISICAL_API_URL: 'https://8.8.8.8', INFISICAL_PROJECT_ID: 'fixture',
  INFISICAL_ENVIRONMENT: 'test', INFISICAL_SERVICE_TOKEN: 'synthetic', INFISICAL_SERVICE_TOKEN_FILE: '' }
const namespace = { organizationId: 'org', scopeType: 'personal' as const, scopeId: 'person' }
const name = 'NESSIE_0123456789ABCDEF0123456789ABCDEF'
const encryption = { activeVersion: 'test', keys: { test: 'synthetic-test-key-not-production' } }

test('session save reconciles lost POST acknowledgement at the same object, preserving exact UTF-8', async t => {
  const vault = new InfisicalVault(env)
  const value = '  04\r\nžluťoučký 🧭\n'
  let saved: string | null = null
  let creates = 0
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname === '/api/v2/folders') return new Response(null, { status: 409 })
    assert.equal(url.pathname, `/api/v4/secrets/${name}`)
    if (init?.method === 'GET') {
      assert.equal(url.searchParams.get('secretPath'), '/nessie/org/personal/person')
      assert.equal(url.searchParams.get('expandSecretReferences'), 'false')
      assert.equal(url.searchParams.get('includeImports'), 'false')
      return saved === null ? new Response(null, { status: 404 })
        : Response.json({ secret: { secretKey: name, secretValue: saved } })
    }
    assert.equal(init?.method, 'POST')
    creates++
    saved = (JSON.parse(String(init?.body)) as { secretValue: string }).secretValue
    throw new Error('synthetic acknowledgement lost')
  })
  const input = { name, namespace, value, vaultReference: vault.referenceFor({ name, namespace }) }
  assert.equal(await vault.reconcileSessionPut(input), 'saved')
  assert.equal(await vault.reconcileSessionPut(input), 'saved')
  assert.equal(creates, 1)
  assert.equal(saved, value)
  assert.equal(await vault.reconcileSessionPut({ ...input, value: 'different' }), 'conflict')
  const target = { commandId: 'opaque:command', fieldId: '__proto__', answerIndex: 0 }
  const fingerprint = sessionSecretFingerprint(encryption, target, value)
  assert.equal(await vault.inspectSessionClaim({ ...input, encryption, fingerprint,
    target: { answerIndex: 0, fieldId: '__proto__', commandId: 'opaque:command' } }), 'saved')
  assert.equal(await vault.inspectSessionClaim({ ...input, encryption, fingerprint,
    target: { ...target, answerIndex: 1 } }), 'conflict')
  const sealed = await vault.sealSessionValue({ ...input, encryption })
  assert.equal(sealed.includes(value), false)
  assert.deepEqual(JSON.parse(openSecret(encryption, sealed, AT_REST_SECRET_PURPOSE.executorSessionAnswer)),
    { secret: value })
})

test('session use refuses changed vault configuration, wrong object and oversized remote bodies categorically', async t => {
  const vault = new InfisicalVault(env)
  const input = { name, namespace, vaultReference: vault.referenceFor({ name, namespace }), encryption }
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json({ secret: { secretKey: 'other', secretValue: 'SYNTHETIC_PRIVATE' } })
  })
  await assert.rejects(vault.sealSessionValue({ ...input, vaultReference: 'infisical://other' }), /location has changed/)
  assert.equal(calls, 0)
  await assert.rejects(vault.sealSessionValue(input), error => {
    assert.equal(String(error).includes('SYNTHETIC_PRIVATE'), false)
    return true
  })
  t.mock.method(globalThis, 'fetch', async () => new Response('x'.repeat(1_048_577)))
  await assert.rejects(vault.sealSessionValue(input), /vault could not complete/)
})

test('unavailable reconciliation neither replaces nor deletes a possibly committed value', async t => {
  const vault = new InfisicalVault(env)
  const methods: string[] = []
  t.mock.method(globalThis, 'fetch', async (_input: unknown, init?: RequestInit) => {
    methods.push(init?.method ?? 'GET')
    return new Response(null, { status: 503 })
  })
  await assert.rejects(vault.reconcileSessionPut({ name, namespace, value: '04',
    vaultReference: vault.referenceFor({ name, namespace }) }), /vault could not complete/)
  assert.deepEqual(methods, ['GET'])
})
