import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import { WORKFLOW_SECRET_REDACTION } from '@nessie/team-admin'

import { executeWorkflowRun } from '../../src/control/workflows.js'
import { runDatabaseTest } from './support.js'
import { seedWorkflowInstallation as seedInstallation, seedWorkflowRun as seedRun,
  workflowLocalActor, type WorkflowLocalSeed } from './workflow-local-fixture.js'


// W15 (message_send posts through the deterministic seam, no inference) and
// W16 (`when:` guard) end-to-end against the real executor. Every assertion is
// scoped to this file's own seed; the only queue jobs these paths can write
// are the W3 terminal events, cleaned up by workflowRunId like the sibling
// suites.

type Seed = WorkflowLocalSeed

const SECRET_REF = 'secret_mcp_cafedeadbeef'

const executionContext = (seed: Seed, run: { startedByActorId: string; startedByActorType: string }) => ({
  actorContext: workflowLocalActor(seed, run), ledgerIdentity: null,
})

const cleanup = async (prisma: PrismaClient, seeds: Seed[], runIds: string[]) => {
  // Queue jobs written by these suites carry no threadId; scope the delete to
  // the seeds' own workflow runs (the runs/mailbox rules in AGENTS.md).
  for (const runId of runIds) {
    await prisma.$executeRaw`
      DELETE FROM queue_jobs
      WHERE topic = 'trigger.event.dispatch'
        AND payload->'payload'->>'workflowRunId' = ${runId}
    `.catch(() => undefined)
  }
  await prisma.organization.deleteMany({
    where: { id: { in: seeds.map((seed) => seed.organizationId) } },
  })
  await prisma.user.deleteMany({ where: { id: { in: seeds.map(seed => seed.userId) } } })
}

const stepRunsOf = (prisma: PrismaClient, workflowRunId: string) =>
  prisma.workflowStepRun.findMany({
    orderBy: { sequence: 'asc' },
    where: { workflowRunId },
  })

runDatabaseTest('message_send refuses an existing channel in another organisation without publishing', async (t) => {
  const prisma = new PrismaClient()
  const origin = await seedInstallation(prisma)
  const restricted = await seedInstallation(prisma)
  const run = await seedRun(prisma, origin, { graph: { steps: [{
    id: 'announce', type: 'tool', title: 'Announce',
    input: { toolName: 'message_send', channelId: restricted.channelId, body: 'Withheld workflow announcement' },
  }] } })
  t.after(async () => {
    await cleanup(prisma, [origin, restricted], [run.id])
    await prisma.$disconnect()
  })

  await executeWorkflowRun({ prisma, workflowRunId: run.id, ...executionContext(origin, run) })

  const [step] = await stepRunsOf(prisma, run.id)
  assert.equal(step?.status, 'failed')
  assert.match(step?.errorMessage ?? '', /Message target is unavailable for this workflow run/u)

  // The denied destination and installation default are both observed.
  const where = { thread: { channelId: { in: [origin.channelId, restricted.channelId] } } }
  assert.equal(await prisma.message.count({ where }), 0)
  assert.equal(await prisma.run.count({ where }), 0)
  assert.equal(await prisma.agentMailboxMessage.count({ where: { workflowRunId: run.id } }), 0)
})

