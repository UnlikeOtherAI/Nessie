import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { discardTriggerWakes, drainPendingThreadMessages } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { internalEventKickoffOf } from '@nessie/schemas'

import { fireInternalEvent, InternalEventPayloadTooLarge } from '../../src/control/internal-event-fire.js'
import {
  deliveriesOf,
  FINANCE,
  registerFinanceFixtures,
  researchRequest,
  runJobOf,
  seedFinance,
  WITHDRAWABLE,
  withdrawn,
} from './internal-event-fixture.js'
import { assertGlobalQueuesQuiet } from './support.js'

// The fire path of the universal event trigger (docs/standards/internal-events.md
// → "The fire path"), proved with the finance example: one indexed read, one
// delivery per (trigger, dedupe key), everything in the source's transaction,
// a thread per request through the generic table, a fold into a kickoff still
// waiting, and a recheck that skips or pauses.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

registerFinanceFixtures()

type Logged = { query: string; params: string }

/** A client that records every statement it sends, for the one-read proof. */
const loggingClient = () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const log: Logged[] = []
  prisma.$on('query', (event) => { log.push({ query: event.query, params: event.params }) })
  return { prisma, log }
}

const triggerReads = (log: readonly Logged[]) =>
  log.filter(({ query }) => /^\s*SELECT/i.test(query) && /"agent_triggers"/.test(query))

/**
 * The plan of the read the fire made, from its own text and parameters. Seq
 * scans are discouraged, so on a table this small the plan shows which index
 * can serve the read at all — the partial one, or none.
 */
const planOf = async (prisma: PrismaClient, read: Logged): Promise<string> => {
  const params = JSON.parse(read.params) as unknown[]
  const rows = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off')
    return tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(`EXPLAIN ${read.query}`, ...params)
  })
  return rows.map((row) => row['QUERY PLAN']).join('\n')
}

runDatabaseTest('a fire reads its triggers once, through the partial index, however many other triggers there are', async (t) => {
  const { prisma, log } = loggingClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })

  const fireAndRead = async () => {
    log.length = 0
    const fired = await prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s)))
    assert.equal(fired.kind, 'fired')
    const reads = triggerReads(log)
    assert.equal(reads.length, 1, `one read of agent_triggers, not ${reads.length}:\n${reads.map((r) => r.query).join('\n')}`)
    for (const column of ['event_name', 'scope_kind', 'scope_ref']) assert.match(reads[0]!.query, new RegExp(`"${column}"`))
    return planOf(prisma, reads[0]!)
  }

  const alone = await fireAndRead()
  assert.match(alone, /agent_triggers_internal_event_live_idx/, alone)

  // Fifty triggers of other events and other scopes in the same organisation.
  await prisma.agentTrigger.createMany({
    data: Array.from({ length: 50 }, (_, index) => ({
      agentId: s.agentId,
      type: 'event' as const,
      config: {},
      eventName: `noise.event_${index % 5}`,
      scopeKind: index % 2 === 0 ? 'organization' : 'comms_endpoint',
      scopeRef: index % 2 === 0 ? s.organizationId : randomUUID(),
      targetChannelId: s.channelId,
    })),
  })
  const crowded = await fireAndRead()
  assert.match(crowded, /agent_triggers_internal_event_live_idx/, crowded)
})

