import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { requestHash, type Cohort, type MemoryBinding, type MemorySource } from '@remember-ninja/learning'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { appendLearningEvidence, LEARNING_REVIEW_TOPIC } from '../src/learning-evidence.js'
import { authorizeRememberSources } from '../src/remember-source-authority.js'
import { freezeRememberActor } from '../src/remember-identity.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const fixture = () => {
  const ids = { org: randomUUID(), team: randomUUID(), user: randomUUID(), agent: randomUUID(), thread: randomUUID() }
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: ids.user, roles: ['owner'] },
    tenant: { organizationId: ids.org, teamId: ids.team },
    actionContext: { requestId: randomUUID(), effectiveUserId: ids.user, teamId: ids.team,
      uoaIdentity: { subject: 'external-subject', organizationId: 'external-org', teamId: 'external-team', tokenVersion: 7 },
      uoaTeamRoles: { [ids.team]: 'owner' } },
    verification: { challengeId: 'private-proof', proof: 'must-not-be-retained' },
  }
  const cohort: Cohort = { scope: 'personal', organizationId: 'external-org', subject: 'external-subject',
    agentId: ids.agent, teamId: 'external-team' }
  return { ids, actor, cohort }
}

databaseTest('durable capture sequences concurrent windows and rolls queue intent back with the source', async () => {
  const prisma = new PrismaClient()
  const { ids, actor, cohort } = fixture()
  const config = await prisma.learningCohort.create({ data: { organizationId: ids.org, userId: ids.user,
    agentId: ids.agent, teamId: ids.team, scope: 'personal', mode: 'remember', policyVersion: 'test-policy' } })
  const resolution = { mode: 'remember' as const, cohort, configurationId: config.id,
    policyVersion: config.policyVersion, unavailableReason: null }
  const input = (key: string) => ({ actorContext: actor, agentId: ids.agent, threadId: ids.thread,
    eventKey: `${config.id}:${key}`, kind: 'human_admission' as const,
    sources: [{ kind: 'message' as const, id: ids.thread, revision: 'message-version', rootId: ids.thread, epoch: 0 }] })
  try {
    const captures = Array.from({ length: 5 }, (_, index) => input(String(index)))
    await Promise.all(captures.map((capture) => prisma.$transaction((tx) =>
      appendLearningEvidence(tx, capture, resolution))))
    await prisma.$transaction((tx) => appendLearningEvidence(tx, captures[0]!, resolution))
    const stream = await prisma.learningEvidenceStream.findFirstOrThrow({ where: { cohortId: config.id } })
    const events = await prisma.learningEvidenceEvent.findMany({ where: { streamId: stream.id }, orderBy: { sequence: 'asc' } })
    assert.equal(stream.nextSequence, 5n)
    assert.equal(stream.reviewedThrough, 0n)
    assert.deepEqual(events.map((event) => event.sequence), [1n, 2n, 3n, 4n, 5n])
    assert.equal(await prisma.learningReview.count({ where: { streamId: stream.id } }), 5)
    assert.equal(await prisma.queueJob.count({ where: { topic: LEARNING_REVIEW_TOPIC,
      idempotencyKey: { startsWith: `learning-review:${config.id}:` } } }), 5)
    assert.equal(JSON.stringify(events.map((event) => event.actorContext)).includes('must-not-be-retained'), false)
    assert.equal('roles' in (events[0]!.actorContext as { actor: object }).actor, false)
    await assert.rejects(prisma.$transaction(async (tx) => {
      await appendLearningEvidence(tx, input('rolled-back'), resolution)
      throw new Error('source writer rejected')
    }), /source writer rejected/)
    assert.equal(await prisma.learningEvidenceEvent.count({ where: { streamId: stream.id } }), 5)
    assert.equal(await prisma.queueJob.count({ where: { topic: LEARNING_REVIEW_TOPIC,
      idempotencyKey: { startsWith: `learning-review:${config.id}:` } } }), 5)
  } finally {
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `learning-review:${config.id}:` } } })
    await prisma.learningCohort.delete({ where: { id: config.id } })
    await prisma.$disconnect()
  }
})

databaseTest('bounded request handles freshly check each revision audience on every callback', async () => {
  const prisma = new PrismaClient()
  const { ids, actor, cohort } = fixture()
  const source: MemorySource = { kind: 'artifact', id: randomUUID(), rootId: '', revision: 'artifact-v1', epoch: 0 }
  source.rootId = source.id
  const binding: MemoryBinding = { subject: 'external-subject', organizationId: 'external-org', teamId: 'external-team',
    tokenVersion: 7, localOrganizationId: ids.org, localTeamId: ids.team, agentId: ids.agent,
    requestId: actor.actionContext.requestId, runId: null, destinationId: `knowledge:${ids.agent}`,
    operation: 'memory.read', bodyHash: requestHash({ endpoint: 'discover', body: {} }), grantId: randomUUID() }
  await prisma.learningSourceGrant.create({ data: { id: binding.grantId, binding: binding as Prisma.InputJsonObject,
    actorContext: freezeRememberActor(actor) as Prisma.InputJsonObject, request: { endpoint: 'discover', cohort: null },
    checksRemaining: 3, expiresAt: new Date(Date.now() + 30_000) } })
  const request = { binding, cohort: null, processorId: null, sources: [], revisionSources: [
    { revisionId: 'personal-version', cohort, sources: [source] },
    { revisionId: 'shared-version', cohort: { ...cohort, scope: 'shared' as const,
      subject: null, teamId: 'external-team' }, sources: [source] },
  ] }
  const input = { ...request, requestHash: requestHash(request) }
  const deps = { prisma, liveAuthority: async () => {}, externalSourceLoader: async () => ({
    source, content: 'private correction', basis: [{ scopeType: 'user' as const, scopeId: ids.user }],
    channelId: source.id, teamId: ids.team, publicChannel: false, humanAuthorId: ids.user,
    disclosureSources: [{ sourceChannelId: source.id, sourceAuthorUserId: ids.user }],
  }) }
  try {
    const decision = await authorizeRememberSources(deps, input)
    assert.deepEqual(decision.allowedRevisionIds, ['personal-version'])
    assert.deepEqual(decision.allowedSources, [source])
    assert.equal(decision.verificationHash, null)
    assert.equal(decision.mayProcess, false)
    const processorRequest = { ...request, processorId: 'registered-jina' }
    const processor = await authorizeRememberSources({ ...deps, authorizeProcessor: async (accepted) => {
      assert.equal(accepted.processorId, 'registered-jina')
      assert.deepEqual(accepted.revisionSources.map((row) => row.revisionId), ['personal-version'])
      assert.deepEqual(accepted.sources, [source])
      return true
    } }, { ...processorRequest, requestHash: requestHash(processorRequest) })
    assert.equal(processor.mayProcess, true)
    const revoked = await authorizeRememberSources({ ...deps, externalSourceLoader: async () => null }, input)
    assert.deepEqual(revoked.allowedRevisionIds, [])
    await assert.rejects(authorizeRememberSources(deps, input), /source_handle_unavailable/)
    await assert.rejects(authorizeRememberSources(deps, { ...input, requestHash: 'f'.repeat(64) }), /request_hash_mismatch/)
  } finally {
    await prisma.learningSourceGrant.delete({ where: { id: binding.grantId } })
    await prisma.$disconnect()
  }
})
