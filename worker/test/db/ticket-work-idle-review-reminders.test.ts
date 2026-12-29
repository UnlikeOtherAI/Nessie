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

runDatabaseTest('settled Review tickets back off automatic fallback wakes to 12 hours and allow longer check_back_in', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))

  // Review with an active unreleased writer stays on the 60-minute cap.
  await move(prisma, s, task.id, s.columns.review)
  const writerId = randomUUID()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, pr_number
    ) VALUES (
      ${writerId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${`req-${writerId}`}, 42
    )`
  const activeLong = await executeBuiltinTool('check_back_in', { minutes: 480, note: 'still open' }, context)
  assert.equal(activeLong.success, true, activeLong.output)
  assert.match(activeLong.output, /checked at least hourly, so this is 60 minutes, not 480/)
  await prisma.agentReminder.updateMany({ where: { workId: work.id, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'replaced' } })

  // Released writer without settlement (shutdown IS NULL) stays on the 60-minute hourly safety net.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET released_at = now(), withdrawn_at = now() WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  const [unsettled] = await pendingOf(prisma, work.id)
  assert.equal(unsettled!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await prisma.agentReminder.updateMany({ where: { workId: work.id, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'replaced' } })

  // Settled writer (released + shutdown receipt) in Review with zero active writers backs off to 12 hours.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET shutdown = '{"archived":true}'::jsonb WHERE id = ${writerId}::uuid`
  const beforeIdle = Date.now()
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  const [idleFallback] = await pendingOf(prisma, work.id)
  assert.equal(idleFallback!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
  const idleMinutes = (idleFallback!.dueAt.getTime() - beforeIdle) / 60_000
  assert.ok(idleMinutes > 719 && idleMinutes <= 720.5, `expected ~720m idle fallback, got ${idleMinutes}`)

  // Explicit longer check_back_in is honoured without shortening to 60m, while 60m remains allowed.
  const beforeExplicit = Date.now()
  const explicit = await executeBuiltinTool('check_back_in', { minutes: 480, note: 'waiting on UAT' }, context)
  assert.equal(explicit.success, true, explicit.output)
  assert.doesNotMatch(explicit.output, /not 480/)
  const [explicitRow] = await pendingOf(prisma, work.id)
  const explicitMinutes = (explicitRow!.dueAt.getTime() - beforeExplicit) / 60_000
  assert.ok(explicitMinutes > 479 && explicitMinutes < 481, `expected 480m, got ${explicitMinutes}`)
})
