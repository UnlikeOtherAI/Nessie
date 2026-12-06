import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { drainPendingThreadMessages } from '@nessie/db'
import { TicketWorkKickoffMetadataSchema } from '@nessie/schemas'

import { bridgeReport, enableTicketQuestionWakeGrant } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { runDatabaseTest } from './support.js'
import { drainSessionJobs, finishRuns, reportFrom, withMachinesWorld, workingTicket } from './ticket-work-machines-fixture.js'

for (const scenario of ['cleared', 'replaced', 'outstanding'] as const) {
  runDatabaseTest(`draining a pending ticket question after it is ${scenario}`, async () => {
    await withMachinesWorld(['Minis'], async (world, prisma) => {
      const { threadId, workId, sessionId, machine, ownerKey } = await workingTicket(prisma, world)
      await enableTicketQuestionWakeGrant(prisma, machine)
      const scope = { threadId, agentId: world.agentId }
      const report = (ticketQuestionId?: string) => reportFrom(prisma, machine, bridgeReport([
        { ownerKey, sessionId, status: 'working', turn: 3, ...(ticketQuestionId ? { ticketQuestionId } : {}) },
      ]))
      const wakeCount = async () =>
        (await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: workId } })).wakeCount
      const delivery = (id: string) => prisma.agentTriggerDelivery.findFirstOrThrow({
        where: { triggerId: world.triggerId, dedupeKey: `session:${sessionId}:3:${id}` },
      })
      const channelRows = (id: string) => prisma.message.count({ where: { threadId, metadata: {
        path: ['ticketWorkEvent', 'session', 'questionId'], equals: id,
      } } })
      const seen = new Set<string>()
      const first = `req-${randomUUID()}`
      const latest = scenario === 'replaced' ? `req-${randomUUID()}` : first
      await prisma.run.create({ data: { ...scope, status: 'running' } })
      const before = await wakeCount()
      const runsBefore = await prisma.run.count({ where: scope })
      await report(first)
      await drainSessionJobs(prisma, workId, seen)
      const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: scope })
      assert.equal(pending.triggerDeliveryId, (await delivery(first)).id)
      assert.equal(await channelRows(first), 1)
      if (scenario === 'cleared') await report()
      if (scenario === 'replaced') {
        await report(latest)
        await drainSessionJobs(prisma, workId, seen)
      }
      const kickoff = () => prisma.message.findUniqueOrThrow({ where: { id: pending.messageId } })
      const questionIds = async () => {
        const metadata = (await kickoff()).metadata as { ticketWorkKickoff: unknown }
        return TicketWorkKickoffMetadataSchema.parse(metadata.ticketWorkKickoff).events.map(event =>
          event.session?.questionId)
      }
      assert.deepEqual(await questionIds(), scenario === 'replaced' ? [first, latest] : [first])
      assert.equal(await wakeCount(), before + 1)
      await finishRuns(prisma, threadId)
      const successor = await drainPendingThreadMessages(prisma, scope)
      if (scenario === 'cleared') {
        assert.equal(successor, null)
        assert.equal(await prisma.message.count({ where: { id: pending.messageId } }), 0)
      } else {
        assert.ok(successor)
        const run = await prisma.run.findUniqueOrThrow({ where: { id: successor } })
        const retained = await delivery(latest)
        assert.equal(retained.status, 'delivered')
        assert.equal(run.triggerDeliveryId, retained.id)
        assert.equal(run.triggerMessageId, pending.messageId)
        assert.deepEqual(await questionIds(), [latest])
        // Both questions on the same turn render identical text. Only one copy should survive.
        assert.equal((await kickoff()).content.split('has a provider question in turn 3').length - 1, 1)
        assert.equal(await channelRows(latest), 1)
        await finishRuns(prisma, threadId)
      }
      // Replay intake jobs and drain again with the slot free.
      await drainSessionJobs(prisma, workId, new Set())
      assert.equal(await drainPendingThreadMessages(prisma, scope), null)
      assert.equal(await prisma.runThreadPendingMessage.count({ where: scope }), 0)
      assert.equal(await prisma.run.count({ where: scope }), runsBefore + (successor ? 1 : 0))
      assert.equal(await wakeCount(), before + (successor ? 1 : 0))
      if (scenario !== 'outstanding') {
        const stale = await delivery(first)
        assert.deepEqual([stale.status, stale.errorMessage], ['skipped', 'no_longer_applies'])
        assert.equal(await channelRows(first), 0)
      }
    })
  })
}
