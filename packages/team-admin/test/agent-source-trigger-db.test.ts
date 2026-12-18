import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  defineInternalEvent, FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE, registerInternalEventFixture,
  unregisterInternalEventFixture,
} from '@nessie/schemas'

import {
  conversationSourceTriggerWhere, isConversationSourceTrigger, isStandingTrigger, sourceTriggerCandidateSelect,
  standingTriggerWhere, type SourceTriggerCandidate,
} from '../src/agent-source-trigger.js'
import { createSourceTrigger, withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * Which triggers are conversation sources, and which of those are standing
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1), asked of a
 * row in hand and of the database, held to one answer for every shape.
 */

const runDatabaseTest = (name: string, body: (t: TestContext) => Promise<void>) =>
  (process.env.DATABASE_URL ? test : test.skip)(name, async (t) => {
    registerInternalEventFixture(FIXED)
    try {
      await body(t)
    } finally {
      unregisterInternalEventFixture(FIXED)
    }
  })

/** An internal event whose runs share one fixed thread, as no shipped event does yet. */
const FIXED = defineInternalEvent({
  ...FINANCE,
  name: 'sourcestest.fixed_ping',
  labelKey: 'internalEvents.sourcestest.fixed_ping.label',
  descriptionKey: 'internalEvents.sourcestest.fixed_ping.description',
  description: 'Wakes the agent in one fixed thread.',
  purpose: 'sourcestest.fixed',
  threads: 'fixed',
  subjectWakeLimits: undefined,
})

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'

const candidate = (overrides: Partial<SourceTriggerCandidate>): SourceTriggerCandidate => ({
  admittedMailboxId: null, agentId: A, config: { cron: '0 9 * * 1' }, crmWatchId: null, eventName: null,
  guestBookingAllocationId: null, managedSourceKey: null, nextRunAt: new Date(), personalSmsAccessId: null,
  retiredAt: null, status: 'active', type: 'scheduled', workflowInstallationId: null, ...overrides,
})

/** An arrival watch's `config.watch` (docs/standards/arrival-watches.md). */
const watch = (fields: Record<string, unknown>) => ({ version: 1, source: 'email', label: 'Montage replies',
  from: ['@montage.example'], until: '2099-01-01T00:00:00.000Z', ...fields })

test('the standing list: recurring schedules, intervals, events and webhooks of an agent', () => {
  registerInternalEventFixture(FIXED)
  try {
    for (const overrides of [
      {}, { type: 'interval', config: { interval_minutes: 30 } }, { type: 'event', config: { events: ['x.y'] } },
      { type: 'webhook', config: { apiKey: 'k' } }, { type: 'event', eventName: FIXED.name, config: {} },
      { config: { cron: '0 9 * * *', skipWhenEmpty: 'true' } },
      { type: 'event', config: { events: ['x.y'], watch: watch({ repeat: true }) } },
    ] satisfies Array<Partial<SourceTriggerCandidate>>) {
      assert.equal(isStandingTrigger(candidate(overrides)), true, JSON.stringify(overrides))
    }
  } finally {
    unregisterInternalEventFixture(FIXED)
  }
})

test('sources that are not standing: a pending one-off, a manual trigger, skipWhenEmpty, a watch for one arrival', () => {
  for (const overrides of [
    { config: { mode: 'once', at: '2099-01-01T00:00:00Z' } },
    { config: {} },
    { type: 'manual', config: {} },
    { config: { cron: '0 9 * * *', skipWhenEmpty: true } },
    { type: 'event', config: { events: ['x.y'], watch: watch({ repeat: false }) } },
  ] satisfies Array<Partial<SourceTriggerCandidate>>) {
    assert.equal(isConversationSourceTrigger(candidate(overrides)), true, JSON.stringify(overrides))
    assert.equal(isStandingTrigger(candidate(overrides)), false, JSON.stringify(overrides))
  }
})

test('never a source: done, an ended watch, platform, mailbox, routed, workflow, untrusted, ticket, document, per-subject', () => {
  const refused: Array<[string, Partial<SourceTriggerCandidate>]> = [
    ['done one-off', { config: { mode: 'once' }, nextRunAt: null }],
    ['ended watch', { type: 'event', config: { watch: watch({ repeat: true, endedAt: '2026-12-18T09:00:00.000Z' }) } }],
    ['ticket work', { type: 'ticket_changed' }],
    ['document work', { type: 'document_changed' }],
    ['untrusted input', { type: 'webhook', config: { untrustedInput: {} } }],
    ['untrusted input stored as null', { type: 'webhook', config: { untrustedInput: null } }],
    ['check-back', { type: 'event', managedSourceKey: 'agent-reminder:x' }],
    ['retired (channel policy)', { type: 'event', retiredAt: new Date() }],
    ['own mailbox', { type: 'event', admittedMailboxId: B }],
    ['CRM watch', { type: 'event', crmWatchId: B }],
    ['booking', { type: 'event', guestBookingAllocationId: B }],
    ['personal SMS', { type: 'event', personalSmsAccessId: B }],
    ['workflow', { workflowInstallationId: B }],
    ['per-subject event', { type: 'event', eventName: FINANCE.name, config: {} }],
    ['unknown event', { type: 'event', eventName: 'gone.event', config: {} }],
    ['no agent', { agentId: null }],
  ]
  for (const [name, overrides] of refused) {
    assert.equal(isConversationSourceTrigger(candidate(overrides)), false, name)
    assert.equal(isStandingTrigger(candidate(overrides)), false, name)
  }
})

