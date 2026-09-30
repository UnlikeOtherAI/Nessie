import assert from 'node:assert/strict'
import { appendLearningEvidence, rememberMessageRevision } from '@nessie/memory'
import type { LearningInput, LearningReceipt } from '@remember-ninja/learning'
import { executeLearningReview } from '../../src/run/learning-review.js'
import { captureRunLearningEvidence } from '../../src/run/learning-run-evidence.js'
import { writeRunStatusWithLearning } from '../../src/run/execute/run-status-write.js'
import { learningFixture, learningClient, scriptedLearning } from '../learning-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('a private human correction reaches a canonical receipt; queue completion alone cannot advance evidence', async t => {
  const f = await learningFixture(t)
  const source = { kind: 'message' as const, id: f.message.id, rootId: f.message.id, epoch: 0,
    revision: rememberMessageRevision(f.message) }
  const captured = await f.prisma.$transaction(tx => appendLearningEvidence(tx, {
    actorContext: f.payload.actorContext, agentId: f.native.agentId, threadId: f.native.threadId,
    eventKey: `message:${source.id}`, kind: 'human_admission', sources: [source],
  }))
  const evidenceId = `message:${source.id}:${source.revision}`
  let authority: unknown
  let storedReceipt: LearningReceipt | null = null
  const client = learningClient((endpoint, body) => {
    if (endpoint === 'receipt') return storedReceipt
    if (endpoint === 'fence') return { acknowledged: true }
    if (endpoint === 'discover') return { descriptors: [] }
    assert.equal(endpoint, 'admit')
    const admission = body as LearningInput<'admit'>
    assert.equal(admission.proposal?.role, 'preference')
    assert.deepEqual(admission.sources.map(value => value.source), [source])
    storedReceipt = { reviewId: admission.reviewId, idempotencyKey: admission.idempotencyKey, epoch: admission.epoch,
      disposition: 'committed', revisionId: 'canonical-revision', window: admission.window,
      contiguousThrough: admission.window.throughSequence, committedAt: Date.now() }
    return storedReceipt
  })
  const infer = scriptedLearning([
    { instructionIds: [evidenceId] },
    { transition: 'new-document', role: 'preference', markdown: '# Account\nVerify the intended account before work.',
      applicability: 'This person’s browser work', uncertainty: 0.4, evidenceIds: [evidenceId],
      outcomeEvidenceIds: [], supersedes: [] },
    { verdict: 'accepted', supportedEvidenceIds: [evidenceId], reasons: ['An explicit personal correction.'] },
  ])
  await executeLearningReview({ prisma: f.prisma, infer, clientFactory: (_deps, context) => {
    authority = context.admission ?? authority
    return client
  }, sourceOverrides: { authorize: async () => {}, loadSource: async () => ({
    source, content: f.message.content, basis: [], channelId: f.native.channelId, teamId: f.native.teamId,
    publicChannel: false, humanAuthorId: f.native.ownerId,
    disclosureSources: [{ sourceChannelId: f.native.channelId, sourceAuthorUserId: f.native.ownerId }],
  }) } }, { schemaVersion: 1, reviewId: captured.reviewId }, 1)
  const review = await f.prisma.learningReview.findUniqueOrThrow({
    where: { id: captured.reviewId! }, include: { stream: true },
  })
  assert.equal(review.status, 'committed')
  assert.equal(review.stream.reviewedThrough, 1n)
  assert.equal((authority as { mayActivate: boolean }).mayActivate, true)
  // A replay never extracts or writes another candidate.
  await executeLearningReview({ prisma: f.prisma, infer: async () => { throw new Error('must not repeat') } },
    { schemaVersion: 1, reviewId: captured.reviewId }, 2)
  // Simulate a lost local receipt after the canonical admission committed.
  await f.prisma.learningReview.update({ where: { id: captured.reviewId! },
    data: { status: 'retryable_failure', receiptId: null } })
  await f.prisma.learningEvidenceStream.update({ where: { id: review.streamId }, data: { reviewedThrough: 0 } })
  await executeLearningReview({ prisma: f.prisma, clientFactory: () => client,
    infer: async () => { throw new Error('acknowledged review must not repeat inference') },
    sourceOverrides: { authorize: async () => {}, loadSource: async () => ({ source,
      content: f.message.content, basis: [], channelId: f.native.channelId, teamId: f.native.teamId,
      publicChannel: false, humanAuthorId: f.native.ownerId, disclosureSources: [],
    }) } }, { schemaVersion: 1, reviewId: captured.reviewId }, 2)
  const recovered = await f.prisma.learningReview.findUniqueOrThrow({
    where: { id: captured.reviewId! }, include: { stream: true },
  })
  assert.equal(recovered.status, 'committed')
  assert.equal(recovered.stream.reviewedThrough, 1n)
})

runDatabaseTest('failed attempts persist ordinary evidence atomically without claiming browser task success', async t => {
  const f = await learningFixture(t)
  await f.prisma.queueJob.create({ data: { topic: 'run.execute', payload: f.payload, status: 'pending' } })
  await assert.rejects(f.prisma.$transaction(async tx => {
    await tx.run.update({ where: { id: f.native.runId }, data: { status: 'failed' } })
    await captureRunLearningEvidence(tx, { runId: f.native.runId, status: 'failed' })
    throw new Error('rollback terminal write')
  }), /rollback terminal write/)
  assert.equal(await f.prisma.learningReview.count({ where: { stream: { cohortId: f.configuration.id } } }), 0)
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.native.runId } })).status, 'running')
  await f.prisma.$transaction(async tx => {
    await tx.run.update({ where: { id: f.native.runId }, data: { status: 'failed' } })
    await captureRunLearningEvidence(tx, { runId: f.native.runId, status: 'failed' })
  })
  const observation = await f.prisma.taskEvent.findFirstOrThrow({
    where: { taskId: f.task.id, eventType: 'learning.run.observed' },
  })
  assert.deepEqual((observation.payload as { taskCompletion: string }).taskCompletion, 'not_independently_verified')
  assert.equal(await f.prisma.learningReview.count({ where: { stream: { cohortId: f.configuration.id } } }), 1)
  const review = await f.prisma.learningReview.findFirstOrThrow({ where: { stream: { cohortId: f.configuration.id } } })
  await assert.rejects(executeLearningReview({ prisma: f.prisma,
    sourceOverrides: { authorize: async () => { throw new Error('revoked fixture identity') } } },
  { schemaVersion: 1, reviewId: review.id }, 1), /revoked fixture identity/)
  assert.equal((await f.prisma.learningReview.findUniqueOrThrow({ where: { id: review.id } })).status, 'retryable_failure')
  const stream = await f.prisma.learningEvidenceStream.findUniqueOrThrow({ where: { id: review.streamId } })
  assert.equal(stream.reviewedThrough, 0n)
})

runDatabaseTest('a fenced executor cannot append terminal learning evidence', async t => {
  const f = await learningFixture(t)
  await f.prisma.run.update({ where: { id: f.native.runId },
    data: { executorToken: '00000000-0000-4000-8000-000000000001' } })
  const count = await writeRunStatusWithLearning(f.prisma, { runId: f.native.runId, status: 'failed',
    token: '00000000-0000-4000-8000-000000000002', data: { status: 'failed' } })
  assert.equal(count, 0)
  assert.equal(await f.prisma.learningReview.count({ where: { stream: { cohortId: f.configuration.id } } }), 0)
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.native.runId } })).status, 'running')
})
