import assert from 'node:assert/strict'
import test from 'node:test'
import { claimCheckpointForRun, resumeSuspendedRun } from '@nessie/team-admin'
import { createKelpieResumeHook } from '../../src/checkpoint-admission.js'
import { kelpieResumeFixture } from '../../../packages/team-admin/test/kelpie-resume.fixture.js'
import { checkpointSearchEvidence } from '../checkpoint-search-evidence.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Kelpie keeps its terminal result and parked waiter until the original evidence can be admitted again', async t => {
  const f = await kelpieResumeFixture(t, createKelpieResumeHook)
  await f.park()
  const checkpoint = () => f.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: f.run.id } })
  const before = await checkpoint()
  const change = await checkpointSearchEvidence(f.prisma, { actor: f.input.resumeState.actorContext,
    userId: f.user.id, questionId: f.input.resumeState.messageId, runId: f.run.id,
    threadId: f.thread.id, channelId: f.thread.channelId })
  assert.equal(await f.prisma.$transaction(tx => claimCheckpointForRun(tx, before, f.run.id)), false,
    'a receipt-free snapshot cannot claim a checkpoint that now carries evidence')
  await assert.rejects(f.prisma.$transaction(tx => resumeSuspendedRun(tx, {
    organizationId: f.org.id, runId: f.run.id, suspendedStatus: 'waiting_input', interactive: true,
    triggerMessageId: f.input.resumeState.messageId, resumeActorContext: f.input.resumeState.actorContext,
    resumedByUserId: null, queueKeyPrefix: 'test:unguarded',
  })), { reason: 'invalid_resume_state' })
  await change('Open until 17:00')
  await f.complete()
  await f.wake()
  const terminal = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.equal(terminal.status, 'completed')
  assert.equal(terminal.resumedRunId, null)
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'waiting_input')
  assert.equal((await checkpoint()).consumedByRunId, null)
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 0)
  await change('Open until 18:00')
  await f.wake()
  await f.wake()
  const successor = (await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId
  assert.ok(successor)
  assert.equal((await checkpoint()).consumedByRunId, successor)
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 1)
  assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: 'run:kelpie:' + successor } }), 1)
})
