import assert from 'node:assert/strict'
import test from 'node:test'

import { readGrantedTicketQuestionReport } from '@nessie/db'

import { confirmPolicy, enableTicketQuestionWakeGrant } from './standing-policy-binding-fixture.js'
import { seedStandingPolicyWorld, testPrisma } from './standing-policy-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ticket question reports follow the live private machine grant and reviewed configuration', async () => {
  const prisma = testPrisma()
  const world = await seedStandingPolicyWorld(prisma)
  try {
    const machineId = await world.machine()
    await confirmPolicy(world, [machineId])
    const taskId = await world.task('Review the outstanding question')
    const input = { machineId, taskId, agentId: world.agentId, ownerUserId: world.authorId, organizationId: world.organizationId }
    const read = () => prisma.$transaction(tx => readGrantedTicketQuestionReport(tx, input))
    const report = [{ server: 'coding-sessions' }]
    await prisma.executor.update({ where: { id: machineId }, data: { localMcp: report } })
    assert.equal(await read(), null, 'ticket questions require a reviewed opt-in')
    await enableTicketQuestionWakeGrant(prisma, machineId)
    assert.deepEqual(await read(), report)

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
    await prisma.executorCapabilityRevision.update({ where: { executorId_revision: { executorId: machineId, revision: 2 } },
      data: { reviewStatus: 'active', reviewedByUserId: world.authorId } })
    assert.equal(await read(), null, 'the new reviewed revision withdrew question access')
  } finally {
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
})