runDatabaseTest('a fire nobody listens to writes nothing, and a throw after it leaves nothing either', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const counts = async () => Promise.all([
    prisma.agentTriggerDelivery.count({ where: { trigger: { agentId: s.agentId } } }),
    prisma.message.count({ where: { thread: { channelId: s.channelId } } }),
    prisma.run.count({ where: { agentId: s.agentId } }),
    prisma.thread.count({ where: { channelId: s.channelId } }),
  ])
  const before = await counts()

  // Another organisation's fire, and a fire for an agent with no trigger, find none.
  const elsewhere = { ...researchRequest(s), organizationId: randomUUID() }
  assert.deepEqual(await prisma.$transaction((tx) => fireInternalEvent(tx, elsewhere)), { kind: 'no_trigger' })
  assert.deepEqual(
    await prisma.$transaction((tx) => fireInternalEvent(tx, { ...researchRequest(s), agentId: randomUUID() })),
    { kind: 'no_trigger' },
  )
  assert.deepEqual(await counts(), before)

  // The source's transaction throws after the fire: fact, delivery, kickoff and run go with it.
  await assert.rejects(prisma.$transaction(async (tx) => {
    const fired = await fireInternalEvent(tx, researchRequest(s))
    assert.equal(fired.kind === 'fired' && fired.deliveries[0]?.outcome, 'started')
    throw new Error('the finance request could not be stored')
  }), /could not be stored/)
  assert.deepEqual(await counts(), before)

  // A programming error is a throw, never a silent drop. The schema's limits
  // count characters and the inline limit bytes, so a brief in Czech that the
  // schema admits is still too large to carry inline.
  const heavy = researchRequest(s)
  const brief = { title: 'Q3', question: 'č'.repeat(4_000), constraints: Array.from({ length: 20 }, () => 'č'.repeat(500)) }
  await assert.rejects(
    prisma.$transaction((tx) => fireInternalEvent(tx, { ...heavy, payload: { ...heavy.payload, brief } })),
    InternalEventPayloadTooLarge,
  )
  await assert.rejects(
    prisma.$transaction((tx) => fireInternalEvent(tx, { ...researchRequest(s), subject: null })),
    /needs subject/,
  )
  await assert.rejects(
    prisma.$transaction((tx) => fireInternalEvent(tx, { ...researchRequest(s), summary: { requestId: 'not a uuid' } })),
  )
  assert.deepEqual(await counts(), before)
})

runDatabaseTest('one delivery per dedupe key, one thread per request, and a fire folds into the kickoff that waits', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const requestId = randomUUID()
  const fire = (dedupeKey: string, extra: Partial<Parameters<typeof researchRequest>[1]> = {}) =>
    prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s, { requestId, dedupeKey, ...extra })))

  const first = await fire('ask-1')
  assert.equal(first.kind, 'fired')
  const started = first.kind === 'fired' ? first.deliveries[0]! : assert.fail('fired')
  assert.equal(started.outcome, 'started')
  const again = await fire('ask-1')
  assert.deepEqual(again, {
    kind: 'fired', deliveries: [{ triggerId: s.financeTriggerId, deliveryId: started.deliveryId, threadId: null, outcome: 'duplicate' }],
  })

  // The request's thread: a conversation with the agent, opened by nobody, named for the request.
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: started.threadId! } })
  assert.deepEqual(
    [thread.agentId, thread.channelId, thread.startedByUserId, thread.title],
    [s.agentId, s.channelId, null, 'Research: Q3 variance'],
  )
  assert.deepEqual(thread.metadata, { internalEvent: { triggerId: s.financeTriggerId, event: FINANCE.name, subjectKey: requestId } })

  // The first wake's run is still queued, so the second pends its own kickoff, and the third folds into it.
  const second = await fire('ask-2')
  const third = await fire('ask-3')
  const [pended, folded] = [second, third].map((fired) => fired.kind === 'fired' ? fired.deliveries[0]! : assert.fail('fired'))
  assert.equal(pended!.outcome, 'pended')
  assert.equal(folded!.outcome, 'folded')
  assert.equal(pended!.threadId, thread.id)
  const pending = await prisma.runThreadPendingMessage.findMany({ where: { threadId: thread.id } })
  assert.equal(pending.length, 1, 'one pending row, however many fires folded into it')
  assert.equal(pending[0]!.interactive, false)
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: pending[0]!.messageId } })
  const metadata = internalEventKickoffOf(kickoff.metadata)
  assert.deepEqual(metadata?.events.map((event) => event.deliveryId), [pended!.deliveryId, folded!.deliveryId])
  assert.match(kickoff.content, /2 events since your last run, in order\./)
  assert.equal(kickoff.role, 'system')

  const rows = await deliveriesOf(prisma, s.financeTriggerId)
  assert.deepEqual(rows.map((row) => [row.status, row.envelope.outcome]), [
    ['delivered', 'started'], ['delivered', 'pended'], ['delivered', 'folded'],
  ])
  assert.ok(rows.every((row) => row.source === 'internal_event' && row.dedupeKey?.startsWith(`ie:${FINANCE.name}:`)))
  // Metadata only: the request's brief is in the kickoff, never on the delivery.
  assert.ok(rows.every((row) => !JSON.stringify(row.payload).includes('margin')))
  assert.deepEqual(rows[0]!.envelope.summary, { requestId, correlationId: `fin-${requestId.slice(0, 8)}` })

  // Another request opens another thread, through the generic table.
  const otherId = randomUUID()
  const other = await prisma.$transaction(tx => fireInternalEvent(tx, researchRequest(s, { requestId: otherId, title: 'Travel spend' })))
  const otherThread = other.kind === 'fired' ? other.deliveries[0]!.threadId : null
  assert.ok(otherThread && otherThread !== thread.id)
  assert.equal(await prisma.agentTriggerSubjectThread.count({ where: { triggerId: s.financeTriggerId } }), 2)

  // The two paths that discard waiting work must agree about every event.
  for (const dedupeKey of ['travel-2', 'travel-3']) {
    await prisma.$transaction(tx => fireInternalEvent(tx, researchRequest(s, { requestId: otherId, dedupeKey })))
  }
  await prisma.run.updateMany({ where: { agentId: s.agentId }, data: { status: 'completed', finishedAt: new Date() } })
  await prisma.agentTrigger.update({ where: { id: s.financeTriggerId }, data: { enabled: false, status: 'paused' } })
  await drainPendingThreadMessages(prisma, { agentId: s.agentId, threadId: thread.id })
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: thread.id } }), 0)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: otherThread } }), 1)
  await prisma.$transaction(tx => discardTriggerWakes(tx, s.financeTriggerId))
  for (const id of [thread.id, otherThread]) {
    const settled = (await deliveriesOf(prisma, s.financeTriggerId)).filter(d => d.runThreadId === id)
    assert.deepEqual(settled.map(d => [d.status, d.envelope.outcome, d.envelope.skipReason]), [
      ['delivered', 'started', undefined], ['skipped', 'skipped', 'trigger_paused'], ['skipped', 'skipped', 'trigger_paused'],
    ])
  }
})

