import { admitFixtureChatRun } from '../../packages/db/test/admitted-chat-run.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type Prisma } from '@prisma/client'
import Fastify from 'fastify'
import { DEFAULT_GOAL_LIMITS, initializeRootBudget } from '@nessie/team-admin'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
  type RunStatus,
} from '@nessie/schemas'

import { registerRunRoutes } from '../src/routes/runs.js'
import { continueRun } from '../src/services/run-continuation.js'
import { requestRunCancellation } from '../src/services/runs.js'

// Pause keeps a working run's place (docs/standards/tech-and-run-budgets.md →
// "Active run lifecycle controls"): the route answers exactly as cancel's does
// for who may press it, sets a cooperative flag on a working run and nothing
// else, and the paused run's checkpoint is what Continue resumes. The worker
// half — the flag honoured at a boundary, the checkpoint and its notice — is
// `worker/test/db/run-pause.test.ts`. Seed-scoped throughout.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  agentId: string
  channelId: string
  organizationId: string
  projectId: string
  teamId: string
  threadId: string
  userId: string
}

const actorFor = (seed: Seed, organizationId = seed.organizationId): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: seed.userId, roles: ['owner'] },
  tenant: {
    organizationId: parseOrganizationId(organizationId),
    projectId: parseProjectId(seed.projectId),
    teamId: parseTeamId(seed.teamId),
  },
  actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(seed.teamId) },
})

const seedTeam = async (prisma: PrismaClient, t: { after: (fn: () => Promise<void>) => void }): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `run-pause ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const user = await prisma.user.create({
    data: { email: `run-pause-${randomUUID()}@example.com`, displayName: 'Owner' },
  })
  const channel = await prisma.channel.create({
    data: { label: 'c', slug: `c-${randomUUID()}`, organizationId: org.id, projectId: project.id, teamId: team.id },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'CFO', organizationId: org.id, teamId: team.id } })
  const seed = {
    agentId: agent.id,
    channelId: channel.id,
    organizationId: org.id,
    projectId: project.id,
    teamId: team.id,
    threadId: thread.id,
    userId: user.id,
  }
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${seed.threadId}`
      .catch(() => undefined)
    await prisma.taskEvent.deleteMany({ where: { task: { organizationId: seed.organizationId } } })
    await prisma.task.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.run.deleteMany({ where: { threadId: seed.threadId } })
    await prisma.message.deleteMany({ where: { threadId: seed.threadId } })
    await prisma.thread.deleteMany({ where: { channelId: seed.channelId } })
    await prisma.channel.deleteMany({ where: { id: seed.channelId } })
    await prisma.agent.deleteMany({ where: { id: seed.agentId } })
    await prisma.team.deleteMany({ where: { id: seed.teamId } })
    await prisma.project.deleteMany({ where: { id: seed.projectId } })
    await prisma.user.deleteMany({ where: { id: seed.userId } })
    await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
    await prisma.$disconnect()
  })
  return seed
}

const createRun = async (
  prisma: PrismaClient,
  seed: Seed,
  status: RunStatus,
  opts: { delegated?: boolean; metadata?: Prisma.InputJsonValue } = {},
) => {
  const message = await prisma.message.create({
    data: {
      content: 'Rebuild the VAT position for the last quarter.',
      role: 'user',
      threadId: seed.threadId,
      userId: seed.userId,
      ...(opts.metadata ? { metadata: opts.metadata } : {}),
    },
  })
  const run = await prisma.run.create({
    data: {
      agentId: seed.agentId,
      status,
      threadId: seed.threadId,
      triggerMessageId: message.id,
      ...(status === 'completed' ? { finishedAt: new Date() } : {}),
    },
  })
  await admitFixtureChatRun(prisma, run.id)
  if (opts.delegated) {
    await prisma.run.update({ where: { id: run.id }, data: { delegationRootRunId: run.id } })
  }
  const task = await prisma.task.create({
    data: { agentId: seed.agentId, organizationId: seed.organizationId, runId: run.id, status: 'inbox' },
  })
  return { ...run, taskId: task.id }
}

