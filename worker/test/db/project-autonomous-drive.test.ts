import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import {
  readProjectAutonomousDrive,
  setProjectAutonomousDrive,
  transitionProjectTask,
} from '@nessie/team-admin'

import { sweepProjectAutonomousDrives } from '../../src/control/project-autonomous-drive.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, finishRuns, move, newTask, seedTicketWork, ticketWorkInteractiveTurn, ticketWorkToolContext,
} from './ticket-work-fixture.js'

runDatabaseTest('per-project autonomous drive pulls unblocked backlog up to cap, ignores Review slots, respects throttle and access loss', async (t) => {
  const prisma = new PrismaClient()
  const humanAuthorityAdmission = localFixtureAdmission(prisma)
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()

  // Seed backlog tickets: high priority unblocked, medium priority unblocked,
  // urgent ticket blocked by an incomplete dependency, and an epic.
  const highTask = await newTask(prisma, s, { title: 'High unblocked' })
  const medTask = await newTask(prisma, s, { title: 'Medium unblocked' })
  const blocker = await newTask(prisma, s, { title: 'Incomplete blocker' })
  const blockedUrgent = await newTask(prisma, s, { title: 'Blocked urgent' })
  await Promise.all([
    prisma.task.update({ where: { id: highTask.id }, data: { priority: 'high' } }),
    prisma.task.update({ where: { id: medTask.id }, data: { priority: 'medium' } }),
    prisma.task.update({ where: { id: blocker.id }, data: { priority: 'low' } }),
    prisma.task.update({ where: { id: blockedUrgent.id }, data: { priority: 'urgent' } }),
  ])
  await prisma.taskDependency.create({ data: { taskId: blockedUrgent.id, dependsOnTaskId: blocker.id } })

  const epicType = await prisma.taskType.create({
    data: {
      organizationId: s.organizationId,
      projectId: s.projectId,
      boardId: s.boardId,
      name: 'Epic',
      normalizedName: 'epic',
      role: 'epic',
      icon: 'epic',
      position: 99,
    },
    select: { id: true },
  })
  const cancelledBlocker = await newTask(prisma, s, { title: 'Cancelled blocker' })
  await prisma.task.update({ where: { id: cancelledBlocker.id }, data: { status: 'cancelled' } })
  const unblockedByCancel = await newTask(prisma, s, { title: 'Unblocked by cancelled dep' })
  await prisma.task.update({ where: { id: unblockedByCancel.id }, data: { priority: 'low' } })
  await prisma.taskDependency.create({
    data: { taskId: unblockedByCancel.id, dependsOnTaskId: cancelledBlocker.id },
  })
  const epicTask = await newTask(prisma, s, { title: 'Unpullable epic' })
  await prisma.task.update({ where: { id: epicTask.id }, data: { typeId: epicType.id, priority: 'urgent' } })

  // Default drive is off: sweep pulls nothing.
  const viewer = { teamId: s.teamId, userId: s.editorId }
  const initialSummary = await readProjectAutonomousDrive(prisma, {
    viewer,
    organizationId: s.organizationId,
    projectId: s.projectId,
    agentId: s.agentId,
  })
  assert.ok(initialSummary)
  assert.equal(initialSummary.mode, 'off')
  assert.equal(initialSummary.effectiveMaxParallel, 0)
  // High, medium, blocker, and unblockedByCancel are eligible;
  // blockedUrgent, cancelledBlocker, and epicTask are excluded.
  assert.equal(initialSummary.unblockedBacklog, 4)

  const offSweep = await sweepProjectAutonomousDrives(prisma, {
    projectId: s.projectId,
    agentId: s.agentId,
    humanAuthorityAdmission,
  })
  assert.equal(offSweep.pulled.length, 0)

  // Bump drive to steady with custom maxParallel=1.
  const bumped = await setProjectAutonomousDrive(prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    projectId: s.projectId,
    agentId: s.agentId,
    mode: 'steady',
    maxParallel: 1,
    note: 'Start with 1 ticket',
    authorizedByUserId: s.editorId,
  })
  assert.equal(bumped.mode, 'steady')
  assert.equal(bumped.effectiveMaxParallel, 1)

  const firstPull = await sweepProjectAutonomousDrives(prisma, {
    projectId: s.projectId,
    agentId: s.agentId,
    humanAuthorityAdmission,
  })
  assert.equal(firstPull.pulled.length, 1)
  assert.equal(firstPull.pulled[0]!.taskId, highTask.id)

  // Second sweep at cap=1 pulls nothing while highTask is in_progress.
  const cappedPull = await sweepProjectAutonomousDrives(prisma, {
    projectId: s.projectId,
    agentId: s.agentId,
    humanAuthorityAdmission,
  })
  assert.equal(cappedPull.pulled.length, 0)
  assert.ok(cappedPull.skipped.some((row) => row.reason === 'at_cap'))

  // ticket.work runs can read drive via project_drive_get, but project_drive_set is refused.
  const work = await prisma.agentTicketWork.findFirstOrThrow({
    where: { taskId: highTask.id, triggerId: s.triggerId },
  })
  await finishRuns(prisma, work.threadId)
  const ticketCtx = ticketWorkToolContext(prisma, s, work)
  const readRes = await executeBuiltinTool('project_drive_get', {}, ticketCtx)
  assert.equal(readRes.success, true)
  assert.match(readRes.output, /drive=steady \(cap=1 custom\)/)

  assert.doesNotMatch(readRes.output, /done_with_unchecked_evals/)
  assert.equal((await readProjectAutonomousDrive(prisma, {
    viewer,
    organizationId: s.organizationId, projectId: s.projectId, agentId: s.agentId,
  }))?.followUp.inProgressWithoutWork, 0)

  const chat = await ticketWorkInteractiveTurn(prisma, s, ticketCtx)
  const projectRead = await executeBuiltinTool('project_drive_get', { projectId: s.projectId }, chat)
  assert.equal(projectRead.success, true)
  assert.match(projectRead.output, /in_progress_without_work=0, done_with_unchecked_evals=0, unchecked_evals_on_done=0/)
  await finishRuns(prisma, chat.run.threadId)

  const setFromTicketRes = await executeBuiltinTool('project_drive_set', { mode: 'max' }, ticketCtx)
  assert.equal(setFromTicketRes.success, false)

  // Moving highTask to Review frees the in-progress slot, so medTask is pulled next.
  await move(prisma, s, highTask.id, s.columns.review)
  await drainTicketJobs(prisma, s, seen)
  await finishRuns(prisma, work.threadId)

  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
  const reviewChat = await ticketWorkInteractiveTurn(prisma, s, ticketCtx)
  const reviewRead = await executeBuiltinTool('project_drive_get', { projectId: s.projectId }, reviewChat)
  assert.equal(reviewRead.success, true)
  assert.ok(reviewRead.output.includes(highTask.id))
  const scopedRead = await executeBuiltinTool('project_drive_get', {}, ticketCtx)
  assert.equal(scopedRead.success, true)
  assert.ok(!scopedRead.output.includes(highTask.id))
  await finishRuns(prisma, reviewChat.run.threadId)
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })

  const secondPull = await sweepProjectAutonomousDrives(prisma, {
    projectId: s.projectId,
    agentId: s.agentId,
    humanAuthorityAdmission,
  })
  assert.equal(secondPull.pulled.length, 1)
  assert.equal(secondPull.pulled[0]!.taskId, medTask.id)

  // Completing blocker unblocks blockedUrgent; bumping cap to 4 pulls blockedUrgent and unblockedByCancel.
  await move(prisma, s, blocker.id, s.columns.done)
  await setProjectAutonomousDrive(prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    projectId: s.projectId,
    agentId: s.agentId,
    mode: 'high',
    maxParallel: 4,
    authorizedByUserId: s.editorId,
  })
  const unblockedPull = await sweepProjectAutonomousDrives(prisma, {
    projectId: s.projectId,
    agentId: s.agentId,
    humanAuthorityAdmission,
  })
  assert.equal(unblockedPull.pulled.length, 2)
  assert.equal(unblockedPull.pulled[0]!.taskId, blockedUrgent.id)
  assert.equal(unblockedPull.pulled[1]!.taskId, unblockedByCancel.id)

  // Throttling back to off stops future pulls without aborting live work.
  await setProjectAutonomousDrive(prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    projectId: s.projectId,
    agentId: s.agentId,
    mode: 'off',
    authorizedByUserId: s.editorId,
  })
  const extraTask = await newTask(prisma, s, { title: 'Waiting while off' })
  await prisma.task.update({ where: { id: extraTask.id }, data: { priority: 'urgent' } })
  const pausedPull = await sweepProjectAutonomousDrives(prisma, {
    projectId: s.projectId,
    agentId: s.agentId,
    humanAuthorityAdmission,
  })
  assert.equal(pausedPull.pulled.length, 0)
  const stillLive = await prisma.agentTicketWork.count({
    where: { projectId: s.projectId, status: 'active' },
  })
  assert.equal(stillLive, 4)

  // Re-enabling drive after authorizer is deactivated fails closed.
  await setProjectAutonomousDrive(prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    projectId: s.projectId,
    agentId: s.agentId,
    mode: 'max',
    authorizedByUserId: s.editorId,
  })
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: s.organizationId, userId: s.editorId } },
    data: { deactivatedAt: new Date() },
  })
  const revokedPull = await sweepProjectAutonomousDrives(prisma, {
    projectId: s.projectId,
    agentId: s.agentId,
    humanAuthorityAdmission,
  })
  assert.equal(revokedPull.pulled.length, 0)
  assert.ok(revokedPull.skipped.some((row) => row.reason === 'authorizer_denied'))
  const extraRow = await prisma.task.findUniqueOrThrow({ where: { id: extraTask.id }, select: { status: true } })
  assert.notEqual(extraRow.status, 'in_progress')
})