runDatabaseTest('an edited rule never folds fresh events into a retired pending kickoff', async t => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const requestId = randomUUID()
  const fire = async (dedupeKey: string) => {
    const result = await prisma.$transaction(tx => fireInternalEvent(tx, researchRequest(s, { requestId, dedupeKey })))
    return result.kind === 'fired' ? result.deliveries[0]! : assert.fail('fired')
  }
  const { threadId } = await fire('first')
  assert.ok(threadId)
  const stale = await fire('before-edit')
  assert.equal(stale.outcome, 'pended')
  const where = { id: s.financeTriggerId }
  await prisma.agentTrigger.update({ where, data: { enabled: false, status: 'paused' } })
  await prisma.agentTrigger.update({ where, data: { enabled: true, status: 'active' } })
  const fresh = await fire('after-edit')
  assert.equal(fresh.outcome, 'pended')
  assert.equal((await fire('same-version')).outcome, 'folded')
  await prisma.run.updateMany({ where: { threadId }, data: { status: 'completed', finishedAt: new Date() } })
  await drainPendingThreadMessages(prisma, { agentId: s.agentId, threadId })
  const status = async (id: string) => (await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id } })).status
  assert.equal(await status(stale.deliveryId), 'skipped')
  assert.equal(await status(fresh.deliveryId), 'delivered')
  assert.equal(await prisma.run.count({ where: { threadId, triggerDeliveryId: fresh.deliveryId } }), 1)
})

