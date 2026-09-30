import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { createMaintenanceFixture, preparePrivateMaintenanceHome,
  type MaintenanceFixture } from './helpers/maintenance-fixture.js'

let f: MaintenanceFixture
let home: Awaited<ReturnType<typeof preparePrivateMaintenanceHome>>
let cohort: { id: string }
let stream: { id: string }

test.before(async () => {
  f = await createMaintenanceFixture()
  home = await preparePrivateMaintenanceHome(f, 0)
  cohort = await f.scoped(0, () => f.db.learningCohort.create({ data: {
    organizationId: f.org.id, teamId: f.teams[0]!.id, userId: f.humans[0]!.id,
    agentId: home.agent.id, scope: 'personal', mode: 'legacy', policyVersion: 'learning-test',
  } }))
  stream = await f.scoped(0, () => f.db.learningEvidenceStream.create({ data: {
    organizationId: f.org.id, userId: f.humans[0]!.id,
    agentId: home.agent.id, threadId: home.thread.id, cohortId: cohort.id,
  } }))
})
test.after(async () => { if (f) await f.close() })

test('personal cohorts and their source streams retain exact Team and original person', async () => {
  await f.scoped(0, async () => {
    const own = await f.db.learningCohort.findUniqueOrThrow({ where: { id: cohort.id } })
    const original = await f.db.learningEvidenceStream.findUniqueOrThrow({ where: { id: stream.id } })
    assert.equal(own.isolationState, 'active')
    assert.equal(original.teamId, f.teams[0]!.id)
    assert.equal(original.userId, f.humans[0]!.id)
  })
  for (const proof of [1, 2]) await f.scoped(proof, async () => {
    assert.equal(await f.db.learningCohort.findUnique({ where: { id: cohort.id } }), null)
    assert.equal(await f.db.learningEvidenceStream.findUnique({ where: { id: stream.id } }), null)
  })
  await assert.rejects(f.scoped(0, () => f.db.learningCohort.update({ where: { id: cohort.id },
    data: { userId: f.humans[1]!.id } })))
  await assert.rejects(f.scoped(0, () => f.db.learningCohort.update({ where: { id: cohort.id },
    data: { teamId: f.teams[1]!.id } })))
})

test('shared configuration is Team-scoped and cannot publish a private assistant', async () => {
  await assert.rejects(f.scoped(0, () => f.db.learningCohort.create({ data: {
    organizationId: f.org.id, agentId: home.agent.id, scope: 'shared', policyVersion: 'learning-test',
  } })))
  const shared = await f.scoped(0, async () => {
    const agent = await f.db.agent.create({ data: { organizationId: f.org.id,
      name: 'Shared learning fixture', visibility: 'team' } })
    return f.db.learningCohort.create({ data: { organizationId: f.org.id,
      agentId: agent.id, scope: 'shared', policyVersion: 'learning-test' } })
  })
  assert.equal(shared.teamId, f.teams[0]!.id)
  await f.scoped(1, async () => assert.ok(await f.db.learningCohort.findUnique({ where: { id: shared.id } })))
  await f.scoped(2, async () => assert.equal(await f.db.learningCohort.findUnique({ where: { id: shared.id } }), null))
})

