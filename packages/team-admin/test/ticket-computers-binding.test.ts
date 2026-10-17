import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { assertExecutorCommandBindingCurrent, bindTicketExecutors, ensureExecutorLogicalTools } from '@nessie/executor-manage'

import { clearBindings, seatAuthor, wakeRun } from './standing-policy-binding-fixture.js'
import { seedStandingPolicyWorld } from './standing-policy-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ticket work uses every available assigned computer without a standing policy, and revocation fences it', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedStandingPolicyWorld(prisma)
  t.after(async () => { await clearBindings(prisma, world); await world.cleanup(); await prisma.$disconnect() })
  await seatAuthor(prisma, world)
  const logicalTools = await ensureExecutorLogicalTools(prisma, world.organizationId)
  await prisma.agent.update({ where: { id: world.agentId },
    data: { toolPolicy: { [logicalTools.get('mcp.tools')!]: true, [logicalTools.get('mcp.call')!]: true } } })
  const machines = [await world.machine(), await world.machine(), await world.machine({ status: 'offline' })]
  const unassigned = await world.machine()
  for (const executorId of machines) {
    await prisma.executorPrivateAssignment.create({ data: {
      executorId, principalKind: 'agent', agentId: world.agentId, role: 'use',
    } })
    await prisma.executorAgentOperationGrant.createMany({ data: ['mcp.call', 'mcp.tools'].map((operationKey) => ({
      executorId, agentId: world.agentId, operationKey, state: 'allowed', updatedByUserId: world.authorId, authorizationRevision: 1,
    })) })
  }
  const work = await world.work({ status: 'active', taskId: await world.task('Oprav přihlášení, pls') })
  const wake = await wakeRun(prisma, world, work)
  await bindTicketExecutors(prisma, { ...wake, workId: work.id })
  const bindings = await prisma.executorBinding.findMany({ where: { runId: wake.runId } })
  assert.equal(bindings.length, 4, 'two operations on both online assigned computers')
  assert.deepEqual([...new Set(bindings.map((binding) => binding.executorId))].sort(), machines.slice(0, 2).sort())
  assert.ok(bindings.every((binding) => binding.ticketWorkId === work.id && binding.standingPolicyId === null))
  assert.ok(bindings.every((binding) => binding.executorId !== unassigned))
  const bound = bindings[0]!
  const current = await prisma.$transaction((tx) => assertExecutorCommandBindingCurrent(
    tx, bound.id, { authorizationRead: null },
  ))
  assert.equal(current.owner.actorUserId, world.authorId)
  assert.equal(current.owner.contextId, `ticket:${work.id}:${work.taskId}`)
  await prisma.executorPrivateAssignment.deleteMany({ where: { executorId: bound.executorId, agentId: world.agentId } })
  await assert.rejects(prisma.$transaction((tx) => assertExecutorCommandBindingCurrent(
    tx, bound.id, { authorizationRead: null },
  )))
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'active')

  const forged = await wakeRun(prisma, world, work, { kickoffFor: world.triggerId })
  await bindTicketExecutors(prisma, { ...forged, workId: work.id })
  assert.equal(await prisma.executorBinding.count({ where: { runId: forged.runId } }), 0)
})