const pause = async (prisma: PrismaClient, seed: Seed, runId: string, organizationId = seed.organizationId) => {
  const app = Fastify()
  registerRunRoutes(app, {
    prisma, requireActorContext: () => actorFor(seed, organizationId),
  } as unknown as Parameters<typeof registerRunRoutes>[1])
  const response = await app.inject({ method: 'POST', url: `/api/v1/agents/runs/${runId}/pause` })
  await app.close()
  return { body: response.json() as Record<string, unknown>, status: response.statusCode }
}

runDatabaseTest('pause: a working run gets the cooperative flag, once, and keeps running', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  const run = await createRun(prisma, seed, 'running')

  const first = await pause(prisma, seed, run.id)
  assert.equal(first.status, 202)
  assert.deepEqual(first.body, { data: { status: 'pause_requested' } })
  const flagged = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(flagged.status, 'running')
  assert.ok(flagged.pauseRequestedAt)
  assert.equal(flagged.pauseRequestedByUserId, seed.userId)
  assert.equal(flagged.cancelRequestedAt, null, 'a pause is not a cancel')

  const second = await pause(prisma, seed, run.id)
  assert.equal(second.status, 202, 'a second press while one is pending answers the same')
  assert.deepEqual(second.body, { data: { status: 'pause_requested' } })
  const again = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(again.pauseRequestedAt?.getTime(), flagged.pauseRequestedAt?.getTime(), 'the first press is kept')
})

runDatabaseTest('pause: nothing that is not working can be paused', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  for (const status of ['pending', 'waiting_approval', 'waiting_input', 'completed', 'failed', 'cancelled'] as const) {
    const run = await createRun(prisma, seed, status)
    const answer = await pause(prisma, seed, run.id)
    assert.equal(answer.status, 409, status)
    assert.equal((answer.body.error as { code: string }).code, 'RUN_NOT_PAUSABLE', status)
    const untouched = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    assert.equal(untouched.status, status)
    assert.equal(untouched.pauseRequestedAt, null, status)
  }

  const delegated = await createRun(prisma, seed, 'running', { delegated: true })
  const delegatedAnswer = await pause(prisma, seed, delegated.id)
  assert.equal(delegatedAnswer.status, 409, 'a delegated job is stopped whole or not at all')
  assert.equal((delegatedAnswer.body.error as { code: string }).code, 'RUN_NOT_PAUSABLE')
})

runDatabaseTest('pause: the cancel route\'s guards — another organisation, and a DeepWater hand-off', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  const run = await createRun(prisma, seed, 'running')
  const foreign = await pause(prisma, seed, run.id, randomUUID())
  assert.equal(foreign.status, 404)
  assert.equal((foreign.body.error as { code: string }).code, 'RUN_NOT_FOUND')

  const handoff = await createRun(prisma, seed, 'running', {
    metadata: { integrationLaunch: { productSlug: 'deep-water', runId: randomUUID() } },
  })
  const managed = await pause(prisma, seed, handoff.id)
  assert.equal(managed.status, 409)
  assert.equal((managed.body.error as { code: string }).code, 'RUN_HANDOFF_MANAGED')
  for (const id of [run.id, handoff.id]) {
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id } })).pauseRequestedAt, null)
  }
})

runDatabaseTest('pause: a cancel requested as well still cancels; the paused flag does not stop it', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  const run = await createRun(prisma, seed, 'running')
  assert.equal((await pause(prisma, seed, run.id)).status, 202)
  const cancel = await requestRunCancellation(prisma, {
    cancelledByUserId: seed.userId, organizationId: seed.organizationId, runId: run.id, teamId: seed.teamId,
  })
  assert.equal(cancel.kind, 'cancel_requested')
  const both = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.ok(both.cancelRequestedAt && both.pauseRequestedAt)
})

