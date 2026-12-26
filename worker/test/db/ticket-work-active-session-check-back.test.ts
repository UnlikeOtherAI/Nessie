import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES } from '@nessie/schemas'

import { executeBuiltinTool } from '../../src/run/tools.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs,
  finishRuns,
  move,
  newTask,
  seedTicketWork,
  ticketWorkToolContext,
} from './ticket-work-fixture.js'

runDatabaseTest('check_back_in raises short polls to 30 minutes while a ticket T3 writer is actively working', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })

  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)

  const run = await prisma.run.create({
    data: { agentId: s.agentId, threadId: work.threadId, status: 'completed' },
  })
  const baseContext = ticketWorkToolContext(prisma, s, work)
  const context = { ...baseContext, run: { ...baseContext.run, id: run.id } }

  const env = await prisma.devEnvironment.create({
    data: { organizationId: s.organizationId, teamId: s.teamId },
  })
  const writerId = randomUUID()
  const requestKey = randomUUID()
  await prisma.devThreadLink.create({
    data: {
      id: writerId,
      organizationId: s.organizationId,
      teamId: s.teamId,
      environmentId: env.id,
      taskId: task.id,
      projectId: s.projectId,
      remoteProjectId: 'proj-1',
      threadId: 'thread-1',
      requestKey,
      requestDigest: 'digest-1',
      credentialDigest: 'cred-1',
      role: 'implementer',
      title: 'Implement feature',
      state: 'working',
      agentId: s.agentId,
      runId: run.id,
    },
  })
  await prisma.devTicketWriter.create({
    data: {
      id: writerId,
      taskId: task.id,
      workId: work.id,
      agentId: s.agentId,
      projectId: s.projectId,
      teamId: s.teamId,
      organizationId: s.organizationId,
      assignmentRevision: 1,
      generation: 1,
      source: 't3',
      requestKey,
      intent: {},
    },
  })

  // While the T3 writer is actively working, 5 minutes is raised to the 30-minute floor.
  const before = Date.now()
  const raised = await executeBuiltinTool('check_back_in', { minutes: 5, note: 'poll session' }, context)
  assert.equal(raised.success, true, raised.output)
  assert.match(raised.output, /coding session is running.*30 minutes, not 5/)
  const [pending] = await prisma.agentReminder.findMany({ where: { workId: work.id, status: 'pending' } })
  const raisedMinutes = (pending!.dueAt.getTime() - before) / 60_000
  assert.ok(
    raisedMinutes > TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES - 0.1
      && raisedMinutes < TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES + 0.1,
    `expected ${TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES}m, got ${raisedMinutes}`,
  )

  // Once the writer moves to `waiting` (e.g. waiting for input/review), shorter waits are allowed again.
  await prisma.devThreadLink.update({ where: { id: writerId }, data: { state: 'waiting' } })
  const beforeWaiting = Date.now()
  const short = await executeBuiltinTool('check_back_in', { minutes: 10, note: 'check answer' }, context)
  assert.equal(short.success, true, short.output)
  assert.doesNotMatch(short.output, /30 minutes, not 10/)
  const [waitingReminder] = await prisma.agentReminder.findMany({ where: { workId: work.id, status: 'pending' } })
  const waitingMinutes = (waitingReminder!.dueAt.getTime() - beforeWaiting) / 60_000
  assert.ok(waitingMinutes > 9.9 && waitingMinutes < 10.1, `expected 10m, got ${waitingMinutes}`)
})
