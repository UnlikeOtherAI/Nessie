import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { seedAdmittedChat } from '../../../packages/db/test/chat-launch-fixture.js'
import { PrismaClient } from '@prisma/client'
import {
  parseAgentId,
  parseOrganizationId,
  parseProjectId,
  parseRunId,
  parseTaskId,
  parseTeamId,
  parseThreadId,
  type AuthorizedActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

import {
  claimThreadRunOrPend,
  drainPendingThreadMessages,
  sweepPendingThreadMessages,
} from '../../src/run/thread-serialization.js'
import { finalizeCancelledRun } from '../../src/run/execute/cancel-stop.js'
import type {
  ExecutionDependencies,
  RunContext,
} from '../../src/run/execute/types.js'
import {
  assertGlobalQueuesQuiet,
  deleteThreadQueueJobs,
  runDatabaseTest,
} from './support.js'

// Integration tests against the local Postgres (see AGENTS.md): the invariant
// under test — at most one in-flight run per (agent, thread), with mid-run
// messages batched into one durable follow-up — only exists in the database.
//
// `sweepPendingThreadMessages` is a GLOBAL poller: it drains every orphaned
// (agent, thread) pair in the database, with no tenant filter. So these tests
// assert their own seed's outcome rather than the sweep's global return count,
// and refuse to run against a database holding foreign orphans — which the
// sweep would otherwise force-deliver. See `./support.ts`.

type Seed = {
  organizationId: string
  projectId: string
  teamId: string
  channelId: string
  threadId: string
  agentId: string
  userId: string
}

const seedTeam = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `run-ser ${randomUUID()}` } })
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: org.id },
  })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const user = await prisma.user.create({
    data: { email: `run-ser-${randomUUID()}@example.com`, displayName: 'Owner' },
  })
  const channel = await prisma.channel.create({
    data: {
      label: 'c',
      slug: `c-${randomUUID()}`,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'A', organizationId: org.id } })
  return {
    organizationId: org.id,
    projectId: project.id,
    teamId: team.id,
    channelId: channel.id,
    threadId: thread.id,
    agentId: agent.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seed: Seed) => {
  await deleteThreadQueueJobs(prisma, seed.threadId)
  await prisma.runThreadPendingMessage.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.taskEvent.deleteMany({ where: { task: { organizationId: seed.organizationId } } })
  await prisma.task.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.message.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.run.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.thread.deleteMany({ where: { channelId: seed.channelId } })
  await prisma.channel.deleteMany({ where: { id: seed.channelId } })
  await prisma.agent.deleteMany({ where: { id: seed.agentId } })
  await prisma.team.deleteMany({ where: { id: seed.teamId } })
  await prisma.project.deleteMany({ where: { id: seed.projectId } })
  await prisma.user.deleteMany({ where: { id: seed.userId } })
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
}

const actorFor = (seed: Seed): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: seed.userId, roles: ['owner'] },
  tenant: {
    organizationId: parseOrganizationId(seed.organizationId),
    projectId: parseProjectId(seed.projectId),
    teamId: parseTeamId(seed.teamId),
  },
  actionContext: {
    requestId: `req-${randomUUID()}`,
    teamId: parseTeamId(seed.teamId),
  },
})

// `messages.created_at` is `timestamp(3)`, so back-to-back inserts routinely
// land on the same millisecond (5 rapid inserts typically record only ~3
// distinct values). The drain orders by that timestamp and falls back to the
// pending row's `seq` — the order concurrent decides happened to record their
// markers — so with tied timestamps there is no arrival order to preserve and
// no well-defined answer to assert. `arrivedAt` lets a test state the arrival
// order it means to test instead of racing the clock for it.
const postMessage = async (
  prisma: PrismaClient,
  seed: Seed,
  content: string,
  arrivedAt?: Date,
) => {
  const message = await prisma.message.create({
    data: {
      threadId: seed.threadId,
      role: 'user',
      content,
      userId: seed.userId,
      ...(arrivedAt ? { createdAt: arrivedAt } : {}),
    },
    select: { id: true, content: true },
  })
  const { delivery } = await prisma.$transaction(tx => seedAdmittedChat(tx, {
    actorContext: actorFor(seed), agentId: seed.agentId, channelId: seed.channelId,
    messageId: message.id, threadId: seed.threadId,
  }))
  return { ...message, ...delivery }
}

