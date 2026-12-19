import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { dispatchAgentTrigger } from '../src/services/trigger-dispatch.js'

/**
 * A fire's first occurrence (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → D1, D2): it runs where the trigger reports, not at its approved target,
 * and its delivery records that thread in the same transaction.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const withReportingTrigger = async (run: (prisma: PrismaClient, seed: {
  triggerId: string; targetThreadId: string; reportThreadId: string }) => Promise<void>) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `trg-report ${randomUUID()}` } })
  try {
    const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
    const channel = await prisma.channel.create({ data: { label: 'c', slug: `c-${randomUUID()}`,
      organizationId: org.id, projectId: project.id, teamId: team.id } })
    const [target, report] = await Promise.all([0, 1].map(() => prisma.thread.create({ data: { channelId: channel.id } })))
    const agent = await prisma.agent.create({ data: { name: 'A', organizationId: org.id, projectId: project.id, teamId: team.id } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'interval',
      config: { interval_minutes: 15 }, nextRunAt: new Date('2999-01-01T00:00:00.000Z'),
      targetChannelId: channel.id, targetThreadId: target!.id, reportThreadId: report!.id } })
    await run(prisma, { triggerId: trigger.id, targetThreadId: target!.id, reportThreadId: report!.id })
  } finally {
    await prisma.$executeRawUnsafe('DELETE FROM queue_jobs WHERE payload->>\'threadId\' IN '
      + '(SELECT t.id::text FROM threads t JOIN channels c ON c.id = t.channel_id WHERE c.organization_id = $1::uuid)', org.id)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
}

for (const fire of [
  { name: 'a manual fire', source: 'manual', dedupeKey: undefined },
  // A routine resumed after its connector was reconnected: its catch-up is a first fire too.
  { name: 'a connector-recovery catch-up', source: 'connector-recovery', dedupeKey: `${randomUUID()}:1` },
] as const) {
  runDatabaseTest(`${fire.name} runs in the report thread and stamps it on its delivery`, async () => {
    await withReportingTrigger(async (prisma, seed) => {
      const dispatched = await dispatchAgentTrigger(prisma, { payload: { recovery: { catchUp: true } },
        source: fire.source, triggerId: seed.triggerId, ...(fire.dedupeKey ? { dedupeKey: fire.dedupeKey } : {}) })
      assert.notEqual(dispatched.kind, 'rejected')
      const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: seed.triggerId },
        include: { run: true } })
      assert.equal(delivery.source, fire.source)
      assert.equal(delivery.runThreadId, seed.reportThreadId)
      assert.equal(delivery.run?.threadId, seed.reportThreadId)
      assert.equal(await prisma.message.count({ where: { threadId: seed.targetThreadId } }), 0,
        'nothing posts at the target')
    })
  })
}
