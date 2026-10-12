import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  parseOrganizationId, parseProjectId, parseTeamId, type AuthorizedActionContext,
} from '@nessie/schemas'

import { claimThreadRunOrPend } from '../../src/run/thread-serialization.js'
import { failRunThatNeverLoaded, sweepRunsWithDeadJobs } from '../../src/run/execute/unloaded-run.js'
import { assertGlobalQueuesQuiet, deleteThreadQueueJobs, runDatabaseTest } from './support.js'

// A run whose job died before its context loaded stayed `pending` for good,
// and `pending` counts as in flight: every later message in its thread was
// parked behind it (production, 2026-10-12: a 01:34 run silenced a thread all
// day). These prove the run is settled and what was parked is released.

const seedThread = async (prisma: PrismaClient) => {
  const org = await prisma.organization.create({ data: { name: `never-loaded ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const user = await prisma.user.create({ data: { email: `nl-${randomUUID()}@example.com`, displayName: 'Owner' } })
  const channel = await prisma.channel.create({ data: {
    label: 'c', slug: `c-${randomUUID()}`, organizationId: org.id, projectId: project.id, teamId: team.id,
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'A', organizationId: org.id } })
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: parseOrganizationId(org.id), projectId: parseProjectId(project.id),
      teamId: parseTeamId(team.id) },
    actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(team.id) },
  }
  const cleanup = async () => {
    await deleteThreadQueueJobs(prisma, thread.id)
    await prisma.runThreadPendingMessage.deleteMany({ where: { threadId: thread.id } })
    await prisma.taskEvent.deleteMany({ where: { task: { organizationId: org.id } } })
    await prisma.task.deleteMany({ where: { organizationId: org.id } })
    await prisma.message.deleteMany({ where: { threadId: thread.id } })
    await prisma.run.deleteMany({ where: { threadId: thread.id } })
    await prisma.thread.deleteMany({ where: { channelId: channel.id } })
    await prisma.channel.deleteMany({ where: { id: channel.id } })
    await prisma.agent.deleteMany({ where: { id: agent.id } })
    await prisma.team.deleteMany({ where: { id: team.id } })
    await prisma.project.deleteMany({ where: { id: project.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.organization.deleteMany({ where: { id: org.id } })
  }
  return { actor, agentId: agent.id, channelId: channel.id, cleanup, organizationId: org.id, threadId: thread.id,
    userId: user.id }
}
type Seed = Awaited<ReturnType<typeof seedThread>>

/** The decide path: claim the slot or park the message behind the run in flight. */
const decide = async (prisma: PrismaClient, seed: Seed, content: string) => {
  const message = await prisma.message.create({
    data: { threadId: seed.threadId, role: 'user', content, userId: seed.userId }, select: { id: true },
  })
  return prisma.$transaction(async (tx) => {
    const claim = await claimThreadRunOrPend(tx, { agentId: seed.agentId, threadId: seed.threadId, pending: {
      actorContext: seed.actor, channelId: seed.channelId, interactive: true, messageId: message.id,
    } })
    if (claim !== 'claimed') return { claim, runId: null }
    const run = await tx.run.create({ data: {
      agentId: seed.agentId, threadId: seed.threadId, status: 'pending', triggerMessageId: message.id,
    }, select: { id: true } })
    await tx.task.create({ data: {
      agentId: seed.agentId, organizationId: seed.organizationId, purpose: content, runId: run.id, status: 'inbox',
    } })
    return { claim, runId: run.id }
  })
}

const addJob = (prisma: PrismaClient, seed: Seed, runId: string, status: 'dead' | 'pending') =>
  prisma.$executeRaw(Prisma.sql`
    INSERT INTO queue_jobs (topic, payload, status, attempt, max_attempts, error_message)
    VALUES ('run.execute', ${JSON.stringify({ runId, threadId: seed.threadId })}::jsonb, ${status},
      ${status === 'dead' ? 3 : 0}, 3, ${status === 'dead' ? 'context failed to load' : null})
  `)

const followUps = (prisma: PrismaClient, seed: Seed, firstRunId: string) => prisma.run.findMany({
  where: { threadId: seed.threadId, agentId: seed.agentId, id: { not: firstRunId } }, select: { id: true },
})

runDatabaseTest('a run stranded behind a dead job is settled and its parked message delivered', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedThread(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

  const first = await decide(prisma, seed, 'Hey')
  assert.equal(first.claim, 'claimed')
  await addJob(prisma, seed, first.runId!, 'dead')
  assert.equal((await decide(prisma, seed, 'u there?')).claim, 'pended', 'the stranded run parks the next message')

  // The sweep is global; assert this seed's outcome, not its count.
  await sweepRunsWithDeadJobs(prisma, { limit: 100 })

  const run = await prisma.run.findUniqueOrThrow({ where: { id: first.runId! } })
  assert.equal(run.status, 'failed')
  assert.ok(run.finishedAt)
  const task = await prisma.task.findFirstOrThrow({ where: { runId: first.runId! }, include: { events: true } })
  assert.equal(task.status, 'failed')
  assert.deepEqual(task.events.map((event) => event.eventType), ['run.failed'])
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: seed.threadId } }), 0,
    'the parked message was taken by a follow-up run')
  assert.equal((await followUps(prisma, seed, first.runId!)).length, 1, 'exactly one follow-up run answers it')
  assert.equal(await failRunThatNeverLoaded(prisma, first.runId!), false, 'settling twice changes nothing')
})

runDatabaseTest('a pending run whose job is still live is left alone', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedThread(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

  const first = await decide(prisma, seed, 'Hey')
  // An earlier attempt died, but a retry is queued: the run may still execute.
  await addJob(prisma, seed, first.runId!, 'dead')
  await addJob(prisma, seed, first.runId!, 'pending')
  await sweepRunsWithDeadJobs(prisma, { limit: 100 })
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: first.runId! } })).status, 'pending')

  // A run another executor already claimed is never rewritten.
  await prisma.run.update({ where: { id: first.runId! }, data: { status: 'running' } })
  assert.equal(await failRunThatNeverLoaded(prisma, first.runId!), false)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: first.runId! } })).status, 'running')
})