runDatabaseTest('continue: a paused run resumes from the checkpoint its pause wrote', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  // What the worker leaves behind for a paused run (`prepareRunPause`): the
  // run completed with a `paused` checkpoint nobody has claimed.
  const run = await createRun(prisma, seed, 'completed')
  // Match the worker's finite root admission with known fixture usage, not a
  // fabricated zero baseline for already completed work.
  await initializeRootBudget(prisma, { rootRunId: run.id, initialLimits: DEFAULT_GOAL_LIMITS,
    initialUsage: { tokens: 71, calls: 1, toolCalls: 0, activeMs: 10 } })
  await prisma.run.update({ where: { id: run.id }, data: { pauseRequestedAt: new Date() } })
  const admitted = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  const checkpoint = await prisma.runCheckpoint.create({
    data: {
      agentId: seed.agentId,
      generation: 1,
      note: 'Swept Q3 receipts; 14 of 61 matched to bills.',
      organizationId: seed.organizationId,
      reason: 'paused',
      runId: run.id,
      sources: { version: 1, links: [], investigationReceipts: [] },
      taskId: run.taskId,
      threadId: seed.threadId,
    },
  })

  const resumed = await continueRun(prisma, actorFor(seed), { organizationId: seed.organizationId, runId: run.id })
  assert.equal(resumed.kind, 'continued')
  if (resumed.kind !== 'continued') return
  const continuation = await prisma.run.findUniqueOrThrow({ where: { id: resumed.runId } })
  assert.equal(continuation.continuationOfRunId, run.id)
  assert.equal(continuation.triggerMessageId, run.triggerMessageId)
  assert.equal(continuation.goalBudgetRootRunId, run.id)
  const root = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.deepEqual(root.goalBudgetState, admitted.goalBudgetState, 'Continue preserves usage and the original clock')
  assert.equal(root.pauseRequestedAt, null)
  assert.equal(
    (await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } })).consumedByRunId,
    resumed.runId,
  )
})


runDatabaseTest('continue: a legacy paused checkpoint cannot invent a missing root allowance', async t => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  const run = await createRun(prisma, seed, 'completed')
  const checkpoint = await prisma.runCheckpoint.create({ data: { agentId: seed.agentId,
    sources: { version: 1, links: [], investigationReceipts: [] },
    generation: 1, note: 'Unreconciled earlier work.', organizationId: seed.organizationId,
    reason: 'paused', runId: run.id, taskId: run.taskId, threadId: seed.threadId } })
  await assert.rejects(() => continueRun(prisma, actorFor(seed), {
    organizationId: seed.organizationId, runId: run.id }),
  (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ROOT_ALLOWANCE_MISSING')
  assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } })).consumedByRunId, null)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: run.id } }), 0)
})

runDatabaseTest('continue: a stopped run keeps nothing, so it cannot be continued', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  const run = await createRun(prisma, seed, 'cancelled')
  const result = await continueRun(prisma, actorFor(seed), { organizationId: seed.organizationId, runId: run.id })
  assert.deepEqual(result, { kind: 'not_continuable', detail: 'no_checkpoint', status: 'cancelled' })
})

runDatabaseTest('stop and pause reach a run waiting for a busy model service at once', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, t)
  // A waiting run keeps `running` and sits as a delayed job, due in fifteen minutes.
  const waiting = async () => {
    const run = await createRun(prisma, seed, 'running')
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE run_id = ${run.id}::uuid`
    // The run's own job, as its admission allows: it names the run, its agent and its thread.
    const job = JSON.stringify({ runId: run.id, agentId: seed.agentId, threadId: seed.threadId })
    await prisma.$executeRaw`INSERT INTO queue_jobs (topic, payload, status, enqueued_at)
      VALUES ('run.execute', ${job}::jsonb, 'pending', now() + interval '15 minutes')`
    return run
  }
  const due = async (runId: string) => (await prisma.$queryRaw<Array<{ due: boolean }>>`
    SELECT enqueued_at <= now() AS due FROM queue_jobs WHERE run_id = ${runId}::uuid`)[0]?.due

  const paused = await waiting()
  assert.equal(await due(paused.id), false)
  assert.equal((await pause(prisma, seed, paused.id)).status, 202)
  assert.equal(await due(paused.id), true, 'Pause makes the waiting job claimable now')

  const stopped = await waiting()
  const app = Fastify()
  registerRunRoutes(app, { prisma, requireActorContext: () => actorFor(seed) } as unknown as
    Parameters<typeof registerRunRoutes>[1])
  const response = await app.inject({ method: 'POST', url: `/api/v1/agents/runs/${stopped.id}/cancel` })
  await app.close()
  assert.equal(response.statusCode, 202)
  assert.equal(await due(stopped.id), true, 'Stop makes the waiting job claimable now')
})
