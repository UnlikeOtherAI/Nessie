import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { enqueueRunExecution } from '@nessie/db'
import { kelpieResumeFixture as fixture } from './kelpie-resume.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('fast completion persists then resumes once after parking without another model poll', async t => {
  const f = await fixture(t)
  await f.complete()
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId, null)
  await f.park()
  await Promise.all([f.wake(), f.wake(), f.complete()])
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.ok(row.resumedRunId)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  const successors = await f.prisma.run.findMany({ where: { continuationOfRunId: f.run.id } })
  assert.equal(successors.length, 1)
  assert.equal(successors[0]?.principalUserId, f.user.id)
  const queue = await f.prisma.queueJob.findMany({ where: { idempotencyKey: `run:kelpie:${row.resumedRunId}` } })
  assert.equal(queue.length, 1)
  const payload = RunExecuteJobPayloadSchema.parse(queue[0]!.payload)
  assert.deepEqual(payload.preparedToolCalls?.[0]?.arguments, { jobId: f.job.id, action: 'read' })
  assert.equal(payload.actorContext.tenant.teamId, f.team.id)
})

dbTest('authority outage preserves the receipt and resumes from it when authority recovers', async t => {
  const f = await fixture(t)
  await f.park(); f.setAvailable(false)
  await f.complete()
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  f.setAvailable(true); await f.wake()
  assert.ok((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId)
})

for (const block of ['cancel', 'pause', 'epoch', 'grant', 'root_pause'] as const) {
  dbTest(`late browser completion cannot revive a ${block} fence`, async t => {
    const f = await fixture(t)
    await f.park()
    if (block === 'cancel' || block === 'pause') await f.prisma.run.update({ where: { id: f.run.id },
      data: block === 'cancel' ? { cancelRequestedAt: new Date() } : { pauseRequestedAt: new Date() } })
    if (block === 'epoch') await f.prisma.uoaAssuranceCredential.update({
      where: { id: f.proofId }, data: { revokedAt: new Date() } })
    if (block === 'grant') await f.prisma.agent.update({ where: { id: f.agent.id },
      data: { toolPolicy: { kelpie_job: false } } })
    if (block === 'root_pause') {
      const root = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
        status: 'completed', pauseRequestedAt: new Date() } })
      await f.prisma.run.update({ where: { id: f.run.id }, data: { goalBudgetRootRunId: root.id } })
    }
    await f.complete(); await f.wake()
    assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId, null)
    assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 0)
  })
}

dbTest('a busy thread rolls back only the wake and keeps the terminal receipt for retry', async t => {
  const f = await fixture(t)
  await f.park()
  const other = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'pending' } })
  await f.complete()
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'waiting_input')
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).status, 'completed')
  await f.prisma.run.update({ where: { id: other.id }, data: { status: 'completed' } })
  await f.wake()
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 1)
})


dbTest('a healthy successor login cannot replace the revoked original wake source', async t => {
  const f = await fixture(t)
  await f.park(); await f.createSuccessorProof()
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  await f.complete(); await f.wake()
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
})

for (const refusal of ['expired', 'withdrawn'] as const) {
  dbTest(`a ${refusal} original source preserves the terminal receipt without waking`, async t => {
    const f = await fixture(t)
    await f.park()
    if (refusal === 'expired') await f.prisma.uoaAssuranceCredential.update({
      where: { id: f.proofId }, data: { expiresAt: new Date(Date.now() - 1) } })
    else f.withdraw()
    await f.complete(); await f.wake()
    const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
    assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  })
}


dbTest('a later waiter cannot replace the job creating run proof with a healthy successor', async t => {
  const f = await fixture(t)
  const successorId = await f.createSuccessorProof()
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'completed' } })
  const actor = structuredClone(f.input.resumeState.actorContext)
  actor.actionContext.uoaIdentity!.assuranceCredentialId = successorId
  const run = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'waiting_input', triggerMessageId: f.input.resumeState.messageId } })
  const task = await f.prisma.task.create({ data: { organizationId: f.org.id, projectId: f.team.projectId,
    agentId: f.agent.id, runId: run.id, purpose: 'Wait explicitly for a personal browser request.', status: 'in_progress' } })
  await enqueueRunExecution(f.prisma, RunExecuteJobPayloadSchema.parse({ actorContext: actor, taskId: task.id,
    agentId: f.agent.id, runId: run.id, threadId: f.thread.id,
    messageId: f.input.resumeState.messageId, interactive: true }), `kelpie-fixture:${run.id}`)
  await f.prisma.runCheckpoint.create({ data: {
    sources: { version: 1, links: [], investigationReceipts: [] },
    organizationId: f.org.id, agentId: f.agent.id,
    runId: run.id, threadId: f.thread.id, reason: 'kelpie_result', note: 'A later explicit waiter.' } })
  await f.prisma.kelpieJob.update({ where: { id: f.job.id }, data: { waitRunId: run.id,
    resumeState: { ...f.input.resumeState, actorContext: actor } as Prisma.InputJsonValue } })
  await f.complete(); await f.wake()
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: run.id } }), 0)
})


for (const missing of ['proof', 'person_session'] as const) {
  dbTest(`a saved source missing its ${missing} keeps the terminal receipt without repair by a login`, async t => {
    const f = await fixture(t)
    await f.park()
    const state = structuredClone(f.input.resumeState)
    if (missing === 'proof') delete state.actorContext.actionContext.uoaIdentity!.assuranceCredentialId
    else state.actorContext.actionContext.agentCredentialId = randomUUID()
    await f.prisma.kelpieJob.update({ where: { id: f.job.id }, data: {
      resumeState: JSON.parse(JSON.stringify(state)) as Prisma.InputJsonValue } })
    await f.complete(); await f.wake()
    const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
    assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  })
}
