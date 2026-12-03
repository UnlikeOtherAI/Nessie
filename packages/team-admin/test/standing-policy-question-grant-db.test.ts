import assert from 'node:assert/strict'
import test from 'node:test'
import { EXECUTOR_HEARTBEAT_INTERVAL_MS, LOCAL_MCP_REFRESH_INTERVAL_MS } from '@nessie/schemas'

import { EXECUTOR_HEARTBEAT_FRESHNESS_MS, readGrantedTicketQuestionReport, TICKET_QUESTION_REPORT_STALE } from '@nessie/db'

import { bridgeReport, confirmPolicy, enableTicketQuestionWakeGrant, heartbeat, pairKey } from './standing-policy-binding-fixture.js'
import { seedStandingPolicyWorld, testPrisma } from './standing-policy-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ticket question reports follow the live private machine grant and reviewed configuration', async () => {
  const prisma = testPrisma()
  const world = await seedStandingPolicyWorld(prisma)
  try {
    const machineId = await world.machine()
    await confirmPolicy(world, [machineId])
    const taskId = await world.task('Review the outstanding question')
    const input = { machineId, taskId, agentId: world.agentId, ownerUserId: world.authorId,
      organizationId: world.organizationId }
    const read = () => prisma.$transaction(tx => readGrantedTicketQuestionReport(tx, input))
    const now = new Date()
    const report = bridgeReport([], now)
    const key = await pairKey(prisma, machineId)
    await heartbeat(prisma, { executorId: machineId, key, localMcp: report, now })
    assert.equal(await read(), null, 'ticket questions require a reviewed opt-in')
    await enableTicketQuestionWakeGrant(prisma, machineId)
    assert.deepEqual(await read(), report)

    const cachedAt = new Date(now.getTime() - 115_000)
    const cachedReport = bridgeReport([], cachedAt)
    await heartbeat(prisma, { executorId: machineId, key, localMcp: cachedReport })
    assert.deepEqual(await read(), cachedReport, 'a normal two-minute probe cycle stays usable between heartbeats')

    const stale = new Date(now.getTime() - EXECUTOR_HEARTBEAT_FRESHNESS_MS - 1)
    await prisma.executor.update({ where: { id: machineId }, data: { lastSeenAt: stale } })
    assert.equal(await read(), TICKET_QUESTION_REPORT_STALE, 'online status can outlive the last heartbeat')
    const expiredProbe = new Date(Date.now() - LOCAL_MCP_REFRESH_INTERVAL_MS - EXECUTOR_HEARTBEAT_INTERVAL_MS - 1)
    await prisma.executor.update({ where: { id: machineId }, data: { localMcp: bridgeReport([], expiredProbe) } })
    await heartbeat(prisma, { executorId: machineId, key, localMcp: [{
      server: 'coding-sessions', available: true, observedAt: new Date().toISOString(),
    }] })
    assert.equal(await read(), TICKET_QUESTION_REPORT_STALE, 'an incomplete probe retained an old bridge observation')
    const future = new Date(Date.now() + 3600_000)
    await prisma.executor.update({ where: { id: machineId }, data: { localMcp: bridgeReport([], future) } })
    assert.equal(await read(), TICKET_QUESTION_REPORT_STALE, 'a future bridge observation is unavailable')
    await heartbeat(prisma, { executorId: machineId, key, localMcp: report })
    assert.deepEqual(await read(), report, 'a fresh observation recovers')
    const grant = { executorId_agentId_operationKey: { executorId: machineId, agentId: world.agentId, operationKey: 'mcp.call' } }
    await prisma.executorAgentOperationGrant.update({ where: grant, data: { state: 'denied' } })
    assert.equal(await read(), null)
    await prisma.executorAgentOperationGrant.update({ where: grant, data: { state: 'allowed' } })

    await prisma.executor.update({ where: { id: machineId }, data: { ownerPausedAt: new Date() } })
    assert.equal(await read(), null)
    await prisma.executor.update({ where: { id: machineId }, data: { ownerPausedAt: null } })
    assert.deepEqual(await read(), report)
    await world.proposeRevision(machineId, 2, 'sha256:' + '2'.repeat(64))
    assert.equal(await read(), null, 'a pending replacement supersedes the older active revision')
    await prisma.executorCapabilityRevision.update({ where:
      { executorId_revision: { executorId: machineId, revision: 2 } },
      data: { reviewStatus: 'active', reviewedByUserId: world.authorId } })
    assert.equal(await read(), null, 'the new reviewed revision withdrew question access')
  } finally {
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
})