runDatabaseTest('dependency_unblocked fires on done or cancel only when all prerequisites close', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })

  const dependent = await newTask(prisma, s, { title: 'Dependent live ticket' })
  const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId } })
  await prisma.agentTicketWork.create({
    data: {
      organizationId: s.organizationId,
      agentId: s.agentId,
      projectId: s.projectId,
      taskId: dependent.id,
      threadId: thread.id,
      status: 'active',
      triggerId: s.triggerId,
    },
  })

  // Case 1: cancelling one prerequisite while another stays open emits nothing.
  const depA = await newTask(prisma, s, { title: 'Blocker A' })
  const depB = await newTask(prisma, s, { title: 'Blocker B' })
  await prisma.taskDependency.createMany({
    data: [
      { taskId: dependent.id, dependsOnTaskId: depA.id },
      { taskId: dependent.id, dependsOnTaskId: depB.id },
    ],
  })
  const cancelledA = await transitionProjectTask(prisma, {
    taskId: depA.id,
    organizationId: s.organizationId,
    status: 'cancelled',
    actorId: s.editorId,
    origin: { kind: 'session' },
  })
  assert.ok(!('error' in cancelledA))
  assert.equal(await prisma.taskEvent.count({
    where: { taskId: dependent.id, eventType: 'dependency_unblocked' },
  }), 0)

  // Case 2: completing the remaining prerequisite while depA is cancelled emits done unblock.
  await move(prisma, s, depB.id, s.columns.done)
  const afterDone = await prisma.taskEvent.findMany({
    where: { taskId: dependent.id, eventType: 'dependency_unblocked' },
    orderBy: { createdAt: 'asc' },
  })
  assert.equal(afterDone.length, 1)
  assert.deepEqual(
    {
      unblockedByTaskId: (afterDone[0]!.payload as Record<string, unknown>)['unblockedByTaskId'],
      unblockedByStatus: (afterDone[0]!.payload as Record<string, unknown>)['unblockedByStatus'],
    },
    { unblockedByTaskId: depB.id, unblockedByStatus: 'done' },
  )

  // Case 3: cancelling the sole remaining open prerequisite emits cancelled unblock.
  const depC = await newTask(prisma, s, { title: 'Blocker C' })
  await prisma.taskDependency.create({ data: { taskId: dependent.id, dependsOnTaskId: depC.id } })
  const cancelledC = await transitionProjectTask(prisma, {
    taskId: depC.id,
    organizationId: s.organizationId,
    status: 'cancelled',
    actorId: s.editorId,
    origin: { kind: 'session' },
  })
  assert.ok(!('error' in cancelledC))
  const afterCancel = await prisma.taskEvent.findMany({
    where: { taskId: dependent.id, eventType: 'dependency_unblocked' },
    orderBy: { createdAt: 'asc' },
  })
  assert.equal(afterCancel.length, 2)
  assert.deepEqual(
    {
      unblockedByTaskId: (afterCancel[1]!.payload as Record<string, unknown>)['unblockedByTaskId'],
      unblockedByStatus: (afterCancel[1]!.payload as Record<string, unknown>)['unblockedByStatus'],
    },
    { unblockedByTaskId: depC.id, unblockedByStatus: 'cancelled' },
  )
})