// Mirrors the orchestrate.decide reply path: claim the (agent, thread) slot
// and, only when claimed, create the run + task in the same transaction.
const decideReplyForMessage = async (
  prisma: PrismaClient,
  seed: Seed,
  message: { id: string; content: string; triggerId: string; triggerDeliveryId: string },
): Promise<'claimed' | 'pended' | 'duplicate'> => {
  return prisma.$transaction(async (tx) => {
    const claim = await claimThreadRunOrPend(tx, {
      agentId: seed.agentId,
      threadId: seed.threadId,
      pending: {
        triggerId: message.triggerId, triggerDeliveryId: message.triggerDeliveryId,
        actorContext: actorFor(seed),
        channelId: seed.channelId,
        interactive: true,
        messageId: message.id,
      },
    })
    if (claim !== 'claimed') {
      return claim
    }
    const run = await tx.run.create({
      data: {
        agentId: seed.agentId,
        threadId: seed.threadId,
        status: 'pending',
        triggerMessageId: message.id, triggerId: message.triggerId, triggerDeliveryId: message.triggerDeliveryId,
      },
      select: { id: true },
    })
    await tx.task.create({
      data: {
        agentId: seed.agentId,
        organizationId: seed.organizationId,
        purpose: message.content.slice(0, 200),
        runId: run.id,
        status: 'inbox',
      },
      select: { id: true },
    })
    return 'claimed'
  })
}

const runsForThread = (prisma: PrismaClient, seed: Seed) =>
  prisma.run.findMany({
    where: { agentId: seed.agentId, threadId: seed.threadId },
    orderBy: { createdAt: 'asc' },
  })