/** One row per shape, all in the seeded DM; the database must pick the same ones. */
const seedShapes = async (prisma: PrismaClient, seed: SourceSeed): Promise<string[]> => {
  const make = (input: Parameters<typeof createSourceTrigger>[2], data: Prisma.AgentTriggerUncheckedUpdateInput = {}) =>
    createSourceTrigger(prisma, seed, input).then((row) => Object.keys(data).length === 0 ? row
      : prisma.agentTrigger.update({ where: { id: row.id }, data }))
  const later = new Date('2099-01-01')
  const mailbox = await prisma.agentMailbox.create({ data: { organizationId: seed.organizationId,
    agentId: seed.agentId, teamId: seed.teamId, address: `scout-${seed.dmId}@example.test`, channelId: seed.roomId } })
  const rows = await Promise.all([
    make({}, { nextRunAt: later }),
    make({ type: 'interval', config: { interval_minutes: 30 } }),
    make({ type: 'webhook', config: { apiKey: 'k' } }),
    make({ type: 'manual', config: {} }),
    make({ config: { mode: 'once', cron: '0 9 * * *' } }, { nextRunAt: later }),
    make({ config: { mode: 'once', cron: '0 9 * * *' } }),
    make({ config: {} }, { nextRunAt: later }),
    make({ config: {} }, { status: 'error' }),
    make({ config: { cron: '0 9 * * *', skipWhenEmpty: true } }),
    make({ config: { cron: '0 9 * * *', skipWhenEmpty: false } }),
    make({ config: { cron: '0 9 * * *', skipWhenEmpty: 'true' } }),
    make({ type: 'webhook', config: { untrustedInput: { kind: 'form' } } }),
    // The key alone marks it, JSON null included.
    make({ type: 'webhook', config: { untrustedInput: null } }),
    make({ type: 'event', config: { watch: watch({ repeat: true }) } }),
    make({ type: 'event', config: { watch: watch({ repeat: false }) } }),
    make({ type: 'event', config: { watch: watch({}) } }),
    make({ type: 'event', config: { watch: watch({ repeat: true, endedAt: '2026-12-18T09:00:00.000Z' }) } }),
    make({ type: 'event', config: { watch: null } }),
    make({ type: 'event', config: { watch: 'broken' } }),
    make({ type: 'ticket_changed', config: {} }),
    make({ type: 'document_changed', config: {} }),
    make({}, { managedSourceKey: 'agent-reminder:x' }),
    make({}, { retiredAt: new Date() }),
    make({ type: 'event', config: {} }, { eventName: FINANCE.name, scopeKind: 'organization',
      scopeRef: seed.organizationId }),
    make({ type: 'event', config: {} }, { eventName: FIXED.name, scopeKind: 'organization',
      scopeRef: seed.organizationId }),
  ])
  // The mailbox's own trigger is made by the database (`sync_agent_mail_admitted_trigger`): aim it at the DM.
  const own = await prisma.agentTrigger.update({ where: { admittedMailboxId: mailbox.id },
    data: { targetChannelId: seed.dmId, targetThreadId: seed.chatId } })
  return [...rows, own].map((row) => row.id)
}

runDatabaseTest('the database picks the same sources and standing triggers as TypeScript, row by row', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const ids = await seedShapes(prisma, seed)
    const rows = await prisma.agentTrigger.findMany({ where: { id: { in: ids } },
      select: { ...sourceTriggerCandidateSelect, id: true } })
    const picked = async (where: Prisma.AgentTriggerWhereInput) => new Set((await prisma.agentTrigger.findMany({
      where: { AND: [{ id: { in: ids } }, where] }, select: { id: true } })).map((row) => row.id))
    const sources = await picked(conversationSourceTriggerWhere())
    const standing = await picked(standingTriggerWhere())
    for (const row of rows) {
      assert.equal(sources.has(row.id), isConversationSourceTrigger(row), `source: ${JSON.stringify(row)}`)
      assert.equal(standing.has(row.id), isStandingTrigger(row), `standing: ${JSON.stringify(row)}`)
    }
    assert.equal(standing.size, 8,
      'schedule, interval, webhook, both non-skip schedules, the fixed event, the repeating watch and a null watch')
    assert.equal(sources.size, 16,
      'plus manual, two pending one-offs, a failed one-off, the skip schedule and three watches that do not repeat')
    await prisma.agentMailbox.deleteMany({ where: { agentId: seed.agentId } })
  })
})
