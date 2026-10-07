import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import test from 'node:test'
import type { RememberCohort } from '@nessie/schemas'
import { createRememberClient } from '../src/remember/client.js'
import type { RememberConnection } from '../src/remember/connection.js'
import { rememberRequestHash } from '../src/remember/hash.js'

test('maintenance signs the original external team and exact fence body without a human delegation', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' }, publicKeyEncoding: { format: 'pem', type: 'spki' } })
  const connection: RememberConnection = {
    maintenanceSubject: 'nessie-memory-maintenance', nessieIssuer: 'https://api.nessie.test',
    origin: 'https://remember.test', signing: { authBaseUrl: 'https://auth.test', clientSecret: 'fixture',
      configUrl: 'https://api.nessie.test/config', kid: 'fixture-key', privateKeyPem: keys.privateKey,
      sourceDomain: 'nessie.test' },
  }
  const now = 1_800_000_000_000
  let requests = 0
  const cohort: RememberCohort = { agentId: 'agent', organizationId: 'external-org', scope: 'shared',
    subject: null, teamId: 'external-team' }
  const body = { cohort, epoch: 3, expiresAt: now + 60_000, reviewId: 'original-review',
    window: { manifestHash: 'a'.repeat(64), streamId: 'original-stream', afterSequence: 0, throughSequence: 1,
      policyVersion: 'fixture-v1' } }
  const client = createRememberClient({ connection, now: () => now,
    delegation: { requestHeaders: async () => { throw new Error('maintenance must not mint a human grant') } } as never,
    fetch: async (url, init) => {
      requests++
      assert.equal(url, 'https://remember.test/v1/learning/fence')
      assert.equal(init.method, 'POST')
      assert.deepEqual(JSON.parse(String(init.body)), body, 'original cohort, review and window are preserved')
      const headers = new Headers(init.headers)
      assert.equal(headers.has('x-uoa-delegation'), false)
      const [header, payload, signature] = headers.get('x-nessie-memory-maintenance')!.split('.')
      assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), keys.publicKey,
        Buffer.from(signature!, 'base64url')), true)
      assert.deepEqual(JSON.parse(Buffer.from(header!, 'base64url').toString()),
        { alg: 'RS256', kid: 'fixture-key', typ: 'JWT' })
      const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
      assert.equal(claims.teamId, 'external-team')
      assert.equal(claims.organizationId, 'external-org')
      assert.equal(claims.endpoint, 'fence')
      assert.equal(claims.eventId, 'original-review:3:fence')
      assert.equal(claims.bodyHash, rememberRequestHash({ body, endpoint: 'fence' }))
      assert.equal(claims.iss, connection.nessieIssuer)
      assert.equal(claims.aud, connection.origin)
      assert.equal(claims.sub, connection.maintenanceSubject)
      assert.equal(claims.scope, 'memory.maintain')
      assert.equal(claims.iat, now / 1000 - 5)
      assert.equal(claims.exp, now / 1000 + 30)
      assert.equal(typeof claims.jti, 'string')
      return Response.json({ data: { acknowledged: true }, status: 'success' })
    },
  })
  assert.deepEqual(await client.fence(body), { acknowledged: true })
  for (const invalid of [undefined, null, '', 12]) {
    await assert.rejects(client.fence({ ...body, cohort: { ...cohort, teamId: invalid } as never }))
  }
  assert.equal(requests, 1, 'missing or malformed team cannot be signed or sent')
})
