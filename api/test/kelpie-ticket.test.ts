import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import { validateKelpieTicket } from '../src/services/kelpie-ticket.js'

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = { UOA_BASE_URL: 'https://uoa.example.test', UOA_DOMAIN: 'api.nessie.example.test',
  UOA_CLIENT_SECRET: 'ticket-test-only', UOA_CONFIG_URL: 'https://api.nessie.example.test/config.jwt',
  UOA_CONFIG_JWT_KID: 'test', UOA_CONFIG_JWT_PRIVATE_KEY_B64:
    Buffer.from(pair.privateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64'),
  KELPIE_CONNECT_RESOURCE: 'https://api.nessie.example.test/api/kelpie/connect' }
const active = () => ({ active: true, source: 'native', iss: env.UOA_BASE_URL, sub: 'account-1', aud: env.KELPIE_CONNECT_RESOURCE,
  app_id: 'com.unlikeotherai.kelpie', client_id: 'kelpie', exp: Math.floor(Date.now() / 1000) + 120, jti: 'ticket-1' })
const deps = (body: unknown, status = 200) => ({ resolveHost: async () => ['8.8.8.8'],
  fetchImpl: (async (url: URL | string, init?: RequestInit) => {
    assert.equal(new URL(url).pathname, '/embedded/kelpie/connect/validate')
    // UOA validates this query strictly; an extra config_url rejects a valid ticket before validation.
    assert.deepEqual([...new URL(url).searchParams], [['domain', 'api.nessie.example.test']])
    assert.equal(new Headers(init?.headers).get('authorization')?.startsWith('Bearer '), true)
    assert.deepEqual(JSON.parse(init?.body as string), { ticket: 'scoped-ticket' })
    return new Response(JSON.stringify(body), { status })
  }) as never })
test('uses live UOA validation and pins exact issuer, resource, app and ticket expiry without profile fields', async () => {
  const result = await validateKelpieTicket('scoped-ticket', deps(active()), env)
  assert.deepEqual(Object.keys(result).sort(), ['expiresAt', 'issuer', 'source', 'subject', 'ticketId'])
  for (const bad of [ { ...active(), iss: 'https://other.example.test' }, { ...active(), aud: 'https://other.example.test' },
    { ...active(), app_id: 'other-app' }, { ...active(), exp: 1 }, { ...active(), active: false } ]) {
    await assert.rejects(validateKelpieTicket('scoped-ticket', deps(bad), env), /authentication failed/)
  }
})
test('invalid, revoked or unavailable upstream authority fails closed and an absent resource is disabled', async () => {
  for (const status of [401, 403, 500, 503]) {
    await assert.rejects(validateKelpieTicket('scoped-ticket', deps({}, status), env), /authentication failed/)
  }
  await assert.rejects(validateKelpieTicket('scoped-ticket', deps(active()), { ...env, KELPIE_CONNECT_RESOURCE: '' }),
    /not configured/)
  await assert.rejects(validateKelpieTicket('scoped-ticket', deps(active()),
    { ...env, KELPIE_CONNECT_RESOURCE: 'https://api.nessie.example.test/api/kelpie/connect?ticket=x' }), /not configured/)
})

test('accepts an explicitly embedded source only for this gateway product', async () => {
  const embedded = { ...active(), source: 'embedded', app_id: 'embedded:' + env.UOA_DOMAIN, client_id: 'embedded:domain-1' }
  assert.equal((await validateKelpieTicket('scoped-ticket', deps(embedded), env)).subject, 'account-1')
  for (const bad of [{ ...embedded, app_id: 'embedded:other.example.test' },
    { ...embedded, source: 'native' }, { ...active(), source: 'unknown' }]) {
    await assert.rejects(validateKelpieTicket('scoped-ticket', deps(bad), env), /authentication failed/)
  }
})
