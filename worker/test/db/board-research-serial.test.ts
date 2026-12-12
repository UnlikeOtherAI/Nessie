import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { dispatchBoardResearch } from '../../src/control/board-research-dispatch.js'
import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import { recordTaskEvent } from '@nessie/team-admin'
import { boardResearchFixture } from './board-research-fixture.js'

/** Both real PostgreSQL transactions enter before either tries the advisory claim. */
const overlapping = (prisma: PrismaClient) => {
  let arrivals = 0
  let release!: () => void
  const barrier = new Promise<void>(resolve => { release = resolve })
  return new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (fn: Parameters<PrismaClient['$transaction']>[0], options: object) => target.$transaction(async tx => {
      arrivals++
      if (arrivals === 2) release()
      await barrier
      return (fn as (db: typeof tx) => Promise<unknown>)(tx)
    }, options)
  } })
}

test('competing pickups claim one whole company; default agent-origin rule is still refused', async t => {
  const f = await boardResearchFixture(t)
  const first = await f.company('First company')
  await f.company('Second company')
  const db = overlapping(f.prisma)
  const job = { organizationId: f.organization.id, triggerId: f.trigger.id }
  await Promise.all([dispatchBoardResearch(db, job, f.authority.admission),
    dispatchBoardResearch(db, job, f.authority.admission)])
  const work = await f.prisma.agentTicketWork.findMany({ where: { agentId: f.researcher.id } })
  assert.equal(work.length, 1)
  assert.equal(work[0]!.taskId, first.id)
  assert.equal(work[0]!.startedByUserId, null)
  assert.deepEqual(work[0]!.boardResearchAuthorization, f.authorization)
  const run = await f.prisma.run.findFirstOrThrow({ where: { ticketWorkId: work[0]!.id } })
  assert.equal(run.principalUserId, null)
  const event = await f.prisma.taskEvent.findFirstOrThrow({ where: { taskId: first.id, eventType: 'created' } })
  await dispatchTicketEvent(f.prisma, { organizationId: f.organization.id, taskEventId: event.id },
    { humanAuthorityAdmission: f.authority.admission })
  await dispatchBoardResearch(f.prisma, job, f.authority.admission)
  assert.equal(await f.prisma.agentTicketWork.count({ where: { agentId: f.researcher.id } }), 1)
  // The coordinator's ordinary Review rule cannot start on an unrelated agent event.
  const other = await f.company('Unapproved agent', randomUUID())
  await f.prisma.task.update({ where: { id: other.id }, data: { status: 'review' } })
  await f.prisma.taskBoardPlacement.update({ where: { taskId_boardId: { taskId: other.id, boardId: f.board.id } },
    data: { columnId: f.review.id } })
  const created = await f.prisma.$transaction(tx => recordTaskEvent(tx, { taskId: other.id,
    eventType: 'column_entered', scope: { organizationId: f.organization.id, projectId: f.project.id },
    payload: { by: `agent:${f.researcher.id}`, origin: { kind: 'agent', agentId: f.researcher.id, runId: run.id },
      fromColumnId: f.pickup.id, toColumnId: f.review.id } }))
  await dispatchTicketEvent(f.prisma, { organizationId: f.organization.id, taskEventId: created.id },
    { humanAuthorityAdmission: f.authority.admission })
  const refusal = await f.prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { triggerId_dedupeKey: {
    triggerId: f.receiving.id, dedupeKey: `ticket:${f.receiving.id}:${created.id}` } } })
  assert.equal(refusal.status, 'skipped')
  assert.equal((refusal.payload as { skipReason: string }).skipReason, 'agent_origin')
  assert.equal(await f.prisma.agentTicketWork.count({ where: { agentId: f.coordinator.id } }), 0)
})

test('a finished run and paused rule never advance the company', async t => {
  const f = await boardResearchFixture(t)
  const first = await f.company('First')
  await f.company('Second')
  const job = { organizationId: f.organization.id, triggerId: f.trigger.id }
  await dispatchBoardResearch(f.prisma, job, f.authority.admission)
  await f.prisma.run.updateMany({ where: { agentId: f.researcher.id }, data: { status: 'completed', finishedAt: new Date() } })
  await dispatchBoardResearch(f.prisma, job, f.authority.admission)
  assert.equal(await f.prisma.agentTicketWork.count({ where: { agentId: f.researcher.id } }), 1)
  assert.equal((await f.prisma.agentTicketWork.findFirstOrThrow({ where: { agentId: f.researcher.id } })).taskId, first.id)
  await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: { enabled: false } })
  await dispatchBoardResearch(f.prisma, job, f.authority.admission)
  assert.equal(await f.prisma.agentTicketWork.count({ where: { agentId: f.researcher.id } }), 1)
})
