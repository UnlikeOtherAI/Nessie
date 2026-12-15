import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LEARNING_MAINTENANCE_SUBJECT, LearningTokenTypes, learningSecretKey, verifyLearningToken,
} from '@remember-ninja/learning'
import type { RememberCohort } from '@nessie/schemas'
import { createRememberClient } from '../src/remember/client.js'
import type { RememberConnection } from '../src/remember/connection.js'
import { rememberRequestHash } from '../src/remember/hash.js'

test('maintenance signs the original external team and exact fence body, for no person', async () => {
  const connection: RememberConnection = {
    key: learningSecretKey('the-secret-nessie-and-the-memory-service-share'),
    nessieIssuer: 'https://api.nessie.test', origin: 'https://remember.test',
  }
  const now = 1_800_000_000_000
  let requests = 0
  const cohort: RememberCohort = { agentId: 'agent', organizationId: 'external-org', scope: 'shared',
    subject: null, teamId: 'external-team' }
  const body = { cohort, epoch: 3, expiresAt: now + 60_000, reviewId: 'original-review',
    window: { manifestHash: 'a'.repeat(64), streamId: 'original-stream', afterSequence: 0, throughSequence: 1,
      policyVersion: 'fixture-v1' } }
  const client = createRememberClient({ connection, now: () => now,
    fetch: async (url, init) => {
      requests++
      assert.equal(url, 'https://remember.test/v1/learning/fence')
      assert.equal(init.method, 'POST')
      assert.deepEqual(JSON.parse(String(init.body)), body, 'original cohort, review and window are preserved')
      const headers = new Headers(init.headers)
      assert.equal(headers.has('x-nessie-memory-context'), false, 'maintenance carries no person')
      const token = headers.get('x-nessie-memory-maintenance')
      // The memory service verifies it with the secret the two share, as maintenance and nothing else.
      const claims = verifyLearningToken(connection.key, token, { audience: connection.origin,
        issuer: connection.nessieIssuer, maxLifetimeSeconds: 60, now: () => now, type: LearningTokenTypes.maintenance })
      assert.throws(() => verifyLearningToken(connection.key, token, { audience: connection.origin,
        issuer: connection.nessieIssuer, maxLifetimeSeconds: 60, now: () => now, type: LearningTokenTypes.context }))
      assert.throws(() => verifyLearningToken(learningSecretKey('a-secret-somebody-else-holds-not-this-one'), token, {
        audience: connection.origin, issuer: connection.nessieIssuer, maxLifetimeSeconds: 60, now: () => now,
        type: LearningTokenTypes.maintenance }))
      assert.equal(claims.teamId, 'external-team')
      assert.equal(claims.organizationId, 'external-org')
      assert.equal(claims.endpoint, 'fence')
      assert.equal(claims.eventId, 'original-review:3:fence')
      assert.equal(claims.bodyHash, rememberRequestHash({ body, endpoint: 'fence' }))
      assert.equal(claims.sub, LEARNING_MAINTENANCE_SUBJECT)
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
