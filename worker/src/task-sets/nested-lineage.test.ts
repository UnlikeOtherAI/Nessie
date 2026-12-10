import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { seedTaskSetRecoveryFixture } from './recovery-fixture.js'
import { claimTaskSetItem } from './admission.js'
import { claimRunExecution, runTriggerContributorsAreCurrent } from '@nessie/db'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('direct attempts bind the admitted controller and refuse a revoked occurrence', async t => {
  const f = await seedTaskSetRecoveryFixture(t)
  const set = await f.createAdmitted({ maxAttempts: 3 })
  const claim = await claimTaskSetItem(f.prisma, set.id)
  assert.ok(claim && !('blocked' in claim))
  const [row] = await f.prisma.$queryRaw<Array<{
    lineage: { triggerId: string; rootTriggerId: string; rootDeliveryId: string; responsibleSubject: string }
    source: string
  }>>`SELECT receipt.nested_lineage AS lineage, delivery.source
    FROM task_set_attempts attempt
    JOIN independent_run_admission_receipts receipt ON receipt.run_id = attempt.run_id
    JOIN agent_trigger_deliveries delivery ON delivery.id = (receipt.nested_lineage->>'deliveryId')::uuid
    WHERE attempt.id = ${claim.attempt.id}::uuid`
  assert.ok(row)
  const token = randomUUID()
  assert.equal((await claimRunExecution(f.prisma, claim.attempt.runId, token)).claimed, true)
  const started = await f.prisma.run.findUniqueOrThrow({ where: { id: claim.attempt.runId } })
  assert.equal(started.executorToken, token)
  assert.ok(started.startedAt)
  assert.equal(row.source, 'nested_agent_start')
  assert.notEqual(row.lineage.triggerId, row.lineage.rootTriggerId)
  assert.equal(row.lineage.responsibleSubject, f.user.id)
  assert.equal(await runTriggerContributorsAreCurrent(f.prisma, claim.attempt.runId), true)
  // Seed the terminal state an interrupted processor leaves before its next claim.
  await f.prisma.$transaction([
    f.prisma.taskSetAttempt.update({ where: { id: claim.attempt.id }, data: { status: 'interrupted' } }),
    f.prisma.run.update({ where: { id: claim.attempt.runId }, data: { status: 'failed', finishedAt: new Date() } }),
    f.prisma.taskSetItem.update({ where: { id: claim.item.id }, data: { status: 'pending', currentAttemptId: null } }),
    f.prisma.taskSet.update({ where: { id: set.id }, data: { currentItemId: null, nextAttemptAt: new Date(0) } }),
  ])
  const retry = await claimTaskSetItem(f.prisma, set.id)
  assert.ok(retry && !('blocked' in retry))
  assert.notEqual(retry.attempt.runId, claim.attempt.runId)
  const [retried] = await f.prisma.$queryRaw<Array<{ lineage: unknown }>>`SELECT nested_lineage AS lineage
    FROM independent_run_admission_receipts WHERE run_id = ${retry.attempt.runId}::uuid`
  assert.deepEqual(retried?.lineage, row.lineage)
  await f.prisma.agentTriggerDelivery.update({ where: { id: row.lineage.rootDeliveryId }, data: { status: 'failed' } })
  assert.equal(await runTriggerContributorsAreCurrent(f.prisma, claim.attempt.runId), false)
  assert.equal(await runTriggerContributorsAreCurrent(f.prisma, retry.attempt.runId), false)
  const unadmitted = await f.create()
  await assert.rejects(claimTaskSetItem(f.prisma, unadmitted.id), /independent_run_admission_required/)
  assert.equal(await f.prisma.taskSetAttempt.count({ where: { item: { taskSetId: unadmitted.id } } }), 0)
})