runDatabaseTest('a wake acts as the agent, with nobody behind it, for its own delivery', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const fired = await prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s)))
  const delivery = fired.kind === 'fired' ? fired.deliveries[0]! : assert.fail('fired')
  const run = await prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.deliveryId } })
  assert.deepEqual([run.triggerId, run.threadId, run.replyPlacement], [s.financeTriggerId, delivery.threadId, 'channel'])
  const job = await runJobOf(prisma, run.id)
  assert.deepEqual([job.actorContext.actor.actorType, job.actorContext.actor.actorId], ['agent', s.agentId])
  assert.equal(job.actorContext.actionContext['effectiveUserId'], undefined, 'never the installer, never a person')
  assert.equal(job.actorContext.actionContext['purpose'], FINANCE.purpose)
  assert.equal(job.actorContext.actionContext['internalEventDeliveryId'], delivery.deliveryId)
  assert.equal(job.interactive ?? false, false)
  assert.equal(job.actorContext.tenant.organizationId, s.organizationId)
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: job.messageId } })
  assert.match(kickoff.content, /## Why you were woken\nThe internal event finance\.research_requested happened/)
  assert.match(kickoff.content, /## Information for this request\nThis request: "Research: Q3 variance"/)
  assert.match(kickoff.content, /"question": "Why did the margin fall in September\?"/)
  assert.match(kickoff.content, /## This thread\nYou act here as yourself, with no person behind you\./)
  assert.match(kickoff.content, /## Instructions\nResearch the question, then answer with event_result_submit\./)
  assert.match(kickoff.content, /## Answering\nWhen you are done, call event_result_submit once/)
  assert.match(kickoff.content, /- findings: list, each one of the forms below|- findings: list of object/)
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.financeTriggerId } })
  assert.ok(trigger.lastFiredAt, 'the trigger says when it last fired')
})

runDatabaseTest('the recheck skips a withdrawn request, and pauses a trigger whose agent left its channel', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })

  const requestId = randomUUID()
  withdrawn.add(requestId)
  const skipped = await prisma.$transaction((tx) =>
    fireInternalEvent(tx, researchRequest(s, { requestId, event: WITHDRAWABLE.name })))
  assert.deepEqual(skipped.kind === 'fired' ? skipped.deliveries.map((d) => [d.outcome, d.skipReason]) : [], [
    ['skipped', 'request_withdrawn'],
  ])
  const [row] = await deliveriesOf(prisma, s.withdrawableTriggerId)
  assert.deepEqual([row!.status, row!.errorMessage, row!.envelope.skipReason], ['skipped', 'request_withdrawn', 'request_withdrawn'])
  assert.equal(WITHDRAWABLE.skipReasons['request_withdrawn'], 'The request was withdrawn before the agent ran.')
  assert.equal(await prisma.run.count({ where: { triggerId: s.withdrawableTriggerId } }), 0, 'nothing woke')

  // The agent leaves the channel. A fire in a transaction that then throws leaves the trigger as it was…
  await prisma.agentBinding.deleteMany({ where: { agentId: s.agentId, channelId: s.channelId } })
  await assert.rejects(prisma.$transaction(async (tx) => {
    const fired = await fireInternalEvent(tx, researchRequest(s))
    assert.equal(fired.kind === 'fired' && fired.deliveries[0]?.outcome, 'skipped')
    throw new Error('rolled back')
  }), /rolled back/)
  const untouched = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.financeTriggerId } })
  assert.deepEqual([untouched.status, untouched.healthRevision], ['active', 0], 'the pause is the caller\'s transaction\'s')

  // …and one that commits stops it, once, with its alert and a skipped delivery.
  const paused = await prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s)))
  assert.deepEqual(paused.kind === 'fired' ? paused.deliveries.map((d) => [d.outcome, d.skipReason]) : [], [
    ['skipped', 'agent_channel_access_lost'],
  ])
  const stopped = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.financeTriggerId } })
  assert.deepEqual(
    [stopped.enabled, stopped.status, stopped.healthReason, stopped.healthRevision],
    [false, 'error', 'agent_channel_access_lost', 1],
  )
  assert.equal(await prisma.queueJob.count({
    where: { topic: 'trigger.health-alert', payload: { path: ['triggerId'], equals: s.financeTriggerId } },
  }), 1)
  // A stopped trigger matches nothing: the next fire finds no trigger at all.
  assert.deepEqual(await prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s))), { kind: 'no_trigger' })
  await prisma.queueJob.deleteMany({
    where: { topic: 'trigger.health-alert', payload: { path: ['triggerId'], equals: s.financeTriggerId } },
  })
})
