import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type RunStatus } from '@prisma/client'
import Fastify from 'fastify'
import { parseOrganizationId, parseProjectId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { registerRunSteeringRoutes } from '../src/routes/run-steering.js'
import { SECRET_INTERCEPTED_MESSAGE } from '../src/routes/thread-message-create.js'
import { registerThreadRoutes } from '../src/routes/threads.js'

// A thought steer (docs/standards/tech-and-run-budgets.md → "A message reaches
// a working run"): `POST /api/v1/agents/runs/:runId/steer` keeps what the run's stored
// requester typed into its thought process, for that run alone, and both
// thinking reads hand each person back their own inputs with their outcome.
// The worker half — taking an input at a boundary, marking it dropped when the
// run ends first — lives with the worker's steering tests. Seed-scoped.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type World = {
  agentId: string
  channelId: string
  colleagueId: string
  organizationId: string
  otherProjectId: string
  otherTeamId: string
  projectId: string
  requesterId: string
  teamId: string
  threadId: string
}

const seedWorld = async (prisma: PrismaClient, t: { after: (fn: () => Promise<void>) => void }): Promise<World> => {
  const org = await prisma.organization.create({ data: { name: `run-steering ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: 'p2', organizationId: org.id } })
  const otherTeam = await prisma.team.create({ data: { name: 't2', projectId: otherProject.id } })
  const person = (name: string) => prisma.user.create({
    data: { email: `run-steering-${name}-${randomUUID()}@example.com`, displayName: name },
  })
  const [requester, colleague] = await Promise.all([person('Jana'), person('Bob')])
  const channel = await prisma.channel.create({
    data: { label: 'c', slug: `c-${randomUUID()}`, organizationId: org.id, projectId: project.id, teamId: team.id },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'Fin', organizationId: org.id, teamId: team.id } })
  const world: World = {
    agentId: agent.id,
    channelId: channel.id,
    colleagueId: colleague.id,
    organizationId: org.id,
    otherProjectId: otherProject.id,
    otherTeamId: otherTeam.id,
    projectId: project.id,
    requesterId: requester.id,
    teamId: team.id,
    threadId: thread.id,
  }
  t.after(async () => {
    // Inputs and thought chunks go with their runs.
    await prisma.run.deleteMany({ where: { threadId: world.threadId } })
    await prisma.message.deleteMany({ where: { threadId: world.threadId } })
    await prisma.thread.deleteMany({ where: { channelId: world.channelId } })
    await prisma.channel.deleteMany({ where: { id: world.channelId } })
    await prisma.agent.deleteMany({ where: { id: world.agentId } })
    await prisma.team.deleteMany({ where: { id: { in: [world.teamId, world.otherTeamId] } } })
    await prisma.project.deleteMany({ where: { id: { in: [world.projectId, world.otherProjectId] } } })
    await prisma.user.deleteMany({ where: { id: { in: [world.requesterId, world.colleagueId] } } })
    await prisma.organization.deleteMany({ where: { id: world.organizationId } })
    await prisma.$disconnect()
  })
  return world
}

const TERMINAL: RunStatus[] = ['completed', 'failed', 'cancelled']

const createRun = (
  prisma: PrismaClient,
  world: World,
  status: RunStatus,
  requesterId: string | null = world.requesterId,
) => prisma.run.create({
  data: {
    agentId: world.agentId,
    status,
    steeringRequesterUserId: requesterId,
    threadId: world.threadId,
    ...(TERMINAL.includes(status) ? { finishedAt: new Date() } : {}),
  },
})

type Caller = { userId: string; teamId?: string }

const call = async (
  prisma: PrismaClient,
  world: World,
  caller: Caller,
  request: { method: 'GET' | 'POST'; url: string; payload?: Record<string, unknown> },
) => {
  const app = Fastify({ logger: false })
  const teamId = caller.teamId ?? world.teamId
  const projectId = teamId === world.teamId ? world.projectId : world.otherProjectId
  const deps = {
    allowedCorsOrigins: [],
    buildChannelRealtimeScopes: () => [],
    config: { mode: 'selfHosted' },
    prisma,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: (): AuthorizedActionContext => ({
      actor: { actorType: 'user', actorId: caller.userId, roles: ['member'] },
      actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(teamId) },
      tenant: {
        organizationId: parseOrganizationId(world.organizationId),
        projectId: parseProjectId(projectId),
        teamId: parseTeamId(teamId),
      },
    }),
  }
  registerRunSteeringRoutes(app, deps as never)
  registerThreadRoutes(app, deps as never)
  try {
    const response = await app.inject(request)
    return { status: response.statusCode, body: response.json() }
  } finally {
    await app.close()
  }
}

const steer = (prisma: PrismaClient, world: World, runId: string, payload: Record<string, unknown>, caller?: Caller) =>
  call(prisma, world, caller ?? { userId: world.requesterId }, {
    method: 'POST', payload, url: `/api/v1/agents/runs/${runId}/steer`,
  })

const bootstrap = (prisma: PrismaClient, world: World, userId: string) =>
  call(prisma, world, { userId }, { method: 'GET', url: `/api/v1/messaging/threads/${world.threadId}/thinking` })

const fullLog = (prisma: PrismaClient, world: World, runId: string, userId: string) =>
  call(prisma, world, { userId }, { method: 'GET', url: `/api/v1/messaging/threads/${world.threadId}/runs/${runId}/thinking` })

const nudge = 'Přeskoč krok čtyři — účtenka z Makity je soukromá, nepočítej ji.'

runDatabaseTest('steer: the requester\'s input waits, and a repeat of its id is the same row', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma, t)
  const run = await createRun(prisma, world, 'running')
  const id = randomUUID()

  const first = await steer(prisma, world, run.id, { id, content: nudge })
  assert.equal(first.status, 201)
  assert.deepEqual({ ...first.body.data, createdAt: undefined }, {
    chunkId: null, content: nudge, createdAt: undefined, dropReason: null, id, runId: run.id, state: 'waiting',
    sentToChatAt: null, sentMessageId: null,
  })
  const stored = await prisma.runSteeringInput.findUniqueOrThrow({ where: { id } })
  assert.equal(stored.userId, world.requesterId)
  assert.equal(stored.runId, run.id)

  const again = await steer(prisma, world, run.id, { id, content: 'a retry carries the same key' })
  assert.equal(again.status, 200, 'a retried send is not a second input')
  assert.deepEqual(again.body.data, first.body.data)
  assert.equal(await prisma.runSteeringInput.count({ where: { runId: run.id } }), 1)

  // The run ended before reading it: a retry still finds the row, with why.
  await prisma.run.update({ where: { id: run.id }, data: { finishedAt: new Date(), status: 'completed' } })
  await prisma.runSteeringInput.update({ where: { id }, data: { droppedAt: new Date(), dropReason: 'finished' } })
  const late = await steer(prisma, world, run.id, { id, content: nudge })
  assert.equal(late.status, 200)
  assert.equal(late.body.data.state, 'dropped')
  assert.equal(late.body.data.dropReason, 'finished')
})

runDatabaseTest('steer: nobody but the stored requester, inside their team, learns the run exists', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma, t)
  const run = await createRun(prisma, world, 'running')
  const takesNothing = await createRun(prisma, world, 'running', null)
  const refusals = [
    await steer(prisma, world, run.id, { id: randomUUID(), content: nudge }, { userId: world.colleagueId }),
    await steer(prisma, world, takesNothing.id, { id: randomUUID(), content: nudge }),
    await steer(prisma, world, run.id, { id: randomUUID(), content: nudge }, {
      teamId: world.otherTeamId, userId: world.requesterId,
    }),
    await steer(prisma, world, randomUUID(), { id: randomUUID(), content: nudge }),
    await steer(prisma, world, 'not-a-run', { id: randomUUID(), content: nudge }),
  ]
  for (const [index, refusal] of refusals.entries()) {
    assert.equal(refusal.status, 404, `refusal ${index}`)
    assert.equal(refusal.body.error.code, 'RUN_NOT_FOUND', `refusal ${index}`)
  }
  assert.equal(await prisma.runSteeringInput.count({ where: { runId: { in: [run.id, takesNothing.id] } } }), 0)
})

runDatabaseTest('steer: only a working run takes a steer', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma, t)
  for (const status of ['pending', 'waiting_approval', 'waiting_input', ...TERMINAL] as const) {
    const run = await createRun(prisma, world, status)
    const refused = await steer(prisma, world, run.id, { id: randomUUID(), content: nudge })
    assert.equal(refused.status, 409, status)
    assert.equal(refused.body.error.code, 'RUN_NOT_STEERABLE', status)
    assert.equal(await prisma.runSteeringInput.count({ where: { runId: run.id } }), 0, status)
  }
})

runDatabaseTest('steer: an empty, oversize or malformed body, and a credential, write nothing', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma, t)
  const run = await createRun(prisma, world, 'running')
  const id = randomUUID()
  for (const [label, payload] of [
    ['empty', { id, content: '' }],
    ['blank', { id, content: '   \n ' }],
    ['oversize', { id, content: 'x'.repeat(4001) }],
    ['no id', { content: nudge }],
    ['not a uuid', { id: 'draft-1', content: nudge }],
    ['unknown field', { id, content: nudge, rootMessageId: randomUUID() }],
  ] as const) {
    const refused = await steer(prisma, world, run.id, payload)
    assert.equal(refused.status, 400, label)
    assert.equal(refused.body.error.code, 'VALIDATION_ERROR', label)
  }

  const credential = await steer(prisma, world, run.id, {
    id, content: 'Use key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH for the export',
  })
  assert.equal(credential.status, 422)
  assert.equal(credential.body.error.code, 'SECRET_INTERCEPTED')
  assert.equal(credential.body.error.message, SECRET_INTERCEPTED_MESSAGE, 'the same answer a chat send gets')
  assert.equal(await prisma.runSteeringInput.count({ where: { runId: run.id } }), 0)
})

runDatabaseTest('steer: an id already used for another run or by another person is a conflict', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma, t)
  const mine = await createRun(prisma, world, 'running')
  const myOther = await createRun(prisma, world, 'running')
  const colleagues = await createRun(prisma, world, 'running', world.colleagueId)
  const id = randomUUID()
  assert.equal((await steer(prisma, world, mine.id, { id, content: nudge })).status, 201)

  for (const [label, runId, userId] of [
    ['another run', myOther.id, world.requesterId],
    ['another person', colleagues.id, world.colleagueId],
  ] as const) {
    const conflict = await steer(prisma, world, runId, { id, content: 'Same key, different place' }, { userId })
    assert.equal(conflict.status, 409, label)
    assert.equal(conflict.body.error.code, 'STEERING_INPUT_ID_CONFLICT', label)
  }
  const kept = await prisma.runSteeringInput.findMany({ where: { id } })
  assert.equal(kept.length, 1)
  assert.equal(kept[0]?.runId, mine.id)
  assert.equal(kept[0]?.content, nudge)
})

const takenInput = async (prisma: PrismaClient, world: World, runId: string, content: string) => {
  const chunk = await prisma.runThinkingChunk.create({ data: { content, kind: 'message', runId } })
  const input = await prisma.runSteeringInput.create({
    data: {
      chunkId: chunk.id, content, createdAt: new Date(Date.now() - 60_000), id: randomUUID(),
      runId, takenAt: new Date(), userId: world.requesterId,
    },
  })
  return { chunk, input }
}

runDatabaseTest('thinking reads: each person gets back their own inputs, with their outcome', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma, t)
  const run = await createRun(prisma, world, 'running')
  const { chunk, input: taken } = await takenInput(prisma, world, run.id, 'Nech vrtačku mimo.')
  const waitingId = randomUUID()
  assert.equal((await steer(prisma, world, run.id, { id: waitingId, content: nudge })).status, 201)

  const own = await bootstrap(prisma, world, world.requesterId)
  assert.equal(own.status, 200)
  const [live] = own.body.data.runs
  assert.deepEqual(
    live.steeringInputs.map((input: Record<string, unknown>) => [input.id, input.state, input.chunkId]),
    [[taken.id, 'taken', chunk.id.toString()], [waitingId, 'waiting', null]],
    'oldest first, each with its state; a taken one names the chunk it was read as',
  )
  const ownLog = await fullLog(prisma, world, run.id, world.requesterId)
  assert.equal(ownLog.status, 200)
  assert.deepEqual(ownLog.body.data.steeringInputs, live.steeringInputs)

  // A colleague in the room reads the thought process — never anyone's inputs.
  const theirs = await bootstrap(prisma, world, world.colleagueId)
  assert.equal(theirs.status, 200)
  assert.deepEqual(theirs.body.data.runs[0].steeringInputs, [])
  const theirLog = await fullLog(prisma, world, run.id, world.colleagueId)
  assert.equal(theirLog.status, 200)
  assert.deepEqual(theirLog.body.data.steeringInputs, [])

  // Once the run has ended, only the full log carries it — with why it was not read.
  await prisma.run.update({ where: { id: run.id }, data: { finishedAt: new Date(), status: 'cancelled' } })
  await prisma.runSteeringInput.update({
    data: { droppedAt: new Date(), dropReason: 'stopped' }, where: { id: waitingId },
  })
  assert.deepEqual((await bootstrap(prisma, world, world.requesterId)).body.data.runs, [])
  const afterwards = await fullLog(prisma, world, run.id, world.requesterId)
  assert.equal(afterwards.status, 200)
  assert.deepEqual(
    afterwards.body.data.steeringInputs.map((input: Record<string, unknown>) => [input.state, input.dropReason]),
    [['taken', null], ['dropped', 'stopped']],
  )
})

runDatabaseTest('thinking reads: every message entry names who wrote it', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma, t)
  const run = await createRun(prisma, world, 'running')
  const chat = await prisma.message.create({
    data: {
      content: 'The figure is 4 120 Kč, not 4 210.', role: 'user', threadId: world.threadId, userId: world.colleagueId,
    },
  })
  const agentChat = await prisma.message.create({
    data: { agentId: world.agentId, content: 'Za březen máme 12 400 Kč.', role: 'assistant', threadId: world.threadId },
  })
  await prisma.runThinkingChunk.create({
    data: { content: 'Going through receipts.', kind: 'reasoning', runId: run.id },
  })
  await prisma.runThinkingChunk.create({
    data: { content: chat.content, kind: 'message', messageId: chat.id, runId: run.id },
  })
  await takenInput(prisma, world, run.id, 'Nech vrtačku mimo.')
  await prisma.runThinkingChunk.create({
    data: { content: agentChat.content, kind: 'message', messageId: agentChat.id, runId: run.id },
  })
  // A chat message removed since the run read it: the copy stays, its author is unknown.
  await prisma.runThinkingChunk.create({
    data: { content: 'Ignore that', kind: 'message', messageId: randomUUID(), runId: run.id },
  })

  const expected = [
    ['reasoning', undefined, undefined],
    ['message', world.colleagueId, null],
    ['message', world.requesterId, null],
    ['message', null, world.agentId],
    ['message', null, null],
  ]
  const authors = (entries: Array<Record<string, unknown>>) =>
    entries.map((entry) => [entry.kind, entry.authorUserId, entry.authorAgentId])
  // Whoever reads the log sees the same authors — the viewer decides nothing here.
  const log = await fullLog(prisma, world, run.id, world.colleagueId)
  assert.equal(log.status, 200)
  assert.deepEqual(authors(log.body.data.entries), expected)
  assert.equal('authorUserId' in log.body.data.entries[0], false, 'only a message entry has an author')
  assert.equal('authorAgentId' in log.body.data.entries[0], false)
  const live = await bootstrap(prisma, world, world.requesterId)
  assert.deepEqual(authors(live.body.data.runs[0].entries), expected)
})
