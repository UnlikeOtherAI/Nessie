import assert from 'node:assert/strict'
import test from 'node:test'
import { hasClaimedExpiredWait } from '@nessie/db'
import { createKelpieJob, pollKelpieCommands, recordKelpieEvent } from '@nessie/runtime/kelpie'
import { expireAppConnection } from './expired-app-connection.fixture.js'
import { claimCheckpointForRun, resumeSuspendedRun } from '@nessie/team-admin'
import { createKelpieResumeHook } from '../../src/checkpoint-admission.js'
import { seedAdmittedChat } from '../../../packages/db/test/chat-launch-fixture.js'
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

dbTest('a reply after app connection expiry can dispatch Kelpie and resume once on the same budget', async t => {
  const f = await kelpieResumeFixture(t, createKelpieResumeHook)
  const { prisma, input, ring, connection } = f
  const scope = { organizationId: f.org.id, agentId: f.agent.id, threadId: f.thread.id }
  const sources = { version: 1, links: [], investigationReceipts: [] }
  const root = f.run.id
  const note = await prisma.runCheckpoint.create({ data: { ...scope, sources,
    runId: root, reason: 'card_response', note: 'Wait for the connection.' } })
  await prisma.run.update({ where: { id: root }, data: { status: 'waiting_input', goalBudgetRootRunId: root } })
  const requestId = await expireAppConnection(prisma, root, f.user.id)
  const message = await prisma.message.create({ data: { threadId: scope.threadId, userId: f.user.id,
    role: 'user', content: 'Check the public hours in the browser instead.' } })
  const reply = await prisma.run.create({ data: { threadId: scope.threadId, agentId: scope.agentId,
    principalUserId: f.user.id, triggerMessageId: message.id, status: 'running', continuationOfRunId: root,
    goalBudgetRootRunId: root } })
  const task = await prisma.task.create({ data: { organizationId: scope.organizationId, projectId: f.team.projectId,
    agentId: scope.agentId, runId: reply.id, purpose: 'Check public hours.', status: 'in_progress' } })
  assert.equal(await prisma.$transaction(tx => claimCheckpointForRun(tx, note, reply.id)), true)
  await f.enqueueWaiter(reply.id, task.id, message.id, input.resumeState.actorContext)
  const job = await createKelpieJob(prisma, ring, { ...input, runId: reply.id,
    resumeState: { ...input.resumeState, messageId: message.id } })
  await prisma.runCheckpoint.create({ data: { ...scope, sources,
    runId: reply.id, reason: 'kelpie_result', note: 'Wait for the browser result.' } })
  await prisma.run.update({ where: { id: reply.id }, data: { status: 'waiting_input' } })

  const commands = () => pollKelpieCommands(prisma, ring, connection)
  await prisma.run.update({ where: { id: root }, data: { pauseRequestedAt: new Date() } })
  assert.deepEqual(await commands(), [])
  await prisma.run.update({ where: { id: root }, data: { pauseRequestedAt: null } })
  const frames = await commands()
  assert.equal(frames?.length, 1, 'the failed root cannot send its own job')
  const frame = frames?.[0]
  assert.ok(frame?.type === 'command' && frame.jobId === job.id)
  const complete = () => recordKelpieEvent(prisma, ring, connection, {
    type: 'event', generation: connection.generation, jobId: job.id, attemptId: frame.attemptId, seq: 2,
    state: 'completed', output: { answer: 'Open until 18:00', sourceUrl: 'https://example.test/hours' },
  }, f.hook)
  await complete()
  await complete()
  const { resumedRunId } = await prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.ok(resumedRunId)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: reply.id } }), 1)
  assert.equal(await hasClaimedExpiredWait(prisma, root, resumedRunId), true)
  // A new steer on the parent is not a prerequisite for the already admitted successor.
  const steer = await prisma.message.create({ data: { threadId: scope.threadId,
    userId: f.user.id, role: 'user', content: 'Check the hours on Sunday too.' } })
  const { delivery } = await prisma.$transaction(tx => seedAdmittedChat(tx, {
    actorContext: input.resumeState.actorContext, agentId: scope.agentId, channelId: f.thread.channelId,
    messageId: steer.id, principalUserId: f.user.id, threadId: scope.threadId,
  }))
  await prisma.independentRunAdmissionReceipt.update({ where: { runId: reply.id },
    data: { triggerDeliveryIds: { push: delivery.triggerDeliveryId } } })
  const child = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: resumedRunId } })
  assert.equal(child.triggerDeliveryIds.includes(delivery.triggerDeliveryId), false)
  assert.equal(await hasClaimedExpiredWait(prisma, root, resumedRunId), true)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: root } })).status, 'failed')
  const request = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
  assert.equal(request.status, 'expired')
  assert.equal(request.continuationRunId, null)
})
