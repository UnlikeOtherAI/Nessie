import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient, type RunStatus } from '@prisma/client'
import { RUN_PAUSED_EVENT } from '@nessie/db'

import { updateRunStatus } from '../../src/run/execute/lifecycle.js'
import { cleanupTerminalRun } from '../../src/run/execute/terminal-cleanup.js'
import { runDatabaseTest } from './support.js'

// A thought steer the run never read is kept, marked with why
// (docs/standards/tech-and-run-budgets.md → "A message reaches a working
// run"): the run was stopped, paused, parked for an approval or an answer, or
// it finished. One the run read at its last boundary keeps that outcome. The
// marks are guarded statements, so this runs against Postgres; it seeds its own
// runs and drives no global poller.

const seed = async (prisma: PrismaClient, t: { after: (fn: () => Promise<void>) => void }) => {
  const organization = await prisma.organization.create({ data: { name: `steer cleanup ${randomUUID()}` } })
  const person = await prisma.user.create({
    data: { displayName: 'Ondrej', email: `steer-cleanup-${randomUUID()}@example.test` },
  })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const channel = await prisma.channel.create({ data: {
    label: 'c', organizationId: organization.id, projectId: project.id, slug: `c-${randomUUID()}`, teamId: team.id,
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'CFO', organizationId: organization.id } })
  t.after(async () => {
    await prisma.taskEvent.deleteMany({ where: { task: { organizationId: organization.id } } })
    await prisma.task.deleteMany({ where: { organizationId: organization.id } })
    await prisma.run.deleteMany({ where: { threadId: thread.id } })
    await prisma.thread.delete({ where: { id: thread.id } })
    await prisma.channel.delete({ where: { id: channel.id } })
    await prisma.agent.delete({ where: { id: agent.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.user.delete({ where: { id: person.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
  })

  /** A running run with one thought steer it read and one it has not. */
  const workingRun = async () => {
    const run = await prisma.run.create({
      data: { agentId: agent.id, status: 'running', steeringRequesterUserId: person.id, threadId: thread.id },
    })
    const task = await prisma.task.create({
      data: { agentId: agent.id, organizationId: organization.id, runId: run.id, status: 'in_progress' },
    })
    const [read, unread] = await Promise.all(['Přeskoč krok čtyři.', 'and the travel costs pls'].map(async (content) =>
      (await prisma.runSteeringInput.create({
        data: { content, id: randomUUID(), runId: run.id, userId: person.id },
      })).id))
    await prisma.runSteeringInput.update({ where: { id: read! }, data: { chunkId: 1n, takenAt: new Date() } })
    return { read: read!, runId: run.id, taskId: task.id, unread: unread! }
  }
  return { workingRun }
}

const outcomes = async (prisma: PrismaClient, run: { read: string; unread: string }) => {
  const [read, unread] = await Promise.all([run.read, run.unread].map((id) =>
    prisma.runSteeringInput.findUniqueOrThrow({ where: { id } })))
  assert.ok(read!.takenAt, 'the steer the run read stays read')
  assert.equal(read!.droppedAt, null, 'and never gets both outcomes')
  assert.equal(read!.dropReason, null)
  assert.equal(unread!.takenAt, null)
  assert.ok(unread!.droppedAt, 'the unread steer is kept and marked, not deleted')
  return unread!.dropReason
}

const endAs = async (prisma: PrismaClient, runId: string, status: RunStatus): Promise<void> => {
  await prisma.run.update({ where: { id: runId }, data: { finishedAt: new Date(), status } })
  await cleanupTerminalRun(prisma, runId, null, { mode: 'required' })
}

runDatabaseTest('a run\'s end marks every unread thought steer with why, and leaves the read ones read', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)

  const finished = await s.workingRun()
  await endAs(prisma, finished.runId, 'completed')
  assert.equal(await outcomes(prisma, finished), 'finished')

  const failed = await s.workingRun()
  await endAs(prisma, failed.runId, 'failed')
  assert.equal(await outcomes(prisma, failed), 'finished')

  const stopped = await s.workingRun()
  await endAs(prisma, stopped.runId, 'cancelled')
  assert.equal(await outcomes(prisma, stopped), 'stopped')

  // A pause completes the run with a handover; its `run.paused` event says so.
  const paused = await s.workingRun()
  await prisma.taskEvent.create({ data: { eventType: RUN_PAUSED_EVENT, payload: {}, taskId: paused.taskId } })
  await endAs(prisma, paused.runId, 'completed')
  assert.equal(await outcomes(prisma, paused), 'paused')

  // A second cleanup — the completion follow-up redelivered — changes nothing.
  await cleanupTerminalRun(prisma, paused.runId, null, { mode: 'required' })
  assert.equal(await outcomes(prisma, paused), 'paused')
})

runDatabaseTest('a run parked for an approval or an answer marks its unread thought steers suspended', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)

  for (const status of ['waiting_approval', 'waiting_input'] as const) {
    const parked = await s.workingRun()
    // A suspension is not a terminal transition: `updateRunStatus` parks the
    // run without `cleanupTerminalRun`, and marks the steers itself.
    await updateRunStatus(prisma, parked.runId, status, null)
    assert.equal(await outcomes(prisma, parked), 'suspended', status)
  }
})
