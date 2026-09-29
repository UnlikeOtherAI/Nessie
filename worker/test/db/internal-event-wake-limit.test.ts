import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { defineInternalEvent, registerInternalEventFixture } from '@nessie/schemas'
import { createAgentTrigger } from '@nessie/team-admin'

import { fireInternalEvent, type InternalEventFireOutcome } from '../../src/control/internal-event-fire.js'
import type { InternalEventFireHooks } from '../../src/control/internal-event-hooks.js'
import { deliveriesOf, FINANCE, INSTRUCTIONS, registerFinanceFixtures, researchRequest, seedFinance } from './internal-event-fixture.js'
import { assertGlobalQueuesQuiet } from './support.js'

// A subject's wake limit (docs/standards/internal-events.md → "Wake limits"),
// proved with an untrusted finance fixture limited to two wakes an hour and
// three a day per supplier: the fire past either is skipped as `wake_limit`
// without a hook, a fold into a kickoff still waiting is neither limited nor
// counted, and the count is one read through the partial index of counted
// wakes.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const SUPPLIER = defineInternalEvent({
  ...FINANCE,
  name: 'finance.supplier_message',
  labelKey: 'internalEvents.finance.supplier_message.label',
  descriptionKey: 'internalEvents.finance.supplier_message.description',
  description: 'Wakes the agent for every message a supplier sends the finance team.',
  purpose: 'finance.supplier_message',
  subjectNoun: 'supplier',
  trust: 'untrusted',
  toolCategories: { knowledge: 'safe_only' },
  subjectWakeLimits: { perHour: 2, perDay: 3 },
  result: null,
  skipReasons: {},
})

/** How often the recheck ran: a limited fire must not reach it. */
const rechecks: string[] = []
const countingHooks: InternalEventFireHooks = {
  recheck: async (_tx, context) => {
    rechecks.push(context.fire.dedupeKey)
    return { kind: 'ok', facts: {} }
  },
}

registerFinanceFixtures()
registerInternalEventFixture(SUPPLIER, { fire: countingHooks })

type Logged = { query: string; params: string }

const deliveryOf = (fired: InternalEventFireOutcome) =>
  fired.kind === 'fired' ? fired.deliveries[0]! : assert.fail('the supplier trigger fired')

