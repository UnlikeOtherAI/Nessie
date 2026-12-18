import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createAgentTrigger } from '@nessie/team-admin'

import { fireInternalEvent } from '../../src/control/internal-event-fire.js'
import { FIXED_DIGEST, INSTRUCTIONS, registerFinanceFixtures, researchRequest, seedFinance } from './internal-event-fixture.js'
import { assertGlobalQueuesQuiet } from './support.js'

/**
 * A `fixed` internal event's first fire (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → D1): it wakes the agent where its trigger reports, not at its target, and
 * stamps that thread on the delivery in the transaction that queues the run.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

registerFinanceFixtures()

runDatabaseTest('a fixed event\'s first fire runs in the report thread and stamps it', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedFinance(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const installed = await createAgentTrigger(prisma, s.agentId, {
    config: { event: FIXED_DIGEST.name, instructions: INSTRUCTIONS }, name: 'Digest',
    targetChannelId: s.channelId, type: 'event',
  }, { authorUserId: s.ownerId })
  assert.ok(installed)
  const target = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: installed.id } })
  assert.ok(target.targetThreadId, 'a fixed event targets its room\'s General')
  // Where it reports, as a move or its own conversation would set it.
  const report = await prisma.thread.create({ data: { channelId: s.channelId } })
  await prisma.agentTrigger.update({ where: { id: installed.id }, data: { reportThreadId: report.id } })

  const fired = await prisma.$transaction((tx) => fireInternalEvent(tx,
    { ...researchRequest(s, { event: FIXED_DIGEST.name }), subject: null }))
  const delivery = fired.kind === 'fired'
    ? fired.deliveries.find((row) => row.triggerId === installed.id) ?? assert.fail('delivered')
    : assert.fail('fired')
  assert.equal(delivery.threadId, report.id)
  const row = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: delivery.deliveryId } })
  assert.equal(row.runThreadId, report.id, 'stamped by the fire that queued it')
  const run = await prisma.run.findFirstOrThrow({ where: { triggerId: installed.id } })
  assert.equal(run.threadId, report.id)
  assert.equal(await prisma.message.count({ where: { threadId: target.targetThreadId!, role: 'system' } }), 0,
    'nothing wakes at the target')
})
