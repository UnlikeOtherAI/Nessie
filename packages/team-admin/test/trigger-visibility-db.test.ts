import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type AgentTriggerType, type Prisma } from '@prisma/client'

import { TriggerConfigRefusalError } from '../src/trigger-config-refusal.js'
import { mapTriggerRecord } from '../src/trigger-core.js'
import { listAgentTriggers } from '../src/trigger-lifecycle.js'
import {
  defaultTriggerVisibility, isTriggerVisibleTo, privateTriggerOwnerOf, resolveTriggerVisibility, teamTriggerWhere,
  triggerVisibilityIsChosen, triggerVisibilityOf, visibleTriggerWhere, type TriggerVisibility,
} from '../src/trigger-visibility.js'

/**
 * Private or team-wide, said once and answered the same way everywhere
 * (docs/standards/trigger-visibility.md).
 *
 * The rule exists twice in `trigger-visibility.ts`: once for a row in hand
 * (what the record carries as `visibility`, and what a tool checks before it
 * touches a trigger) and once for the database (what every list filters on).
 * This suite holds both to one table of every shape a row takes. A JSON path
 * comparison answers NULL for a key that is not there, so a filter written as
 * a negation would show a row to nobody, or to everybody, without failing
 * anything.
 *
 * Cleanup is scoped to this suite's own organisation.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const MINE = randomUUID()
const THEIRS = randomUUID()
const ORIGIN = (userId: string) => ({ organizationId: randomUUID(), teamId: randomUUID(), userId })

type Shape = {
  config: Record<string, unknown>
  name: string
  /** Whose it is when private; null for a private row whose owner is unreadable. */
  owner?: string | null
  type: AgentTriggerType
  visibility: TriggerVisibility
}

const SHAPES: Shape[] = [
  // Carries nobody: the team's.
  { name: 'schedule with no identity', type: 'scheduled', visibility: 'team', config: { cron: '0 9 * * *' } },
  { name: 'schedule an agent made unattended', type: 'scheduled', visibility: 'team',
    config: { cron: '0 9 * * *', createdViaTool: true } },
  { name: 'team schedule with its payer', type: 'scheduled', visibility: 'team',
    config: { cron: '0 9 * * *', authorUserId: MINE, authorizerOrigin: ORIGIN(MINE) } },
  { name: 'team webhook', type: 'webhook', visibility: 'team',
    config: { apiKey: 'ntk_x', authorUserId: THEIRS, authorizerOrigin: ORIGIN(THEIRS) } },
  { name: 'manual with no config', type: 'manual', visibility: 'team', config: {} },
  { name: 'owner is JSON null', type: 'interval', visibility: 'team',
    config: { interval_minutes: 5, createdByUserId: null } },
  // Carries a person: theirs alone.
  { name: 'my schedule', type: 'scheduled', visibility: 'private', owner: MINE,
    config: { cron: '0 9 * * *', createdByUserId: MINE, launchOrigin: ORIGIN(MINE) } },
  { name: 'their schedule', type: 'scheduled', visibility: 'private', owner: THEIRS,
    config: { cron: '0 9 * * *', createdByUserId: THEIRS, launchOrigin: ORIGIN(THEIRS) } },
  { name: 'their schedule with an unrelated sentry key', type: 'scheduled', visibility: 'private', owner: THEIRS,
    config: { cron: '0 9 * * *', sentry: {}, createdByUserId: THEIRS, launchOrigin: ORIGIN(THEIRS) } },
  { name: 'my interval with an unrelated sentry key', type: 'interval', visibility: 'private', owner: MINE,
    config: { interval_minutes: 5, sentry: {}, createdByUserId: MINE, launchOrigin: ORIGIN(MINE) } },
  { name: 'my webhook', type: 'webhook', visibility: 'private', owner: MINE,
    config: { apiKey: 'ntk_y', createdByUserId: MINE, launchOrigin: ORIGIN(MINE) } },
  { name: 'their open event', type: 'event', visibility: 'private', owner: THEIRS,
    config: { events: ['x.y'], createdByUserId: THEIRS, launchOrigin: ORIGIN(THEIRS) } },
  { name: 'my manual, sentry key JSON null', type: 'manual', visibility: 'private', owner: MINE,
    config: { sentry: null, createdByUserId: MINE, launchOrigin: ORIGIN(MINE) } },
  // A person it cannot name is nobody's: hidden from everyone rather than shown to all.
  { name: 'malformed owner', type: 'scheduled', visibility: 'private', owner: null,
    config: { cron: '0 9 * * *', createdByUserId: 42 } },
  // A Sentry webhook replays its installer and files issues for everybody.
  { name: 'sentry webhook', type: 'webhook', visibility: 'team',
    config: { apiKey: 'ntk_z', sentry: { organizationSlug: 'acme' }, createdByUserId: THEIRS,
      launchOrigin: ORIGIN(THEIRS) } },
]