runDatabaseTest('message_send requires present destination access even for the workflow owner', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const runIds: string[] = []
  t.after(async () => {
    await cleanup(prisma, [seed], runIds)
    await prisma.$disconnect()
  })
  await prisma.channel.update({ where: { id: seed.channelId }, data: { visibility: 'private' } })
  const thread = await prisma.thread.create({ data: { channelId: seed.channelId } })
  const announcement = 'Synthetic workflow announcement'
  const execute = async (channelId: string, threadId: string, actorType: 'user' | 'service' = 'user') => {
    const run = await seedRun(prisma, seed, { actorType, graph: { steps: [{
      id: 'announce', type: 'tool', title: 'Announce',
      input: { toolName: 'message_send', channelId, threadId, body: announcement },
    }] } })
    runIds.push(run.id)
    await executeWorkflowRun({ prisma, workflowRunId: run.id, ...executionContext(seed, run) })
    return (await stepRunsOf(prisma, run.id))[0]
  }
  const readMessages = (threadId: string) => prisma.message.findMany({ where: { threadId },
    select: { id: true, content: true, userId: true }, orderBy: { id: 'asc' } })
  assert.equal((await execute(seed.channelId, thread.id))?.status, 'completed')
  const published = await readMessages(thread.id)
  assert.equal(published.length, 1)
  assert.equal(published[0]?.content, announcement)
  assert.equal(published[0]?.userId, seed.userId)

  // Without its own member identity a structural installation cannot use the
  // private room. For the owner, revoke only room participation.
  const serviceDenied = await execute(seed.channelId, thread.id, 'service')
  await prisma.channelMember.deleteMany({ where: { channelId: seed.channelId, userId: seed.userId } })
  const memberDenied = await execute(seed.channelId, thread.id)
  assert.deepEqual(await readMessages(thread.id), published)

  const siblingProject = await prisma.project.create({ data: { name: 'Sibling', organizationId: seed.organizationId } })
  const siblingTeam = await prisma.team.create({ data: { name: 'Sibling', projectId: siblingProject.id } })
  const sibling = await prisma.channel.create({ data: { label: 'Sibling', slug: 'sibling', visibility: 'public',
    organizationId: seed.organizationId, projectId: siblingProject.id, teamId: siblingTeam.id } })
  const siblingThread = await prisma.thread.create({ data: { channelId: sibling.id } })
  const siblingDenied = await execute(sibling.id, siblingThread.id)
  assert.deepEqual(await readMessages(siblingThread.id), [])
  for (const denied of [serviceDenied, memberDenied, siblingDenied]) {
    assert.equal(denied?.status, 'failed')
    assert.equal(denied?.errorMessage, 'Message target is unavailable for this workflow run.')
  }

  await prisma.channel.update({ where: { id: seed.channelId }, data: { visibility: 'public' } })
  assert.equal((await execute(seed.channelId, thread.id))?.errorMessage,
    'Message target is unavailable for this workflow run.')
  assert.equal((await execute(seed.channelId, thread.id, 'service'))?.status, 'completed')
  const afterService = await readMessages(thread.id)
  assert.equal(afterService.length, 2)
  assert.deepEqual(afterService.filter(message => message.userId === seed.userId), published)
  assert.equal(afterService.find(message => message.userId === null)?.content, announcement)

  const announcements = await prisma.channel.create({ data: {
    label: 'Announcements', slug: 'announcements', organizationId: seed.organizationId,
    projectId: seed.projectId, teamId: seed.teamId,
    members: { create: { userId: seed.userId } },
  } })
  const announcementsThread = await prisma.thread.create({ data: { channelId: announcements.id } })
  assert.equal((await execute(announcements.id, announcementsThread.id, 'service'))?.errorMessage,
    'Message target is unavailable for this workflow run.')
  await prisma.channel.update({ where: { id: announcements.id }, data: { adminOnlyPosting: true } })
  assert.equal((await execute(announcements.id, announcementsThread.id))?.errorMessage,
    'Message target is unavailable for this workflow run.')
  assert.deepEqual(await readMessages(announcementsThread.id), [])
  assert.equal(await prisma.run.count({ where: {
    threadId: { in: [thread.id, siblingThread.id, announcementsThread.id] },
  } }), 0)
  assert.equal(await prisma.agentMailboxMessage.count({ where: { workflowRunId: { in: runIds } } }), 0)
})

runDatabaseTest('W15: message_send posts a real message to the installation channel and completes — no agent run', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const graph = {
    steps: [
      {
        id: 'announce',
        // An empty channelId is what the step form stores once its channel is cleared.
        input: { body: 'Deploy finished: {{ workflow.input.version }}', channelId: '', toolName: 'message_send' },
        title: 'Announce',
        type: 'tool',
      },
    ],
  }
  const run = await seedRun(prisma, seed, { graph, workflowInput: { version: 'v42' } })
  t.after(async () => {
    await cleanup(prisma, [seed], [run.id])
    await prisma.$disconnect()
  })

  await executeWorkflowRun({
    prisma,
    workflowRunId: run.id,
    ...executionContext(seed, run),
  })

  const message = await prisma.message.findFirst({
    where: {
      thread: { channelId: seed.channelId },
    },
  })
  assert.ok(message, 'expected a channel message')
  assert.equal(message.content, 'Deploy finished: v42')
  // The durable actor is the user starter, so the post is theirs.
  assert.equal(message.userId, seed.userId)
  assert.equal(message.role, 'user')
  const metadata = message.metadata as { workflow?: { runId?: string; stepRunId?: string } }
  assert.equal(metadata.workflow?.runId, run.id)

  const refreshedRun = await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(refreshedRun.status, 'completed')
  const steps = await stepRunsOf(prisma, run.id)
  assert.equal(steps.length, 1)
  assert.equal(steps[0]?.status, 'completed')

  // The whole point: delivery without paying for inference.
  const agentRuns = await prisma.run.count({
    where: { thread: { channelId: seed.channelId } },
  })
  assert.equal(agentRuns, 0)
  assert.equal(
    await prisma.agentMailboxMessage.count({ where: { workflowRunId: run.id } }),
    0,
  )
})

