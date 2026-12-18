import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { internalEventKickoffOf, type RunExecuteJobPayload } from '@nessie/schemas'

import { fireInternalEvent } from '../../src/control/internal-event-fire.js'
import { rerenderInternalEventKickoff } from '../../src/control/internal-event-wake.js'
import { revalidateQueuedRunAdmission } from '../../src/run/execute/queued-run-admission.js'
import { cancelRefusedWake } from './refused-wake.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runEventResultSubmitTool } from '../../src/run/pa-tools/event-result-tool.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import {
  deliveriesOf,
  FINANCE,
  received,
  registerFinanceFixtures,
  researchRequest,
  runJobOf,
  seedFinance,
  WITHDRAWABLE,
  withdrawn,
  type FinanceSeed,
} from './internal-event-fixture.js'

// An internal event's run (docs/standards/internal-events.md → "The run",
// "Results"): its result comes back once through `event_result_submit`, its
// recheck runs again before the model is asked anything, and its kickoff is
// rendered again from the record as it is when the run starts.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

registerFinanceFixtures()

const RESULT = {
  summary: 'The margin fell because freight costs rose 14% in September.',
  findings: [{ claim: 'Freight costs rose 14% month on month.', confidence: 'high' }],
  sources: ['https://ledger.example.test/reports/2026-09'],
}

/** Fire a request and answer the run it started, with the job it was queued with. */
const started = async (prisma: PrismaClient, s: FinanceSeed, event = FINANCE.name) => {
  const requestId = randomUUID()
  const fired = await prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s, { requestId, event })))
  const delivery = fired.kind === 'fired' ? fired.deliveries[0]! : assert.fail('fired')
  assert.equal(delivery.outcome, 'started')
  const run = await prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.deliveryId } })
  const job = await runJobOf(prisma, run.id)
  return { requestId, delivery, run, job }
}

const toolContext = (
  prisma: PrismaClient,
  s: FinanceSeed,
  woken: Awaited<ReturnType<typeof started>>,
): BuiltinToolRuntimeContext => ({
  actorContext: woken.job.actorContext as unknown as RunExecuteJobPayload['actorContext'],
  agentId: s.agentId,
  agentKind: 'shared',
  channel: { id: s.channelId, organizationId: s.organizationId as never },
  ledgerIdentity: null,
  prisma,
  realtimeTransport: {} as never,
  run: { id: woken.run.id, messageId: woken.job.messageId, threadId: woken.run.threadId },
  toolCallId: randomUUID(),
})

runDatabaseTest('event_result_submit writes the result on its own delivery, once, in the shape the event takes', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const woken = await started(prisma, s)
  const context = toolContext(prisma, s, woken)

  await assert.rejects(
    runEventResultSubmitTool(context, { result: { summary: 'Too short', findings: 'none' } }),
    /does not have the shape this event takes — findings: Expected array/,
  )
  const answered = await runEventResultSubmitTool(context, { result: RESULT })
  assert.match(answered.outputPreview, new RegExp(`Result recorded for delivery ${woken.delivery.deliveryId}`))
  const [row] = await deliveriesOf(prisma, s.financeTriggerId)
  assert.deepEqual(row!.result, RESULT)
  assert.ok(row!.resultAt)
  await assert.rejects(runEventResultSubmitTool(context, { result: RESULT }), /This delivery already has a result\./)

  // A run no result-taking event woke has nothing to submit.
  const chat = { ...context, actorContext: { ...context.actorContext, actionContext: { requestId: randomUUID() } } }
  await assert.rejects(runEventResultSubmitTool(chat as never, { result: RESULT }), /nothing to submit/)
})

runDatabaseTest('a result reaches the event\'s own handler in the same transaction', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const woken = await started(prisma, s, WITHDRAWABLE.name)
  await runEventResultSubmitTool(toolContext(prisma, s, woken), { result: RESULT })
  assert.deepEqual(received.filter((entry) => entry.deliveryId === woken.delivery.deliveryId), [{
    deliveryId: woken.delivery.deliveryId, triggerId: s.withdrawableTriggerId, runId: woken.run.id, result: RESULT,
  }])
})