const queueJobCount = async (prisma: PrismaClient, idempotencyKey: string) => {
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count FROM queue_jobs WHERE idempotency_key = ${idempotencyKey}
  `
  return Number(rows[0]?.count ?? 0)
}

runDatabaseTest('queued policy work preserves instructions and placement and drains alone', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedTeam(prisma)
  t.after(async () => { await cleanup(prisma, seed); await prisma.$disconnect() })
  const start = Date.now()
  const first = await postMessage(prisma, seed, 'Explain the proposal', new Date(start))
  const policy = await postMessage(prisma, seed, 'Platí, zapiš rozhodnutí.', new Date(start + 10))
  const ordinary = await postMessage(prisma, seed, 'Another request', new Date(start + 20))
  assert.equal(await decideReplyForMessage(prisma, seed, first), 'claimed')
  const authorizer = actorFor(seed)
  authorizer.actionContext.purpose = 'channel.policy'
  const promptOverride = 'Record the confirmed decision in the project log.'
  assert.equal(await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
    agentId: seed.agentId, threadId: seed.threadId,
    pending: { triggerId: policy.triggerId, triggerDeliveryId: policy.triggerDeliveryId,
      actorContext: authorizer, channelId: seed.channelId, interactive: false,
      messageId: policy.id, promptOverride, replyPlacement: 'channel' },
  })), 'pended')
  assert.equal(await decideReplyForMessage(prisma, seed, ordinary), 'pended')
  const firstRun = (await runsForThread(prisma, seed))[0]!
  await prisma.run.update({ where: { id: firstRun.id }, data: { status: 'completed' } })
  const nextId = await drainPendingThreadMessages(prisma, { agentId: seed.agentId, threadId: seed.threadId })
  const next = await prisma.run.findUniqueOrThrow({ where: { id: nextId! } })
  assert.equal(next.triggerMessageId, policy.id)
  assert.equal(next.promptOverride, promptOverride)
  assert.equal(next.replyPlacement, 'channel')
  const jobs = await prisma.$queryRaw<{ payload: RunExecuteJobPayload }[]>`
    SELECT payload FROM queue_jobs WHERE idempotency_key = ${`run:batch:${next.id}`}
  `
  assert.equal(jobs[0]?.payload.promptOverride, promptOverride)
  assert.equal(jobs[0]?.payload.interactive, false)
  assert.equal(jobs[0]?.payload.actorContext.actionContext.purpose, 'channel.policy')
  const pending = await prisma.runThreadPendingMessage.findMany({ where: { threadId: seed.threadId } })
  assert.deepEqual(pending.map((row) => row.messageId), [ordinary.id])
  assert.equal(await decideReplyForMessage(prisma, seed, policy), 'duplicate')
})

runDatabaseTest('5 rapid messages spawn at most 2 runs; the batch preserves order', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  // Explicitly spaced arrival timestamps so array order IS the thread's arrival
  // order. What this test races is the five concurrent decides below, not the
  // clock: leaving the timestamps to `now()` makes several messages tie at
  // millisecond resolution, and the assertion on batch order then has no
  // well-defined answer (see `postMessage`).
  const arrivalBase = Date.now()
  const messages = []
  for (const [index, content] of ['first', 'second', 'third', 'fourth', 'fifth'].entries()) {
    messages.push(await postMessage(prisma, seed, content, new Date(arrivalBase + index * 10)))
  }

  // Five rapid decides race for the same (agent, thread) slot.
  const outcomes = await Promise.all(
    messages.map((message) => decideReplyForMessage(prisma, seed, message)),
  )
  assert.deepEqual(
    outcomes.filter((outcome) => outcome === 'claimed'),
    ['claimed'],
  )
  assert.equal(outcomes.filter((outcome) => outcome === 'pended').length, 4)

  // The four mid-run messages are durably recorded; the drain delivers them
  // in thread arrival order regardless of decide-job interleaving. Whichever
  // decide won the slot claimed its message; the other four pended.
  const firstRun = (await runsForThread(prisma, seed))[0]
  assert.ok(firstRun)
  const pendedMessages = messages.filter((message) => message.id !== firstRun.triggerMessageId)
  assert.equal(pendedMessages.length, 4)
  const pendings = await prisma.runThreadPendingMessage.findMany({
    where: { agentId: seed.agentId, threadId: seed.threadId },
    orderBy: [{ message: { createdAt: 'asc' } }, { seq: 'asc' }],
  })
  assert.deepEqual(
    pendings.map((pending) => pending.messageId),
    pendedMessages.map((message) => message.id),
  )

  // The in-flight run completes; the completion path drains the batch.
  await prisma.run.update({
    where: { id: firstRun.id },
    data: { status: 'completed', finishedAt: new Date() },
  })
  const followUpRunId = await drainPendingThreadMessages(prisma, {
    agentId: seed.agentId,
    threadId: seed.threadId,
  })
  assert.ok(followUpRunId)

  // At most 2 runs total: the first run plus ONE batched follow-up.
  const runs = await runsForThread(prisma, seed)
  assert.equal(runs.length, 2)
  const followUp = runs[1]
  assert.ok(followUp)
  assert.equal(followUp.status, 'pending')
  // The latest pending message drives the batch run's prompt/replay backlink.
  assert.equal(followUp.triggerMessageId, pendedMessages[pendedMessages.length - 1]?.id)

  // The batch consumed every pending marker and enqueued exactly one job.
  assert.equal(
    await prisma.runThreadPendingMessage.count({
      where: { agentId: seed.agentId, threadId: seed.threadId },
    }),
    0,
  )
  assert.equal(await queueJobCount(prisma, `run:batch:${followUp.id}`), 1)
  // The job names every message it folded in, in arrival order — what lets an
  // executor conversation lease refuse a batch that mixed in someone else's.
  const [batchJob] = await prisma.$queryRaw<{ payload: RunExecuteJobPayload }[]>`
    SELECT payload FROM queue_jobs WHERE idempotency_key = ${`run:batch:${followUp.id}`}
  `
  assert.deepEqual(batchJob?.payload.batchMessageIds, pendedMessages.map((message) => message.id))
  assert.equal(batchJob?.payload.messageId, followUp.triggerMessageId)

  // A drained batch is not re-delivered.
  assert.equal(
    await drainPendingThreadMessages(prisma, {
      agentId: seed.agentId,
      threadId: seed.threadId,
    }),
    null,
  )

  // The follow-up now holds the slot: the next rapid message pends again.
  const sixth = await postMessage(prisma, seed, 'sixth', new Date(arrivalBase + 50))
  assert.equal(await decideReplyForMessage(prisma, seed, sixth), 'pended')
})

runDatabaseTest('pending survives a lost drain: the re-poll sweep enqueues the follow-up', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  const arrivalBase = Date.now()
  const first = await postMessage(prisma, seed, 'first', new Date(arrivalBase))
  const second = await postMessage(prisma, seed, 'second', new Date(arrivalBase + 10))
  const third = await postMessage(prisma, seed, 'third', new Date(arrivalBase + 20))

  assert.equal(await decideReplyForMessage(prisma, seed, first), 'claimed')
  assert.equal(await decideReplyForMessage(prisma, seed, second), 'pended')
  assert.equal(await decideReplyForMessage(prisma, seed, third), 'pended')
  // An older worker retained the authenticated ingress but wrote no delivery on this marker.
  await prisma.runThreadPendingMessage.updateMany({ where: { messageId: third.id },
    data: { triggerId: null, triggerDeliveryId: null } })

  // The run goes terminal without draining — worker crash between the status
  // update and the drain, or an API-side queued cancel no worker observes.
  const run = (await runsForThread(prisma, seed))[0]
  assert.ok(run)
  await prisma.run.update({
    where: { id: run.id },
    data: { status: 'cancelled', finishedAt: new Date() },
  })

  // The re-poll finds the orphaned pendings and enqueues the batched follow-up.
  // Asserted on this seed's own outcome, not the sweep's return count: the
  // sweep is global, so a concurrent suite's orphan (the api trigger-dispatch
  // test has such a window, and `pnpm -r test` runs both packages at once)
  // legitimately raises that count without saying anything about this thread.
  await sweepPendingThreadMessages(prisma)
  const runs = await runsForThread(prisma, seed)
  assert.equal(runs.length, 2)
  assert.equal(runs[1]?.triggerMessageId, third.id)
  assert.equal(await queueJobCount(prisma, `run:batch:${runs[1]?.id}`), 1)

  // Idempotent: a later sweep produces no further run for this pair.
  await sweepPendingThreadMessages(prisma)
  assert.equal((await runsForThread(prisma, seed)).length, 2)
})

runDatabaseTest('cancelling the in-flight run still fires the batched follow-up', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  const arrivalBase = Date.now()
  const first = await postMessage(prisma, seed, 'first', new Date(arrivalBase))
  const second = await postMessage(prisma, seed, 'second', new Date(arrivalBase + 10))
  const third = await postMessage(prisma, seed, 'third', new Date(arrivalBase + 20))

  assert.equal(await decideReplyForMessage(prisma, seed, first), 'claimed')
  assert.equal(await decideReplyForMessage(prisma, seed, second), 'pended')
  assert.equal(await decideReplyForMessage(prisma, seed, third), 'pended')

  const run = (await runsForThread(prisma, seed))[0]
  assert.ok(run)
  await prisma.run.update({ where: { id: run.id }, data: { status: 'running' } })
  const task = await prisma.task.findFirstOrThrow({ where: { runId: run.id } })

  const deps = {
    prisma,
    realtimeTransport: {
      publishSse: async () => undefined,
      publishWs: async () => undefined,
    },
  } as unknown as ExecutionDependencies
  const context = {
    agent: { id: seed.agentId, agentKind: 'shared' },
    boundAgentIds: [],
    channel: {
      id: seed.channelId,
      organizationId: seed.organizationId,
      systemChannelType: null,
    },
    consumedSources: { list: () => [], privateConversationSources: () => [] },
    run: { id: run.id, threadId: seed.threadId, createdAt: run.createdAt },
    task: { id: task.id },
  } as unknown as RunContext
  const payload: RunExecuteJobPayload = {
    actorContext: actorFor(seed),
    agentId: parseAgentId(seed.agentId),
    interactive: true,
    messageId: first.id,
    runId: parseRunId(run.id),
    taskId: parseTaskId(task.id),
    threadId: parseThreadId(seed.threadId),
  }

  // The cooperative cancel terminalizes the run; the cancel path drains.
  await finalizeCancelledRun(deps, payload, context, null, {
    invocations: [],
    responseText: 'partial answer',
    hadPartialText: true,
    notice: { version: 1, key: 'cancelled', partial: true },
  })

  const cancelled = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(cancelled.status, 'cancelled')
  const delivered = await prisma.message.findFirstOrThrow({
    where: { threadId: seed.threadId, agentId: seed.agentId, role: 'assistant' }, orderBy: { createdAt: 'desc' },
  })
  assert.equal(delivered.content, 'partial answer')
  // The stop notice records its run, so the thought process reopens from it.
  assert.deepEqual(delivered.metadata, {
    postedByRunId: run.id, runStop: { notice: { version: 1, key: 'cancelled', partial: true } },
  })

  // The pended messages became exactly one batched follow-up run.
  const runs = await runsForThread(prisma, seed)
  assert.equal(runs.length, 2)
  assert.equal(runs[1]?.status, 'pending')
  assert.equal(runs[1]?.triggerMessageId, third.id)
  assert.equal(await queueJobCount(prisma, `run:batch:${runs[1]?.id}`), 1)
  assert.equal(
    await prisma.runThreadPendingMessage.count({
      where: { agentId: seed.agentId, threadId: seed.threadId },
    }),
    0,
  )
})

runDatabaseTest('decide-job redelivery after commit is a no-op: one run, no pending, nothing to drain', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  const message = await postMessage(prisma, seed, 'hello')

  // First delivery: claims the slot and commits run R1 for message M.
  assert.equal(await decideReplyForMessage(prisma, seed, message), 'claimed')

  // Redelivery before ack (at-least-once queue): R1 is still active, but the
  // claim must recognize M as already delivered — no pend, no second run.
  assert.equal(await decideReplyForMessage(prisma, seed, message), 'duplicate')
  assert.equal((await runsForThread(prisma, seed)).length, 1)
  assert.equal(
    await prisma.runThreadPendingMessage.count({
      where: { agentId: seed.agentId, threadId: seed.threadId },
    }),
    0,
  )

  // Redelivery after R1 went terminal: any-status dedupe still no-ops, and the
  // slot being free does NOT produce a fresh run for the same message.
  const run = (await runsForThread(prisma, seed))[0]
  assert.ok(run)
  await prisma.run.update({
    where: { id: run.id },
    data: { status: 'completed', finishedAt: new Date() },
  })
  assert.equal(await decideReplyForMessage(prisma, seed, message), 'duplicate')
  assert.equal((await runsForThread(prisma, seed)).length, 1)

  // The drain finds nothing: no batched follow-up is produced for M.
  assert.equal(
    await drainPendingThreadMessages(prisma, {
      agentId: seed.agentId,
      threadId: seed.threadId,
    }),
    null,
  )
  assert.equal((await runsForThread(prisma, seed)).length, 1)
})
