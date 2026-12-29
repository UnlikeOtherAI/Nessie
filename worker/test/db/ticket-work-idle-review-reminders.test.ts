import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import {
  ensureTicketWorkCheckBack,
  TICKET_WORK_HOURLY_CHECK_NOTE,
  TICKET_WORK_IDLE_REVIEW_CHECK_NOTE,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, finishRuns, move, newTask, seedTicketWork, ticketWorkToolContext, type TicketWorkSeed,
} from './ticket-work-fixture.js'

const startWork = async (prisma: PrismaClient, s: TicketWorkSeed) => {
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  return { task, work }
}

const onRealRun = async (
  prisma: PrismaClient,
  context: BuiltinToolRuntimeContext,
): Promise<BuiltinToolRuntimeContext> => {
  const run = await prisma.run.create({
    data: { agentId: context.agentId, threadId: context.run.threadId, status: 'completed' },
  })
  return { ...context, run: { ...context.run, id: run.id } }
}

const pendingOf = (prisma: PrismaClient, workId: string) =>
  prisma.agentReminder.findMany({ where: { workId, status: 'pending' } })

const clearPending = (prisma: PrismaClient, workId: string) =>
  prisma.agentReminder.updateMany({
    where: { workId, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'replaced' },
  })

runDatabaseTest('settled Review tickets back off to 12h, guard unsettled receipts, and shorten when moved back to In progress', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))

  // Review with an active unreleased writer stays on the 60-minute cap.
  await move(prisma, s, task.id, s.columns.review)
  const writerId = randomUUID()
  const requestKey = randomUUID()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent, pr_number
    ) VALUES (
      ${writerId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${requestKey}::uuid, '{}'::jsonb, 42
    )`
  const activeLong = await executeBuiltinTool('check_back_in', { minutes: 480, note: 'still open' }, context)
  assert.equal(activeLong.success, true, activeLong.output)
  assert.match(activeLong.output, /checked at least hourly, so this is 60 minutes, not 480/)
  await clearPending(prisma, work.id)

  // Withdrawn but not yet released stays on the 60-minute safety net.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET withdrawn_at = now() WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)

  // Released writer without settlement (or with missing=true or unsettled mergeWake) stays hourly.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET released_at = now(),
      shutdown = '{"archived":true,"missing":true}'::jsonb
    WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)

  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET shutdown = '{"archived":true}'::jsonb,
      feedback_state = '{"mergeWake":"abc123"}'::jsonb
    WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)

  // Cleanly settled writer (released + archived + settledMerge matches mergeWake) backs off to 12 hours.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET feedback_state = '{"mergeWake":"abc123","settledMerge":"abc123"}'::jsonb
    WHERE id = ${writerId}::uuid`
  const beforeIdle = Date.now()
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  const [idleFallback] = await pendingOf(prisma, work.id)
  assert.equal(idleFallback!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
  const idleMinutes = (idleFallback!.dueAt.getTime() - beforeIdle) / 60_000
  assert.ok(idleMinutes > 719 && idleMinutes <= 720.5, `expected ~720m idle fallback, got ${idleMinutes}`)

  // Moving back to In progress pulls a pending 12h automatic reminder back inside 60 minutes.
  await move(prisma, s, task.id, s.columns.inProgress)
  const beforePullAuto = Date.now()
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  const [pulledAuto] = await pendingOf(prisma, work.id)
  assert.equal(pulledAuto!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  const pulledAutoMinutes = (pulledAuto!.dueAt.getTime() - beforePullAuto) / 60_000
  assert.ok(pulledAutoMinutes > 59 && pulledAutoMinutes <= 60.5, `expected <=60m, got ${pulledAutoMinutes}`)

  // Back in Review: explicit 480m check_back_in is honoured, and moving to In progress pulls it back to 60m.
  await move(prisma, s, task.id, s.columns.review)
  const beforeExplicit = Date.now()
  const explicit = await executeBuiltinTool('check_back_in', { minutes: 480, note: 'waiting on UAT' }, context)
  assert.equal(explicit.success, true, explicit.output)
  assert.doesNotMatch(explicit.output, /not 480/)
  const [explicitRow] = await pendingOf(prisma, work.id)
  const explicitMinutes = (explicitRow!.dueAt.getTime() - beforeExplicit) / 60_000
  assert.ok(explicitMinutes > 479 && explicitMinutes < 481, `expected 480m, got ${explicitMinutes}`)

  await move(prisma, s, task.id, s.columns.inProgress)
  const beforePullExplicit = Date.now()
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  const [pulledExplicit] = await pendingOf(prisma, work.id)
  assert.equal(pulledExplicit!.note, 'waiting on UAT')
  const pulledExplicitMinutes = (pulledExplicit!.dueAt.getTime() - beforePullExplicit) / 60_000
  assert.ok(pulledExplicitMinutes > 59 && pulledExplicitMinutes <= 60.5, `expected <=60m, got ${pulledExplicitMinutes}`)
})