runDatabaseTest('a subject past its hourly or daily limit wakes nothing, a fold is neither limited nor counted', async (t) => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const log: Logged[] = []
  prisma.$on('query', (event) => { log.push({ query: event.query, params: event.params }) })
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const trigger = await createAgentTrigger(prisma, s.agentId, {
    config: { event: SUPPLIER.name, instructions: INSTRUCTIONS },
    name: 'Supplier messages',
    targetChannelId: s.channelId,
    type: 'event',
  }, { authorUserId: s.ownerId })
  assert.ok(trigger)

  const supplier = randomUUID()
  const fire = async (dedupeKey: string, subject = supplier) => deliveryOf(await prisma.$transaction((tx) =>
    fireInternalEvent(tx, researchRequest(s, { event: SUPPLIER.name, requestId: subject, dedupeKey }))))
  /** What a drain does to the waiting kickoff: takes it, so the next fire cannot fold. */
  const drain = (threadId: string) => prisma.runThreadPendingMessage.deleteMany({ where: { threadId } })
  const written = async () => Promise.all([
    prisma.message.count({ where: { thread: { channelId: s.channelId } } }),
    prisma.run.count({ where: { triggerId: trigger.id } }),
    prisma.runThreadPendingMessage.count({ where: { triggerId: trigger.id } }),
  ])

  // Two wakes in the hour: the first starts, the second pends behind its run.
  const first = await fire('m1')
  assert.equal(first.outcome, 'started')
  const threadId = first.threadId!
  assert.equal((await fire('m2')).outcome, 'pended')
  // At the limit, a third message folds into the kickoff still waiting: that costs no run.
  const folded = await fire('m3')
  assert.deepEqual([folded.outcome, folded.threadId], ['folded', threadId])
  assert.deepEqual(rechecks, ['m1', 'm2', 'm3'])

  // The drain took the kickoff: a fourth in the hour is the limit's, with no hook and nothing written.
  await drain(threadId)
  const before = await written()
  log.length = 0
  const limitedInHour = await fire('m4')
  assert.deepEqual([limitedInHour.outcome, limitedInHour.skipReason, limitedInHour.threadId], ['skipped', 'wake_limit', null])
  assert.deepEqual(rechecks, ['m1', 'm2', 'm3'], 'a limited subject costs no hook')
  assert.deepEqual(await written(), before, 'no kickoff, no run, no pending row')

  // The count is one read, through the partial index that holds only counted
  // wakes — however many folds and skips a stranger's stream has left on the
  // trigger, which every index on the trigger alone would read through.
  const counts = log.filter(({ query }) => /count\(\*\)/i.test(query) && /"subject_key" =/.test(query))
  assert.equal(counts.length, 1, counts.map(({ query }) => query).join('\n'))
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "agent_trigger_deliveries" ("id", "trigger_id", "dedupe_key", "status", "source", "payload", "subject_key")
    SELECT gen_random_uuid(), ${trigger.id}::uuid, 'stream:' || n, 'delivered', 'internal_event',
           jsonb_build_object('outcome', CASE WHEN n % 2 = 0 THEN 'folded' ELSE 'skipped' END), ${supplier}
    FROM generate_series(1, 400) AS n`)
  await prisma.$executeRawUnsafe('ANALYZE "agent_trigger_deliveries"')
  const plan = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off')
    const rows = await tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(
      `EXPLAIN ${counts[0]!.query}`, ...(JSON.parse(counts[0]!.params) as unknown[]),
    )
    return rows.map((row) => row['QUERY PLAN']).join('\n')
  })
  assert.match(plan, /agent_trigger_deliveries_subject_wake_idx/, plan)

  // An hour on, the hour is free and the day holds two counted wakes — the
  // fold was not one of them, nor the stream's four hundred, or the day would
  // be full — so a fifth wakes…
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "agent_trigger_deliveries" SET "created_at" = "created_at" - interval '61 minutes'
    WHERE "trigger_id" = ${trigger.id}::uuid`)
  assert.equal((await fire('m5')).outcome, 'pended')
  // …and a sixth, the day's fourth wake, is the daily limit's.
  await drain(threadId)
  const limitedInDay = await fire('m6')
  assert.deepEqual([limitedInDay.outcome, limitedInDay.skipReason], ['skipped', 'wake_limit'])

  // Another supplier is counted apart.
  const other = await fire('n1', randomUUID())
  assert.equal(other.outcome, 'started')
  assert.notEqual(other.threadId, threadId)

  await prisma.agentTriggerDelivery.deleteMany({ where: { triggerId: trigger.id, dedupeKey: { startsWith: 'stream:' } } })
  const rows = await deliveriesOf(prisma, trigger.id)
  assert.deepEqual(rows.map((row) => [row.status, row.envelope.outcome, row.envelope.skipReason ?? null]), [
    ['delivered', 'started', null], ['delivered', 'pended', null], ['delivered', 'folded', null],
    ['skipped', 'skipped', 'wake_limit'], ['delivered', 'pended', null], ['skipped', 'skipped', 'wake_limit'],
    ['delivered', 'started', null],
  ])
  assert.ok(rows.slice(0, 6).every((row) => row.subjectKey === supplier), 'each delivery names its subject')
  assert.deepEqual(rows.filter((row) => row.status === 'skipped').map((row) => row.errorMessage), ['wake_limit', 'wake_limit'])
})

runDatabaseTest('an event without a limit is never counted, however often its subject fires', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const requestId = randomUUID()
  const outcomes: string[] = []
  for (const dedupeKey of ['a', 'b', 'c', 'd', 'e']) {
    const fired = await prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s, { requestId, dedupeKey })))
    outcomes.push(deliveryOf(fired).outcome)
    await prisma.runThreadPendingMessage.deleteMany({ where: { triggerId: s.financeTriggerId } })
  }
  assert.deepEqual(outcomes, ['started', 'pended', 'pended', 'pended', 'pended'])
})
