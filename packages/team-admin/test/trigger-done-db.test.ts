import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type AgentTriggerStatus, type AgentTriggerType, type Prisma } from '@prisma/client'

import { mapTriggerRecord } from '../src/trigger-core.js'
import { isDoneOneOffSchedule } from '../src/trigger-done.js'
import { listAgentTriggers, listDoneAgentTriggers, updateAgentTrigger } from '../src/trigger-lifecycle.js'

/**
 * A done one-off schedule, said once and answered the same way everywhere.
 *
 * The rule exists twice in `trigger-done.ts`: once for a row in hand (what the
 * record carries as `done`) and once for the database (what the live list
 * leaves out and the done list pages). This suite holds both to one table of
 * every shape a trigger row takes, and proves the two lists split an agent's
 * triggers with nothing lost: a JSON path comparison answers NULL for a
 * missing key, and a filter that let NULL through a negation would drop a
 * trigger from both lists without failing anything.
 *
 * Cleanup is scoped to this suite's own organisation.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const FUTURE = new Date('2099-01-01T09:00:00.000Z')
const PAST = '2020-01-01T09:00:00.000Z'

type Shape = {
  config: Record<string, unknown>
  done: boolean
  enabled?: boolean
  name: string
  nextRunAt: Date | null
  status: AgentTriggerStatus
  type: AgentTriggerType
}

const SHAPES: Shape[] = [
  // The two doors that write a one-off, after it has run.
  { name: 'agent one-off, ran', type: 'scheduled', status: 'active', nextRunAt: null, done: true,
    config: { mode: 'once', at: PAST, prompt: 'remind me' } },
  { name: 'editor one-off, ran', type: 'scheduled', status: 'paused', nextRunAt: null, done: true,
    config: { prompt: 'remind me' } },
  { name: 'one-off cancelled after it ran', type: 'scheduled', status: 'paused', enabled: false, nextRunAt: null,
    done: true, config: { mode: 'once', at: PAST } },
  { name: 'one-off with no config at all, ran', type: 'scheduled', status: 'active', nextRunAt: null, done: true,
    config: {} },
  { name: 'one-off whose cron is JSON null, ran', type: 'scheduled', status: 'active', nextRunAt: null, done: true,
    config: { cron: null } },
  // `mode: 'once'` is what the scheduler reads, whatever else the config holds.
  { name: 'once with a cron beside it, ran', type: 'scheduled', status: 'active', nextRunAt: null, done: true,
    config: { cron: '0 9 * * *', mode: 'once' } },
  // The same one-offs, still waiting.
  { name: 'agent one-off, waiting', type: 'scheduled', status: 'active', nextRunAt: FUTURE, done: false,
    config: { mode: 'once', at: FUTURE.toISOString() } },
  { name: 'editor one-off, waiting', type: 'scheduled', status: 'active', nextRunAt: FUTURE, done: false,
    config: { prompt: 'remind me' } },
  { name: 'one-off turned off before it ran', type: 'scheduled', status: 'paused', enabled: false,
    nextRunAt: FUTURE, done: false, config: { prompt: 'remind me' } },
  // Stopped by a failure: it keeps its own word and its remedy.
  { name: 'one-off in error', type: 'scheduled', status: 'error', nextRunAt: null, done: false,
    config: { mode: 'once', at: PAST } },
  { name: 'one-off needing reauthorization', type: 'scheduled', status: 'needs_reauthorization', nextRunAt: null,
    done: false, config: { prompt: 'remind me' } },
  // Recurrences, live and ended. An ended one is Turned off, not done.
  { name: 'cron, live', type: 'scheduled', status: 'active', nextRunAt: FUTURE, done: false,
    config: { cron: '0 9 * * 1-5', timezone: 'Europe/Prague' } },
  { name: 'cron past its end', type: 'scheduled', status: 'paused', nextRunAt: null, done: false,
    config: { cron: '0 9 * * 1-5', until: PAST } },
  { name: 'cron past its end, unknown mode', type: 'scheduled', status: 'paused', nextRunAt: null, done: false,
    config: { cron: '0 9 * * 1-5', mode: 'weekly' } },
  { name: 'interval, live', type: 'interval', status: 'active', nextRunAt: FUTURE, done: false,
    config: { interval_minutes: 5 } },
  { name: 'interval past its end', type: 'interval', status: 'paused', nextRunAt: null, done: false,
    config: { interval_minutes: 5, until: PAST } },
  // Every other type has no next run by nature and is never done.
  { name: 'webhook', type: 'webhook', status: 'active', nextRunAt: null, done: false, config: { apiKey: 'ntk_x' } },
  { name: 'manual', type: 'manual', status: 'active', nextRunAt: null, done: false, config: {} },
  { name: 'open event', type: 'event', status: 'paused', nextRunAt: null, done: false, config: { events: ['x.y'] } },
]

for (const shape of SHAPES) {
  test(`a row in hand: ${shape.name} is ${shape.done ? 'done' : 'not done'}`, () => {
    assert.equal(isDoneOneOffSchedule(shape), shape.done)
  })
}

test('a config that is not an object has no cron, so a spent schedule with one is done', () => {
  for (const config of [null, 'text', ['cron']]) {
    assert.equal(isDoneOneOffSchedule({ config, nextRunAt: null, status: 'active', type: 'scheduled' }), true)
  }
})

test('the record says done only when it is, and never as false', () => {
  const base = {
    agentId: null, createdAt: new Date(PAST), description: null, enabled: true, id: randomUUID(), lastFiredAt: null,
    name: 'r', targetChannelId: null, targetThreadId: null, reportThreadId: null, updatedAt: new Date(PAST), workflowInstallationId: null,
  }
  const done = mapTriggerRecord({ ...base, config: { mode: 'once' }, nextRunAt: null, status: 'active',
    type: 'scheduled' })
  assert.equal(done.done, true)
  const live = mapTriggerRecord({ ...base, config: { cron: '0 9 * * *' }, nextRunAt: FUTURE, status: 'active',
    type: 'scheduled' })
  assert.equal(Object.hasOwn(live, 'done'), false, 'absent rather than false, so a list of records stays small')
})

type Seed = {
  agentId: string
  channelId: string
  organizationId: string
  otherThreadId: string
  teamId: string
  threadId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `trigger-done ${suffix}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const channel = await prisma.channel.create({
    data: { label: 'c', slug: `c-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const otherThread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({
    data: { name: `A ${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  return {
    agentId: agent.id, channelId: channel.id, organizationId: organization.id, otherThreadId: otherThread.id,
    teamId: team.id, threadId: thread.id,
  }
}

const createTrigger = (
  prisma: PrismaClient,
  seeded: Seed,
  shape: Omit<Shape, 'done'> & { createdAt?: Date; threadId?: string },
) => prisma.agentTrigger.create({
  data: {
    agentId: seeded.agentId,
    config: shape.config as Prisma.InputJsonValue,
    ...(shape.createdAt ? { createdAt: shape.createdAt } : {}),
    enabled: shape.enabled ?? true,
    name: shape.name,
    nextRunAt: shape.nextRunAt,
    status: shape.status,
    targetChannelId: seeded.channelId,
    targetThreadId: shape.threadId ?? seeded.threadId,
    type: shape.type,
  },
})

const withSeed = async (run: (prisma: PrismaClient, seeded: Seed) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await run(prisma, seeded)
  } finally {
    await prisma.organization.delete({ where: { id: seeded.organizationId } })
    await prisma.$disconnect()
  }
}

const EVERYBODY = { authorUserId: null }
const names = (records: { name?: string }[]): string[] => records.map((record) => record.name ?? '').sort()

runDatabaseTest('the live list and the done list split an agent\'s triggers by the same rule, losing none', async () => {
  await withSeed(async (prisma, seeded) => {
    for (const shape of SHAPES) await createTrigger(prisma, seeded, shape)

    const live = await listAgentTriggers(prisma, seeded.agentId, EVERYBODY, { state: 'live' })
    const done = await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY, { limit: 100 })
    const all = await listAgentTriggers(prisma, seeded.agentId)

    assert.deepEqual(names(live), SHAPES.filter((shape) => !shape.done).map((shape) => shape.name).sort())
    assert.deepEqual(names(done.data), SHAPES.filter((shape) => shape.done).map((shape) => shape.name).sort())
    assert.equal(done.meta.total, SHAPES.filter((shape) => shape.done).length)
    assert.equal(live.length + done.data.length, all.length, 'every trigger is in exactly one of the two lists')
    assert.equal(all.length, SHAPES.length)

    // The record carries the same answer the database gave.
    for (const record of all) {
      const shape = SHAPES.find((candidate) => candidate.name === record.name)
      assert.equal(record.done === true, shape?.done, `${record.name}: record and table agree`)
    }
    assert.ok(live.every((record) => record.done !== true))
    assert.ok(done.data.every((record) => record.done === true))
  })
})

runDatabaseTest('done one-offs are paged newest first, forwards and back, with a total', async () => {
  await withSeed(async (prisma, seeded) => {
    const liveRow = await createTrigger(prisma, seeded, {
      config: { cron: '0 9 * * *' }, name: 'live', nextRunAt: FUTURE, status: 'active', type: 'scheduled',
    })
    for (let index = 1; index <= 7; index += 1) {
      await createTrigger(prisma, seeded, {
        config: { mode: 'once' },
        createdAt: new Date(Date.UTC(2026, 0, index)),
        name: `done ${index}`,
        nextRunAt: null,
        status: 'active',
        type: 'scheduled',
      })
    }

    const first = await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY, { limit: 3 })
    assert.deepEqual(first.data.map((record) => record.name), ['done 7', 'done 6', 'done 5'])
    assert.equal(first.meta.total, 7)
    assert.equal(first.meta.hasMore, true)
    assert.equal(first.meta.prevCursor, null)

    const second = await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY,
      { cursor: first.meta.nextCursor ?? undefined, limit: 3 })
    assert.deepEqual(second.data.map((record) => record.name), ['done 4', 'done 3', 'done 2'])
    assert.equal(second.meta.hasMore, true)

    const third = await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY,
      { cursor: second.meta.nextCursor ?? undefined, limit: 3 })
    assert.deepEqual(third.data.map((record) => record.name), ['done 1'])
    assert.equal(third.meta.hasMore, false)

    const back = await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY,
      { cursor: second.meta.prevCursor ?? undefined, direction: 'backward', limit: 3 })
    assert.deepEqual(back.data.map((record) => record.name), ['done 7', 'done 6', 'done 5'])

    // The live list is the same on every page of the done one: it is not paged.
    const live = await listAgentTriggers(prisma, seeded.agentId, EVERYBODY, { state: 'live' })
    assert.deepEqual(live.map((record) => record.id), [liveRow.id])
  })
})

runDatabaseTest('a conversation narrows the done list to its own, and counts only those', async () => {
  await withSeed(async (prisma, seeded) => {
    const spent = { config: { mode: 'once' }, nextRunAt: null, status: 'active' as const, type: 'scheduled' as const }
    await createTrigger(prisma, seeded, { ...spent, name: 'here' })
    await createTrigger(prisma, seeded, { ...spent, name: 'elsewhere', threadId: seeded.otherThreadId })

    const here = await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY, { threadId: seeded.threadId })
    assert.deepEqual(names(here.data), ['here'])
    assert.equal(here.meta.total, 1)
    const both = await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY, {})
    assert.deepEqual(names(both.data), ['elsewhere', 'here'])
  })
})

runDatabaseTest('on the Personal Assistant each list holds only the reader\'s own triggers', async () => {
  await withSeed(async (prisma, seeded) => {
    const mine = randomUUID()
    const theirs = randomUUID()
    const spent = { nextRunAt: null, status: 'active' as const, type: 'scheduled' as const }
    await createTrigger(prisma, seeded, { ...spent, config: { mode: 'once', createdByUserId: mine }, name: 'mine, done' })
    await createTrigger(prisma, seeded, { ...spent, config: { mode: 'once', createdByUserId: theirs },
      name: 'theirs, done' })
    await createTrigger(prisma, seeded, { config: { cron: '0 9 * * *', createdByUserId: mine }, name: 'mine, live',
      nextRunAt: FUTURE, status: 'active', type: 'scheduled' })
    await createTrigger(prisma, seeded, { config: { cron: '0 9 * * *', createdByUserId: theirs }, name: 'theirs, live',
      nextRunAt: FUTURE, status: 'active', type: 'scheduled' })

    const holder = { authorUserId: mine, teamId: seeded.teamId }
    assert.deepEqual(names((await listDoneAgentTriggers(prisma, seeded.agentId, holder, {})).data), ['mine, done'])
    assert.deepEqual(names(await listAgentTriggers(prisma, seeded.agentId, holder, { state: 'live' })), ['mine, live'])
    // Another team's session reaches neither.
    const elsewhere = { authorUserId: mine, teamId: randomUUID() }
    assert.deepEqual((await listDoneAgentTriggers(prisma, seeded.agentId, elsewhere, {})).data, [])
  })
})

runDatabaseTest('giving a done one-off a new time makes it live again, from either door', async () => {
  await withSeed(async (prisma, seeded) => {
    const fromAgent = await createTrigger(prisma, seeded, {
      config: { mode: 'once', at: PAST }, name: 'agent', nextRunAt: null, status: 'active', type: 'scheduled',
    })
    const fromEditor = await createTrigger(prisma, seeded, {
      config: { prompt: 'remind me' }, name: 'editor', nextRunAt: null, status: 'paused', type: 'scheduled',
    })
    assert.equal((await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY, {})).meta.total, 2)

    // What the trigger editor saves for a one-off: its switch and a new time.
    for (const trigger of [fromAgent, fromEditor]) {
      const saved = await updateAgentTrigger(prisma,
        { organizationId: seeded.organizationId, triggerId: trigger.id },
        { enabled: true, nextRunAt: FUTURE.toISOString() })
      assert.equal(saved?.status, 'active')
      assert.equal(saved?.nextRunAt, FUTURE.toISOString())
      assert.equal(saved?.done, undefined)
    }

    assert.equal((await listDoneAgentTriggers(prisma, seeded.agentId, EVERYBODY, {})).meta.total, 0)
    assert.deepEqual(names(await listAgentTriggers(prisma, seeded.agentId, EVERYBODY, { state: 'live' })),
      ['agent', 'editor'])
  })
})