const AGENT = randomUUID()

for (const shape of SHAPES) {
  test(`a row in hand: ${shape.name} is ${shape.visibility}`, () => {
    const row = { agentId: AGENT, config: shape.config, type: shape.type }
    assert.equal(triggerVisibilityOf(row), shape.visibility)
    assert.equal(privateTriggerOwnerOf(row), shape.owner ?? null)
    assert.equal(isTriggerVisibleTo(row, MINE), shape.visibility === 'team' || shape.owner === MINE)
    assert.equal(isTriggerVisibleTo(row, null), shape.visibility === 'team', 'a token or an agent reads the team\'s')
  })
}

test('a workflow\'s trigger is its team\'s, whatever its config carries', () => {
  const row = { agentId: null, type: 'scheduled' as const, config: { createdByUserId: MINE, launchOrigin: ORIGIN(MINE) } }
  assert.equal(triggerVisibilityOf(row), 'team')
  assert.equal(privateTriggerOwnerOf(row), null)
  assert.equal(isTriggerVisibleTo(row, THEIRS), true)
})

test('a config that is not an object carries nobody', () => {
  for (const config of [null, 'text', ['createdByUserId']]) {
    assert.equal(triggerVisibilityOf({ agentId: AGENT, config, type: 'webhook' }), 'team')
  }
})

test('the record says whose it is, for every surface', () => {
  const base = {
    agentId: AGENT, createdAt: new Date(), description: null, enabled: true, id: randomUUID(), lastFiredAt: null,
    name: 'r', nextRunAt: null, status: 'active' as const, targetChannelId: null, targetThreadId: null, reportThreadId: null,
    type: 'webhook' as const, updatedAt: new Date(), workflowInstallationId: null,
  }
  const mine = mapTriggerRecord({ ...base, config: { createdByUserId: MINE, launchOrigin: ORIGIN(MINE) } })
  assert.equal(mine.visibility, 'private')
  assert.equal(Object.hasOwn(mine.config, 'createdByUserId'), false, 'who it is stays on the server')
  assert.equal(mapTriggerRecord({ ...base, config: { authorizerOrigin: ORIGIN(MINE) } }).visibility, 'team')
})

const shared = { agentKind: 'shared', visibility: 'team' as const }
const refusal = (run: () => unknown): string => {
  try { run() } catch (error) {
    assert.ok(error instanceof TriggerConfigRefusalError)
    assert.equal(error.refusals[0]?.path, 'visibility')
    return error.refusals[0]?.reason ?? ''
  }
  return assert.fail('expected a refusal')
}

test('a person chooses on a shared agent, and nobody says otherwise', () => {
  for (const type of ['manual', 'scheduled', 'interval', 'webhook', 'event'] as const) {
    const config = type === 'event' ? { events: ['x.y'] } : {}
    assert.equal(triggerVisibilityIsChosen(type, config), true)
    assert.equal(resolveTriggerVisibility({ agent: shared, config, requested: 'private', type }), 'private')
    assert.equal(resolveTriggerVisibility({ agent: shared, config, requested: 'team', type }), 'team')
    assert.equal(resolveTriggerVisibility({ agent: shared, config, requested: undefined, type }),
      defaultTriggerVisibility(type))
  }
  assert.equal(defaultTriggerVisibility('scheduled'), 'private', 'a schedule is its creator\'s, as it always was')
  assert.equal(defaultTriggerVisibility('interval'), 'private')
  assert.equal(defaultTriggerVisibility('webhook'), 'team')
  assert.equal(defaultTriggerVisibility('event'), 'team')
  assert.equal(defaultTriggerVisibility('manual'), 'team')
})

test('the team\'s project work is team-wide, and asking for private is refused in words', () => {
  const fixed: Array<[AgentTriggerType, Record<string, unknown>]> = [
    ['ticket_changed', {}], ['document_changed', {}], ['event', { event: 'board.issue_arrived' }],
    ['webhook', { sentry: { organizationSlug: 'acme' } }],
  ]
  for (const [type, config] of fixed) {
    assert.equal(triggerVisibilityIsChosen(type, config), false)
    assert.equal(resolveTriggerVisibility({ agent: shared, config, requested: undefined, type }), 'team')
    assert.equal(resolveTriggerVisibility({ agent: shared, config, requested: 'team', type }), 'team')
    assert.match(refusal(() => resolveTriggerVisibility({ agent: shared, config, requested: 'private', type })),
      /always team-wide/)
  }
})

