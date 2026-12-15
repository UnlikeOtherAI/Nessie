import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { allowKelpieDevice, createKelpieJob, readKelpieJob, revokeKelpieDevice } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { sweepKelpieGateway } from '../src/services/kelpie-housekeeping.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('gateway sweep settles a persisted stop after allow leaves the device offline', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  await revokeKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  await allowKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  const device = await f.prisma.kelpieDevice.findUniqueOrThrow({ where: { id: f.connection.deviceId } })
  assert.equal(device.revokedAt, null)
  assert.equal(device.lifecycle, 'ready')
  assert.ok(device.lastSeenAt.getTime() < Date.now() - 35_000)
  const outcomes: string[] = []
  await sweepKelpieGateway(f.prisma, f.ring, async (_tx, row) => {
    if (row.id === job.id) outcomes.push(row.state)
  })
  const result = await readKelpieJob(f.prisma, f.ring,
    { owner: f.owner, teamId: f.team.id, jobId: job.id })
  assert.equal(result.state, 'cancelled')
  assert.equal(result.output, null)
  assert.deepEqual(outcomes, ['cancelled'])
})

dbTest('gateway recovery rotates denied oldest waiters and delivers the thirty-third completion', async t => {
  const f = await kelpieFixture(t)
  const ids: string[] = []
  for (let index = 0; index < 33; index++) {
    const job = await createKelpieJob(f.prisma, f.ring, { ...f.input, toolCallId: randomUUID() })
    await f.prisma.kelpieJob.update({ where: { id: job.id }, data: {
      status: 'completed', finishedAt: new Date(Date.now() - 60_000 + index),
    } })
    ids.push(job.id)
  }
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'waiting_input' } })
  await f.prisma.runCheckpoint.create({ data: { organizationId: f.org.id, runId: f.run.id,
    agentId: f.agent.id, threadId: f.thread.id, reason: 'kelpie_result', note: 'Synthetic parked waiter' } })
  const denied = new Set(ids.slice(0, 32))
  const delivered: string[] = []
  const recover: Parameters<typeof sweepKelpieGateway>[2] = async (tx, row) => {
    if (denied.has(row.id)) throw new Error('Synthetic authority unavailable')
    if (row.id === ids[32]) {
      await tx.kelpieJob.update({ where: { id: row.id }, data: { resumedRunId: randomUUID() } })
      delivered.push(row.id)
    }
  }
  await assert.rejects(sweepKelpieGateway(f.prisma, f.ring, recover), /recovery record was unavailable/)
  assert.deepEqual(delivered, [])
  const attempts = await f.prisma.kelpieJob.findMany({ where: { id: { in: ids } } })
  assert.equal(attempts.filter(row => row.lastRecoveryAttemptAt !== null).length, 32)
  assert.equal(attempts.find(row => row.id === ids[32])!.lastRecoveryAttemptAt, null)
  await assert.rejects(sweepKelpieGateway(f.prisma, f.ring, recover), /recovery record was unavailable/)
  assert.deepEqual(delivered, [ids[32]])
  assert.ok((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: ids[32] } })).resumedRunId)
})