test('evidence and reviews inherit original stream ownership and typed native source', async () => {
  const event = await f.scoped(0, () => f.db.learningEvidenceEvent.create({ data: {
    streamId: stream.id, sequence: 1n, eventKey: randomUUID(), kind: 'human_admission',
    sourceKind: 'message', sourceId: home.message.id, sourceRevision: 'a'.repeat(64),
    sourceRootId: home.message.id, sourceEpoch: 0, actorContext: {},
  } }))
  const review = await f.scoped(0, () => f.db.learningReview.create({ data: {
    streamId: stream.id, afterSequence: 0n, throughSequence: 1n,
    manifestHash: 'a'.repeat(64), policyVersion: 'learning-test',
  } }))
  for (const row of [event, review]) {
    assert.equal(row.organizationId, f.org.id)
    assert.equal(row.teamId, f.teams[0]!.id)
    assert.equal(row.userId, f.humans[0]!.id)
  }
  for (const proof of [1, 2]) await f.scoped(proof, async () => {
    assert.equal(await f.db.learningEvidenceEvent.findUnique({ where: { id: event.id } }), null)
    assert.equal(await f.db.learningReview.findUnique({ where: { id: review.id } }), null)
  })
  const other = await f.scoped(0, () => f.db.thread.create({ data: {
    channelId: home.channel.id, agentId: home.agent.id,
  } }))
  const wrongSource = await f.scoped(0, () => f.db.message.create({ data: {
    threadId: other.id, userId: f.humans[0]!.id, role: 'user', content: 'Another source',
  } }))
  await assert.rejects(f.scoped(0, () => f.db.learningEvidenceEvent.create({ data: {
    streamId: stream.id, sequence: 2n, eventKey: randomUUID(), kind: 'human_admission',
    sourceKind: 'message', sourceId: wrongSource.id, sourceRevision: 'b'.repeat(64),
    sourceRootId: wrongSource.id, sourceEpoch: 0, actorContext: {},
  } })))
  await assert.rejects(f.scoped(0, () => f.db.learningReview.update({ where: { id: review.id },
    data: { manifestHash: 'c'.repeat(64) } })))
})

test('run pins retain the native run and original personal audience', async () => {
  const pin = await f.scoped(0, () => f.db.learningRunMemory.create({ data: {
    organizationId: f.org.id, runId: home.run.id, revisionId: randomUUID(), bundleHash: 'a'.repeat(64), contextTokens: 20,
  } }))
  assert.equal(pin.agentId, home.agent.id)
  assert.equal(pin.userId, f.humans[0]!.id)
  for (const proof of [1, 2]) await f.scoped(proof, async () => {
    assert.equal(await f.db.learningRunMemory.findUnique({ where: { id: pin.id } }), null)
  })
  await assert.rejects(f.scoped(0, () => f.db.learningRunMemory.update({ where: { id: pin.id },
    data: { bundleHash: 'b'.repeat(64) } })))
})

test('fixture identifiers are distinct from native references and cannot reserve another owner namespace', async () => {
  const input = { organizationId: f.org.id, agentId: home.agent.id, scope: 'personal', userId: f.humans[0]!.id,
    ownerHash: 'a'.repeat(64), cohortHash: 'b'.repeat(64), bodyHash: 'c'.repeat(64),
    fixtureRunId: randomUUID(), fixtureConversationId: randomUUID(), fixtureBrowserSessionId: randomUUID(),
    verification: {}, observation: {}, observationHash: 'd'.repeat(64) }
  const proof = await f.scoped(0, () => f.db.learningEvaluationProof.create({ data: { id: randomUUID(), ...input } }))
  assert.equal(await f.fixture.run.count({ where: { id: proof.fixtureRunId } }), 0)
  for (const authority of [1, 2]) await f.scoped(authority, async () => {
    assert.equal(await f.db.learningEvaluationProof.findUnique({ where: { id: proof.id } }), null)
  })
  await assert.rejects(f.scoped(0, () => f.db.learningEvaluationProof.update({ where: { id: proof.id },
    data: { observation: { outcome: 'pass' } } })))
  await f.scoped(0, () => f.db.learningEvaluationProof.update({
    where: { id: proof.id }, data: { revokedAt: new Date() },
  }))
})

test('source grants and callback replay are private content and fixed broker metadata respectively', async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    for (const query of [
      'SELECT * FROM learning_source_grants',
      'SELECT * FROM learning_authority_requests',
      'INSERT INTO learning_authority_requests(jti,expires_at) VALUES(\'invented\',now()+interval \'1 minute\')',
    ]) {
      if (query.includes('learning_source_grants')) {
        assert.equal((await client.query(query)).rowCount, 0)
      } else await assert.rejects(client.query(query))
    }
  } finally { await client.end() }
})

test('a committed original-session revocation prevents a subsequent scoped memory statement', async () => {
  await f.scoped(0, async () => {
    assert.ok(await f.db.learningCohort.findUnique({ where: { id: cohort.id } }))
    await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
    await assert.rejects(f.db.learningCohort.findUnique({ where: { id: cohort.id } }))
  })
})
