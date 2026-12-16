import assert from 'node:assert/strict'
import { observeTicketDeliveryLocks } from './ticket-delivery-locks.js'
import { randomUUID } from 'node:crypto'

import { bridgeReport, heartbeat, pairKey } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { runTicketWorkSweep } from '../../src/control/ticket-work-sweep.js'
import { pickUp, ticketOwnerKey, withMachinesWorld } from './ticket-work-machines-fixture.js'
import { runDatabaseTest } from './support.js'

const HOUR = 3_600_000

runDatabaseTest('legacy queued work resumes once even while its computer is offline and its policy is retired', async () => {
  await withMachinesWorld(['Minis'], async (world, prisma) => {
    const ticket = await pickUp(prisma, world, 'Waits for a computer', new Set())
    await prisma.agentTicketWork.update({ where: { id: ticket.work.id }, data: {
      status: 'queued', policyId: world.policyId, queuePosition: 1, stateReason: 'queued_no_free_machine',
    } })
    await prisma.executor.update({ where: { id: world.machines[0]! }, data: { status: 'offline' } })
    await prisma.executorStandingPolicy.update({ where: { id: world.policyId }, data: {
      status: 'ended', endedAt: new Date(), endedReason: 'replaced',
    } })
    const observed = observeTicketDeliveryLocks(prisma, world.triggerId)
    await runTicketWorkSweep(observed)
    await runTicketWorkSweep(observed)
    const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.work.id } })
    assert.deepEqual([work.status, work.executorId, work.queuePosition], ['active', null, null])
    assert.equal(await prisma.agentTriggerDelivery.count({ where: {
      triggerId: world.triggerId, dedupeKey: `project-manager-migration:${work.id}`,
    } }), 1)
  })
})

runDatabaseTest('a legacy queued ticket whose author lost board access ends and closes its original session', async () => {
  await withMachinesWorld(['Minis'], async (world, prisma) => {
    const [minis] = world.machines as [string]
    const orphan = await pickUp(prisma, world, 'Its author leaves', new Set())
    const sessionId = randomUUID()
    await prisma.agentTicketWork.update({ where: { id: orphan.work.id }, data: {
      status: 'queued', executorId: minis, policyId: world.policyId, sessionIds: [sessionId],
    } })
    await prisma.projectMember.deleteMany({ where: { projectId: world.projectId, userId: world.colleagueId } })
    await runTicketWorkSweep(prisma)
    const lost = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: orphan.work.id } })
    assert.deepEqual([lost.status, lost.stateReason], ['cancelled', 'mover_lost_access'])
    const closes = await prisma.executorCodingSessionCloseRequest.findMany({
      where: { executorId: minis, sessionId }, select: { reason: true },
    })
    assert.deepEqual(closes, [{ reason: 'mover_lost_access' }])
  })
})

runDatabaseTest('a close that waits for its machine outlives the day a close request is otherwise kept', async () => {
  await withMachinesWorld(['Minis'], async (world, prisma) => {
    const [minis] = world.machines as [string]
    const ownerKey = ticketOwnerKey(world, { executorId: minis, policyId: world.policyId, taskId: randomUUID() })
    const [reassigned, suspended] = [randomUUID(), randomUUID()]
    const dayAgo = new Date(Date.now() - 25 * HOUR)
    for (const [sessionId, reason] of [[reassigned, 'machine_reassigned'], [suspended, 'policy_suspended']] as const) {
      await prisma.executorCodingSessionCloseRequest.create({ data: {
        createdAt: dayAgo, executorId: minis, ownerKey, reason, sessionId } })
    }
    // Back after more than a day, both sessions still running there.
    const key = await pairKey(prisma, minis)
    await heartbeat(prisma, {
      executorId: minis, key,
      localMcp: bridgeReport([reassigned, suspended].map((sessionId) => ({ ownerKey, sessionId }))),
    })
    const rows = await prisma.executorCodingSessionCloseRequest.findMany({
      where: { executorId: minis }, select: { reason: true, resolvedAt: true },
    })
    const open = (reason: string) => rows.find((row) => row.reason === reason)?.resolvedAt === null
    assert.equal(open('policy_suspended'), false, 'a day old: settled, as before')
    assert.equal(open('machine_reassigned'), true, 'it waits until a report shows its session done')
  })
})
