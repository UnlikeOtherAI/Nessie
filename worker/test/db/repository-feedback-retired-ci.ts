import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import {
  ensureTicketWorkCheckBack,
  TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE,
} from '@nessie/team-admin'
import { runTicketWorkSweep } from '../../src/control/ticket-work-sweep.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { OTHER_HEAD } from './repository-feedback-host-fixture.js'
import { feedbackRoutingFixture } from './repository-feedback-routing-fixture.js'
import { finishRuns, newTask } from './ticket-work-fixture.js'

/** End-to-end sweep proof: retired open-PR writers keep snapshot + lastChecks current
 * without modifying notified or queuing outbox turns, so new failures/reruns, new heads,
 * and failed reads tighten a 12h blocked_idle reminder back inside 60 minutes. */
export async function testRetiredOpenPrFeedbackTightensBlockedBackoff(t: TestContext) {
  const { db, seed, task, work, writer, host, notices, sweep } = await feedbackRoutingFixture(t, 'github')
  const prereq = await newTask(db, seed)
  await db.taskDependency.create({ data: { taskId: task.id, dependsOnTaskId: prereq.id } })
  const prUrl = writerPullRequestUrl(writer)
  await db.agentTicketWork.update({
    where: { id: work.id },
    data: { pullRequestUrl: prUrl, lastPrState: 'OPEN' },
  })
  // Deliver an initial failed check while the writer is active so `notified` records it.
  host.state.check = 'failure'
  await sweep()
  assert.equal(notices.length, 1)
  await finishRuns(db, work.threadId)

  // Release/archive the writer cleanly (mimicking IE-47), and mark the fixture's historical
  // predecessor writer archived so pendingSettlement does not mask this retired-writer path.
  const relAt = new Date()
  await db.devTicketWriter.updateMany({
    where: { workId: work.id, id: { not: writer.id }, releasedAt: { not: null } },
    data: { shutdown: { archived: true } },
  })
  await db.devTicketWriter.update({
    where: { id: writer.id },
    data: {
      withdrawnAt: relAt, releasedAt: relAt,
      shutdown: { archived: true, threadId: writer.sessionId },
    },
  })
  await db.devThreadLink.update({ where: { id: writer.id }, data: { state: 'closed' } })
  const run = await db.run.findFirstOrThrow({ where: { ticketWorkId: work.id }, select: { id: true } })

  const armBlocked = async (at: Date) => {
    await db.agentReminder.updateMany({
      where: { workId: work.id, status: 'pending' },
      data: { status: 'cancelled', cancelledReason: 'replaced' },
    })
    assert.equal(await ensureTicketWorkCheckBack(db, { workId: work.id, runId: run.id, now: at }), true)
    const [rem] = await db.agentReminder.findMany({ where: { workId: work.id, status: 'pending' } })
    assert.equal(rem?.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)
    return rem!
  }
  const pendingMinutes = async (at: Date) => {
    const [rem] = await db.agentReminder.findMany({ where: { workId: work.id, status: 'pending' } })
    return (rem!.dueAt.getTime() - at.getTime()) / 60_000
  }

  // 1. Unchanged notified failure on retired writer stays at 12h after feedback sweep + ticket-work sweep.
  await sweep()
  assert.equal(notices.length, 1, 'retired writer never dispatches new T3 notices')
  let now = new Date()
  await armBlocked(now)
  await runTicketWorkSweep(db, { now })
  assert.ok(await pendingMinutes(now) > 700, 'unchanged notified failure remains at 12h')

  // 2. Rerun / new failed check run ID on the SAME head tightens back to <=60m without mutating `notified`.
  const beforeFb = (await db.devTicketWriter.findUniqueOrThrow({
    where: { id: writer.id }, select: { feedbackState: true },
  })).feedbackState as Record<string, unknown>
  host.state.checkRunId = 209
  await sweep()
  const afterRerunFb = (await db.devTicketWriter.findUniqueOrThrow({
    where: { id: writer.id }, select: { feedbackState: true },
  })).feedbackState as Record<string, unknown>
  assert.deepEqual(afterRerunFb.notified, beforeFb.notified, 'notified stays untouched for retired writer')
  assert.equal(afterRerunFb.outbox, undefined)
  assert.equal(notices.length, 1)
  await runTicketWorkSweep(db, { now })
  assert.ok(await pendingMinutes(now) <= 60.5, 'new check run failure on same head tightens to <=60m')

  // Restore matching checkRunId so 12h backoff holds again before testing new head.
  host.state.checkRunId = 109
  await sweep()
  now = new Date()
  await armBlocked(now)

  // 3. New head pushed after release (even with passing CI!) tightens back to <=60m.
  host.state.pull.head.sha = OTHER_HEAD
  host.state.check = 'success'
  await sweep()
  await runTicketWorkSweep(db, { now })
  assert.ok(await pendingMinutes(now) <= 60.5, 'new head pushed after release tightens to <=60m')

  // Restore original head + notified failure before testing failed retired read.
  host.state.pull.head.sha = writer.prHead!
  host.state.check = 'failure'
  await sweep()
  now = new Date()
  await armBlocked(now)

  // 4. Host read failure on retired open PR marks unverified, clears lastChecks, and tightens to <=60m.
  host.state.retryAfter = '120'
  await sweep()
  const unverifiedWork = await db.agentTicketWork.findUniqueOrThrow({
    where: { id: work.id }, select: { lastChecks: true },
  })
  assert.equal(unverifiedWork.lastChecks, null)
  await runTicketWorkSweep(db, { now })
  assert.ok(await pendingMinutes(now) <= 60.5, 'failed host read on retired PR tightens to <=60m')
}
