import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'

import { lockThreadRunSlot } from '../../src/run/thread-serialization.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, finishRuns, move, newTask, seedTicketWork } from './ticket-work-fixture.js'

// The thread slot must precede the work row in both paths. Observe a real
// waiter before testing the order, even when the worker is slow to start.

runDatabaseTest('a person\'s wake waits for the run slot before it writes the record, so a reminder claim holding the slot finishes', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma, { machineAccess: true })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  // Review keeps the same work record. Moving back wakes it again.
  await move(prisma, s, task.id, s.columns.review)
  await drainTicketJobs(prisma, s, seen)
  await finishRuns(prisma, work.threadId)
  await move(prisma, s, task.id, s.columns.inProgress)
  const back = await prisma.taskEvent.findFirstOrThrow({
    where: { taskId: task.id, eventType: 'column_entered' }, orderBy: { createdAt: 'desc' },
  })

  // A reminder's claim: it holds the thread's run slot, and then wants the record.
  let slotHeld!: () => void
  const holding = new Promise<void>((resolve) => { slotHeld = resolve })
  const claim = prisma.$transaction(async (tx) => {
    await lockThreadRunSlot(tx, { agentId: s.agentId, threadId: work.threadId })
    slotHeld()
    // This transaction holds only the slot. Wait just until PostgreSQL sees
    // another session blocked on it, leaving the wake its normal query budget.
    const deadline = Date.now() + 10_000
    for (;;) {
      const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_locks
          WHERE locktype = 'advisory' AND NOT granted
            AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        ) AS waiting`
      if (row?.waiting) break
      assert.ok(Date.now() < deadline, 'the wake never waited on the reminder run slot')
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    // If the wake already locked the work, fail here instead of deadlocking.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM agent_ticket_work WHERE id = ${work.id}::uuid FOR UPDATE NOWAIT`
    assert.equal(rows[0]?.id, work.id)
  }, { timeout: 30_000 })
  await Promise.race([holding, claim])
  const wake = drainTicketJobs(prisma, s, seen)
  // Release both connections before fixture cleanup, including on a failed assertion.
  for (const result of await Promise.allSettled([claim, wake])) {
    if (result.status === 'rejected') throw result.reason
  }

  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `ticket:${s.triggerId}:${back.id}` } },
  })
  assert.equal(delivery.status, 'delivered', delivery.errorMessage ?? '')
  const resumed = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.deepEqual([resumed.status, resumed.lastWakeReason], ['active', 'ticket_moved'])
})
