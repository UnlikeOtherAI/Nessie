import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { appendLearningEvidence, LEARNING_REVIEW_TOPIC, rememberMessageRevision } from '@nessie/memory'
import { rememberCallbackFixture } from './helpers/remember-callback-fixture.js'

test('ordinary admitted source capture commits concurrent evidence, cursor and original queue authority atomically', async () => {
  const f = await rememberCallbackFixture()
  try {
    const home = await f.scope(async () => {
      const project = await f.prisma.project.create({ data: { organizationId: f.ids.org, name: 'Evidence fixture' } })
      const channel = await f.prisma.channel.create({ data: { organizationId: f.ids.org, teamId: f.ids.team,
        projectId: project.id, label: 'Own evidence', slug: randomUUID(), type: 'dm', visibility: 'private',
        dmKey: `agent:${f.ids.org}:${f.ids.user}:${f.ids.agent}` } })
      await f.prisma.channelMember.create({ data: { channelId: channel.id, userId: f.ids.user } })
      await f.prisma.agentBinding.create({ data: { channelId: channel.id, agentId: f.ids.agent } })
      const thread = await f.prisma.thread.create({ data: { channelId: channel.id, agentId: f.ids.agent } })
      const message = await f.prisma.message.create({ data: { threadId: thread.id, userId: f.ids.user,
        role: 'user', content: 'A useful fixture correction' } })
      const config = await f.prisma.learningCohort.create({ data: { organizationId: f.ids.org, userId: f.ids.user,
        agentId: f.ids.agent, teamId: f.ids.team, scope: 'personal', mode: 'remember', policyVersion: 'test-policy' } })
      return { thread, message, config }
    })
    const resolution = { mode: 'remember' as const, cohort: f.cohort, configurationId: home.config.id,
      policyVersion: home.config.policyVersion, unavailableReason: null }
    const input = (key: string) => ({ actorContext: { ...f.actor,
      verification: { challengeId: 'fixture', proof: 'must-not-be-retained' } }, agentId: f.ids.agent,
      threadId: home.thread.id, eventKey: key, kind: 'correction' as const, sources: [{ kind: 'message' as const,
        id: home.message.id, rootId: home.message.id, revision: rememberMessageRevision(home.message), epoch: 0 }] })
    let arrived = 0
    let release!: () => void
    const barrier = new Promise<void>(resolve => { release = resolve })
    const captures = Array.from({ length: 5 }, (_, index) => input(String(index)))
    await Promise.all(captures.map(capture => f.scope(async () => {
      // All five admitted calls overlap before asking the database for the append cursor.
      arrived++
      if (arrived === captures.length) release()
      await barrier
      return f.prisma.$transaction(tx => appendLearningEvidence(tx, capture, resolution))
    })))
    assert.equal(arrived, 5)
    await f.scope(async () => {
      const duplicate = await f.prisma.$transaction(tx => appendLearningEvidence(tx, captures[0]!, resolution))
      assert.equal(duplicate.reviewId, null)
      const stream = await f.prisma.learningEvidenceStream.findFirstOrThrow({ where: { cohortId: home.config.id } })
      const events = await f.prisma.learningEvidenceEvent.findMany({ where: { streamId: stream.id }, orderBy: { sequence: 'asc' } })
      assert.equal(stream.nextSequence, 5n)
      assert.equal(stream.reviewedThrough, 0n)
      assert.deepEqual(events.map(event => event.sequence), [1n, 2n, 3n, 4n, 5n])
      assert.equal(await f.prisma.learningReview.count({ where: { streamId: stream.id } }), 5)
      const where = { topic: LEARNING_REVIEW_TOPIC, idempotencyKey: { startsWith: `learning-review:${home.config.id}:` } }
      const queued = await f.prisma.queueJob.findMany({ where })
      assert.equal(queued.length, 5)
      assert.ok(queued.every(job => job.teamId === f.ids.team && job.authorizerUserId === f.ids.user
        && job.sourceAuthorityKind === 'human_session' && job.sourceAuthorityRef && job.sourceAuthorityFence))
      assert.equal(JSON.stringify(events.map(event => event.actorContext)).includes('must-not-be-retained'), false)
      await assert.rejects(f.prisma.$transaction(async tx => {
        await appendLearningEvidence(tx, input('rolled-back'), resolution)
        throw new Error('source writer rejected')
      }), /source writer rejected/)
      assert.equal(await f.prisma.learningEvidenceEvent.count({ where: { streamId: stream.id } }), 5)
      assert.equal(await f.prisma.queueJob.count({ where }), 5)
    })
  } finally { await f.cleanup() }
})
