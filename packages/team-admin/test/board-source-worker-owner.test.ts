import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'

import { applyInboundItem } from '../src/board-source-apply.js'
import type { BoardSourceWriteBack } from '../src/board-source-writeback.js'
import { assignProjectTask } from '../src/project-task-assignment.js'
import {
  actor, cleanup, item, mirror, providerOwner, runDatabaseTest, seed, startWork, type Seed,
} from './board-source-local-worker-fixture.js'

// The provider shows somebody other than the worker's owner.
const colleague = { externalUserId: 'provider-colleague', displayName: 'Provider colleague' }

const assignWorker = (prisma: PrismaClient, s: Seed, taskId: string, writeBack: BoardSourceWriteBack) =>
  assignProjectTask(prisma, {
    taskId, organizationId: s.organizationId, actorContext: actor(s),
    assigneeAgentId: s.agentId, origin: { kind: 'session' },
  }, writeBack)

const noWrite: BoardSourceWriteBack = { apply: async () => { assert.fail('No provider write expected') } }

runDatabaseTest('assigning a private worker hands the provider issue to its owner', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'read_write')
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { ctx, taskId } = await mirror(prisma, s, colleague)
  const changes: unknown[] = []
  // The provider's echo re-projects the ticket to its owner before the local
  // assignment, as a managed board's confirmed write does.
  const result = await assignWorker(prisma, s, taskId, { apply: async ({ change }) => {
    changes.push(change)
    await applyInboundItem(prisma, ctx, item({ assignee: providerOwner, updatedAt: '2026-09-03T00:00:00.000Z' }))
    return { ok: true }
  } })
  assert.ok(!('error' in result))
  assert.deepEqual(changes, [{ assigneeExternalUserId: providerOwner.externalUserId }])
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, include: { externalLink: true } })
  assert.equal(task.assigneeAgentId, s.agentId)
  assert.equal(task.assigneeUserId, null)
  assert.equal(task.externalLink?.localAgentAssignment, true)
  assert.equal(task.externalLink?.remoteAssigneeExternalId, providerOwner.externalUserId)
  const event = await prisma.taskEvent.findFirstOrThrow({
    where: { taskId, eventType: 'assigned', payload: { path: ['sourceLocalAssignment'], equals: true } },
  })
  assert.equal((event.payload as Record<string, unknown>).sourceAssigneeExternalId, providerOwner.externalUserId)
  // The provider now shows the owner, so polling keeps the worker on it.
  const work = await startWork(prisma, s, taskId)
  await applyInboundItem(prisma, ctx, item({ assignee: providerOwner, title: 'Edited upstream',
    updatedAt: '2026-09-04T00:00:00.000Z' }))
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'active')
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).assigneeAgentId, s.agentId)
})

runDatabaseTest('a refused owner handoff leaves the ticket as it was', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'read_write')
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { taskId } = await mirror(prisma, s, colleague)
  const events = await prisma.taskEvent.count({ where: { taskId } })
  const refusal = { error: 'SOURCE_UNAVAILABLE', detail: 'Linear could not be reached.' } as const
  assert.deepEqual(await assignWorker(prisma, s, taskId, { apply: async () => refusal }), refusal)
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, include: { externalLink: true } })
  assert.equal(task.assigneeAgentId, null)
  assert.equal(task.externalLink?.localAgentAssignment, false)
  assert.equal(task.externalLink?.remoteAssigneeExternalId, colleague.externalUserId)
  assert.equal(await prisma.taskEvent.count({ where: { taskId } }), events)
})

runDatabaseTest('assignment prepares its attention audience after provider write-back', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'read_write')
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { taskId } = await mirror(prisma, s, colleague)
  let providerWriteFinished = false
  const result = await assignProjectTask(prisma, {
    taskId, organizationId: s.organizationId, actorContext: actor(s),
    assigneeUserId: s.userId,
    prepareAssignmentAttention: async () => {
      assert.equal(providerWriteFinished, true)
      return async () => {}
    },
  }, { apply: async () => {
    providerWriteFinished = true
    return { ok: true }
  } })
  assert.ok(!('error' in result))
  assert.equal(providerWriteFinished, true)
})

for (const reason of ['read-only source', 'unlinked owner', 'shared worker'] as const) {
  runDatabaseTest(`a ${reason} keeps the assignment local`, async (t) => {
    const prisma = new PrismaClient()
    const s = await seed(prisma, reason === 'read-only source' ? 'read_only' : 'read_write')
    t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
    const { taskId } = await mirror(prisma, s, colleague)
    if (reason === 'unlinked owner') {
      await prisma.boardSourceIdentityLink.deleteMany({ where: { organizationId: s.organizationId } })
    }
    if (reason === 'shared worker') {
      await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'team' } })
    }
    assert.ok(!('error' in await assignWorker(prisma, s, taskId, noWrite)))
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, include: { externalLink: true } })
    assert.equal(task.assigneeAgentId, s.agentId)
    assert.equal(task.externalLink?.localAgentAssignment, true)
    assert.equal(task.externalLink?.remoteAssigneeExternalId, colleague.externalUserId)
  })
}
