import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRememberClient, rememberRequestHash } from '@nessie/memory'
import {
  LEARNING_MAINTENANCE_SUBJECT, LearningTokenTypes, learningSecretKey, signLearningToken, type LearningTokenClaims,
} from '@remember-ninja/learning'
import type { RememberCohort } from '@nessie/schemas'
import { createRememberStub, testRememberConnection as connection } from './remember-stub.js'

test('maintenance refuses wrong or absent team claims, changed bodies and sibling fence reuse', async () => {
  const receiver = createRememberStub({ app: () => { throw new Error('an unfenced admission must not call back') } })
  const cohort: RememberCohort = { organizationId: 'external-org', teamId: 'external-team-a',
    agentId: 'agent', scope: 'shared', subject: null }
  const body = { cohort, epoch: 1, reviewId: 'same-review', expiresAt: Date.now() + 60_000,
    window: { afterSequence: 0, throughSequence: 1, manifestHash: 'a'.repeat(64),
      policyVersion: 'fixture-v1', streamId: 'original-stream' } }
  const issuedAt = Math.floor(Date.now() / 1000) - 5
  const claims: Record<string, unknown> = {
    aud: connection.origin, bodyHash: rememberRequestHash({ body, endpoint: 'fence' }),
    endpoint: 'fence', eventId: 'same-review:1:fence', exp: issuedAt + 35, iat: issuedAt,
    iss: connection.nessieIssuer, jti: 'fixture-event', organizationId: cohort.organizationId,
    scope: 'memory.maintain', sub: LEARNING_MAINTENANCE_SUBJECT, teamId: cohort.teamId,
  }
  const send = async (proof: Record<string, unknown>, wire: unknown = body, forged = false,
    type: (typeof LearningTokenTypes)[keyof typeof LearningTokenTypes] = LearningTokenTypes.maintenance) => {
    const key = forged ? learningSecretKey('a-secret-somebody-else-holds-not-this-one') : connection.key
    return receiver.fetch(`${connection.origin}/v1/learning/fence`, {
      method: 'POST', body: JSON.stringify(wire), headers: {
        'X-Nessie-Memory-Maintenance': signLearningToken(key, type, proof as LearningTokenClaims),
      },
    })
  }
  const missingTeam = { ...claims }
  delete missingTeam.teamId
  for (const invalid of [
    missingTeam, { ...claims, teamId: 'external-team-b' }, { ...claims, organizationId: 'different-org' },
    { ...claims, endpoint: 'seal' }, { ...claims, bodyHash: 'b'.repeat(64) },
  ]) {
    assert.equal((await send(invalid)).status, 403)
  }
  assert.equal((await send(claims, { ...body, window: { ...body.window, streamId: 'changed' } })).status, 403)
  assert.equal((await send(claims, { ...body, cohort: { ...cohort, teamId: 'external-team-b' } })).status, 403)
  assert.equal((await send(claims, body, true)).status, 403, 'a claim signed with another secret is no authority')
  assert.equal((await send(claims, body, false, LearningTokenTypes.context)).status, 403, 'a person\'s context is never maintenance')
  assert.equal((await send({ ...claims, sub: 'person' })).status, 403, 'maintenance is never a person')
  assert.equal(receiver.requests.length, 0, 'refused requests must create no fence')

  const client = createRememberClient({ connection, fetch: receiver.fetch })
  assert.deepEqual(await client.fence(body), { acknowledged: true })
  assert.equal(receiver.requests[0]?.maintenance?.teamId, 'external-team-a')
  for (const changed of [
    { ...body, cohort: { ...cohort, teamId: 'external-team-b' } },
    { ...body, epoch: 2 },
    { ...body, cohort: { ...cohort, agentId: 'another-agent' } },
    { ...body, window: { ...body.window, streamId: 'changed-admission' } },
  ]) {
    await assert.rejects(client.human('admit', changed, {
      actor: { actionContext: { requestId: 'fixture', uoaIdentity: { subject: 'person',
        organizationId: changed.cohort.organizationId, teamId: changed.cohort.teamId, tokenVersion: 1,
        assuranceCredentialId: randomUUID() } },
        actor: { actorType: 'user', actorId: 'person' }, tenant: { organizationId: 'local-org', teamId: 'local-team' },
      } as never,
      agentId: changed.cohort.agentId!, destinationId: 'channel:local-channel',
    }), /admission_fence_lost/, 'another cohort or epoch cannot borrow this review ID')
  }
})