const runContextOf = (s: FinanceSeed, woken: Awaited<ReturnType<typeof started>>): RunContext => ({
  agent: { id: s.agentId },
  channel: { id: s.channelId, organizationId: s.organizationId },
  run: {
    id: woken.run.id, threadId: woken.run.threadId, triggerId: woken.run.triggerId,
    triggerDeliveryId: woken.run.triggerDeliveryId,
  },
}) as unknown as RunContext

runDatabaseTest('a run whose request was withdrawn after the fire ends before the model is asked', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const woken = await started(prisma, s, WITHDRAWABLE.name)
  const payload = { actorContext: woken.job.actorContext, messageId: woken.job.messageId } as never

  assert.equal(await revalidateQueuedRunAdmission(prisma, runContextOf(s, woken), payload), 'admitted')
  withdrawn.add(woken.requestId)
  const refusal = await revalidateQueuedRunAdmission(prisma, runContextOf(s, woken), payload)
  assert.equal((await deliveriesOf(prisma, s.withdrawableTriggerId))[0]?.status, 'delivered')
  assert.equal(await cancelRefusedWake(prisma, woken.run.id, refusal), true)
  const [row] = await deliveriesOf(prisma, s.withdrawableTriggerId)
  assert.deepEqual(
    [row!.status, row!.errorMessage, row!.envelope.outcome, row!.envelope.skipReason],
    ['skipped', 'request_withdrawn', 'skipped', 'request_withdrawn'],
  )

  // A person who switched the trigger off since the fire stops the run too.
  const other = await started(prisma, s)
  await prisma.agentTrigger.update({ where: { id: s.financeTriggerId }, data: { enabled: false, status: 'paused' } })
  assert.equal(await revalidateQueuedRunAdmission(prisma, runContextOf(s, other), {
    actorContext: other.job.actorContext, messageId: other.job.messageId,
  } as never), 'cancelled')
})

runDatabaseTest('a withdrawn internal event keeps its delivery when another worker claimed the run', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const woken = await started(prisma, s, WITHDRAWABLE.name)
  withdrawn.add(woken.requestId)
  const before = await deliveriesOf(prisma, s.withdrawableTriggerId)
  const refusal = await revalidateQueuedRunAdmission(prisma, runContextOf(s, woken), woken.job as never)
  const { claimRunExecution } = await import('@nessie/db')
  assert.ok((await claimRunExecution(prisma, woken.run.id, randomUUID())).claimed)
  assert.equal(await cancelRefusedWake(prisma, woken.run.id, refusal), false)
  assert.deepEqual(await deliveriesOf(prisma, s.withdrawableTriggerId), before)
})

runDatabaseTest('a kickoff that waited is rendered again from the trigger as it is when its run starts', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const requestId = randomUUID()
  const fire = (dedupeKey: string) =>
    prisma.$transaction((tx) => fireInternalEvent(tx, researchRequest(s, { requestId, dedupeKey })))
  await fire('first')
  const pended = await fire('second')
  const threadId = pended.kind === 'fired' ? pended.deliveries[0]!.threadId! : assert.fail('fired')
  await fire('third')
  const [pending] = await prisma.runThreadPendingMessage.findMany({ where: { threadId } })
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: pending!.messageId } })
  assert.match(kickoff.content, /Research the question, then answer with event_result_submit\./)

  // The instructions changed while the wake waited behind the first run.
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.financeTriggerId } })
  await prisma.agentTrigger.update({
    where: { id: s.financeTriggerId },
    data: { config: { ...trigger.config as object, instructions: { general: 'Cite the ledger page for every figure.' } } },
  })
  const content = await rerenderInternalEventKickoff(prisma, {
    messageId: kickoff.id, metadata: kickoff.metadata, agentId: s.agentId, threadId,
  })
  assert.match(content ?? '', /## Instructions\nCite the ledger page for every figure\./)
  assert.match(content ?? '', /2 events since your last run, in order\./)
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: kickoff.id } })).content, content)
  assert.equal(internalEventKickoffOf(kickoff.metadata)?.events.length, 2)
  // Any other message runs on its own words.
  assert.equal(await rerenderInternalEventKickoff(prisma, {
    messageId: kickoff.id, metadata: { ticketWorkKickoff: {} }, agentId: s.agentId, threadId,
  }), null)
})