runDatabaseTest('W15: a tainted secret_* binding never reaches the persisted message content', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma, {
    resolvedBindings: { apiKey: SECRET_REF, channel: '#ops' },
  })
  const graph = {
    steps: [
      {
        id: 'announce',
        input: {
          body: 'Posting {{ workflow.bindings.apiKey }} to {{ workflow.bindings.channel }}',
          toolName: 'message_send',
        },
        title: 'Announce',
        type: 'tool',
      },
    ],
  }
  const run = await seedRun(prisma, seed, { graph })
  t.after(async () => {
    await cleanup(prisma, [seed], [run.id])
    await prisma.$disconnect()
  })

  await executeWorkflowRun({
    prisma,
    workflowRunId: run.id,
    ...executionContext(seed, run),
  })

  const message = await prisma.message.findFirst({
    where: { thread: { channelId: seed.channelId } },
  })
  assert.ok(message, 'expected a channel message')
  assert.equal(
    message.content,
    `Posting ${WORKFLOW_SECRET_REDACTION} to #ops`,
  )
  // W0's boundary holds at this new sink: no shape of the ref survives.
  assert.equal(message.content.includes(SECRET_REF), false)
  assert.equal(message.content.includes('secret_'), false)

  const refreshedRun = await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(refreshedRun.status, 'completed')

  // The persisted step artifacts are sinks too.
  const [stepRun] = await stepRunsOf(prisma, run.id)
  assert.equal(JSON.stringify(stepRun?.input).includes(SECRET_REF), false)
  assert.equal(JSON.stringify(stepRun?.output).includes(SECRET_REF), false)
})

runDatabaseTest('W16: a falsy when: marks the step skipped and the run continues to completion', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const graph = {
    steps: [
      {
        id: 'guarded',
        input: { body: 'must never post', toolName: 'message_send' },
        title: 'Guarded',
        type: 'tool',
        when: "workflow.input.notify == 'yes'",
      },
      {
        id: 'after',
        input: { body: 'after {{ steps.guarded.status }}', toolName: 'message_send' },
        title: 'After',
        type: 'tool',
      },
    ],
  }
  const run = await seedRun(prisma, seed, { graph, workflowInput: { notify: 'no' } })
  t.after(async () => {
    await cleanup(prisma, [seed], [run.id])
    await prisma.$disconnect()
  })

  await executeWorkflowRun({
    prisma,
    workflowRunId: run.id,
    ...executionContext(seed, run),
  })

  const steps = await stepRunsOf(prisma, run.id)
  assert.equal(steps.length, 2)
  // Skipped — not failed, not halted.
  assert.equal(steps[0]?.status, 'skipped')
  // markWorkflowStepRunSkipped records the reason on errorMessage.
  assert.equal(steps[0]?.errorMessage, 'Skipped: when guard evaluated falsy.')
  assert.ok(steps[0]?.finishedAt)
  // And the run continued: the next step ran with the skipped status visible.
  assert.equal(steps[1]?.status, 'completed')

  const refreshedRun = await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(refreshedRun.status, 'completed')

  // Exactly one message: the guarded step's body never posted, and the follow-up
  // rendered the skipped status, proving the guard's document matches the
  // binding resolver's scope.
  const messages = await prisma.message.findMany({
    where: { thread: { channelId: seed.channelId } },
  })
  assert.equal(messages.length, 1)
  assert.equal(messages[0]?.content, 'after skipped')
})

runDatabaseTest('W16: a truthy when: runs the step normally', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const graph = {
    steps: [
      {
        id: 'guarded',
        input: { body: 'truthy path posted', toolName: 'message_send' },
        title: 'Guarded',
        type: 'tool',
        when: "workflow.input.notify == 'yes'",
      },
    ],
  }
  const run = await seedRun(prisma, seed, { graph, workflowInput: { notify: 'yes' } })
  t.after(async () => {
    await cleanup(prisma, [seed], [run.id])
    await prisma.$disconnect()
  })

  await executeWorkflowRun({
    prisma,
    workflowRunId: run.id,
    ...executionContext(seed, run),
  })

  const steps = await stepRunsOf(prisma, run.id)
  assert.equal(steps.length, 1)
  assert.equal(steps[0]?.status, 'completed')

  const message = await prisma.message.findFirst({
    where: { thread: { channelId: seed.channelId } },
  })
  assert.equal(message?.content, 'truthy path posted')

  const refreshedRun = await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(refreshedRun.status, 'completed')
})