test('the Personal Assistant\'s and a private agent\'s triggers are private, whatever the type', () => {
  const assistant = { agentKind: 'personal_assistant', visibility: 'team' as const }
  const owned = { agentKind: 'shared', visibility: 'private' as const }
  for (const type of ['manual', 'scheduled', 'webhook', 'event'] as const) {
    const config = type === 'event' ? { events: ['x.y'] } : {}
    assert.equal(resolveTriggerVisibility({ agent: assistant, config, requested: undefined, type }), 'private')
    assert.equal(resolveTriggerVisibility({ agent: owned, config, requested: undefined, type }), 'private')
    assert.match(refusal(() => resolveTriggerVisibility({ agent: assistant, config, requested: 'team', type })),
      /Personal Assistant/)
    assert.match(refusal(() => resolveTriggerVisibility({ agent: owned, config, requested: 'team', type })),
      /private agent/)
  }
  // A private agent's ticket work still runs as the agent: the type decides before the agent does.
  assert.equal(resolveTriggerVisibility({ agent: owned, config: {}, requested: undefined, type: 'ticket_changed' }),
    'team')
})

type Seed = { agentId: string; channelId: string; organizationId: string; threadId: string }

const withSeed = async (run: (prisma: PrismaClient, seeded: Seed) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `trigger-visibility ${suffix}` } })
  try {
    const project = await prisma.project.create({ data: { name: 'p', organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
    const channel = await prisma.channel.create({
      data: { label: 'c', slug: `c-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
    })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({
      data: { name: `A ${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
    })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    for (const shape of SHAPES) {
      await prisma.agentTrigger.create({ data: {
        agentId: agent.id, config: shape.config as Prisma.InputJsonValue, name: shape.name,
        targetChannelId: channel.id, targetThreadId: thread.id, type: shape.type,
      } })
    }
    await run(prisma, { agentId: agent.id, channelId: channel.id, organizationId: organization.id,
      threadId: thread.id })
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
}

const names = (rows: { name?: string | null }[]): string[] => rows.map((row) => row.name ?? '').sort()
const expected = (viewer: string | null): string[] => SHAPES
  .filter((shape) => shape.visibility === 'team' || (viewer !== null && shape.owner === viewer))
  .map((shape) => shape.name).sort()

runDatabaseTest('the database answers every shape as the row in hand does, for each reader', async () => {
  await withSeed(async (prisma, seeded) => {
    for (const viewer of [MINE, THEIRS, randomUUID(), null]) {
      const rows = await prisma.agentTrigger.findMany({
        where: { AND: [{ agentId: seeded.agentId }, visibleTriggerWhere(viewer)] }, select: { name: true },
      })
      assert.deepEqual(names(rows), expected(viewer))
    }
    const team = await prisma.agentTrigger.findMany({
      where: { AND: [{ agentId: seeded.agentId }, teamTriggerWhere] }, select: { name: true },
    })
    assert.deepEqual(names(team), expected(null))
    // Every row is somebody's or the team's: no reader sees more than all of them, and each row has an answer.
    const all = await prisma.agentTrigger.findMany({ where: { agentId: seeded.agentId } })
    assert.equal(all.length, SHAPES.length)
    for (const row of all) {
      const shape = SHAPES.find((candidate) => candidate.name === row.name)
      assert.equal(mapTriggerRecord(row).visibility, shape?.visibility, `${row.name}: record and table agree`)
    }
  })
})

runDatabaseTest('an agent\'s list holds the team\'s triggers and the reader\'s own, and nobody else\'s', async () => {
  await withSeed(async (prisma, seeded) => {
    const list = async (viewerUserId?: string | null) =>
      names(await listAgentTriggers(prisma, seeded.agentId, { authorUserId: null, viewerUserId }))
    assert.deepEqual(await list(MINE), expected(MINE))
    assert.deepEqual(await list(THEIRS), expected(THEIRS))
    assert.deepEqual(await list(null), expected(null))
    assert.deepEqual(await list(), expected(null), 'a caller that names nobody reads the team\'s alone')
    assert.deepEqual(names(await listAgentTriggers(prisma, seeded.agentId)), expected(null))
  })
})
