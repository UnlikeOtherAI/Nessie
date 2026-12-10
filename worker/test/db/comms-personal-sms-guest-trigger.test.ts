import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { allocateSmsNumber } from '@nessie/team-admin'
import { withSmsNumber } from '../../../packages/team-admin/test/sms-domain-support.js'
import { claimPersonalSmsInference, personalSmsInferenceKey } from '../../src/control/personal-sms-inference.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('guest SMS claims one delivery and a paused responder cannot claim the next receipt', async () => {
  await withSmsNumber(async f => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'Personal', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    const agent = await f.prisma.agent.create({ data: { name: 'Responder', organizationId: f.organizationId } })
    const grantor = await f.prisma.user.create({ data: { displayName: 'Grantor' } })
    try {
      const delegate = await f.prisma.commsEndpointAgentAccess.create({ data: { endpointId: allocation.endpointId,
        organizationId: f.organizationId, agentId: agent.id, grantedByUserId: grantor.id, mode: 'auto' } })
      const trigger = await f.prisma.agentTrigger.create({ data: { personalSmsAccessId: delegate.id,
        agentId: agent.id, type: 'event' } })
      const input = { receiptId: randomUUID(), organizationId: f.organizationId, numberId: f.number.id,
        actorUserId: grantor.id, allocationId: allocation.id, agentId: agent.id, threadId: randomUUID(),
        triggerId: trigger.id, launchRevision: trigger.launchRevision,
        delegateRevision: delegate.updatedAt.toISOString() }
      const key = await claimPersonalSmsInference(f.prisma, input)
      const delivery = await f.prisma.agentTriggerDelivery.findUniqueOrThrow({
        where: { triggerId_dedupeKey: { triggerId: trigger.id, dedupeKey: key } },
      })
      const op = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, key } })
      assert.equal(delivery.launchRevision, trigger.launchRevision)
      assert.equal(delivery.status, 'delivered')
      assert.equal((op.input as Record<string, unknown>).triggerDeliveryId, delivery.id)
      await f.prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false, status: 'paused' } })
      const next = { ...input, receiptId: randomUUID() }
      await assert.rejects(claimPersonalSmsInference(f.prisma, next), /trigger changed/i)
      assert.equal(await f.prisma.smsOperation.count({ where: { key: personalSmsInferenceKey(next.receiptId) } }), 0)
      assert.equal(await f.prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } }), 1)
    } finally {
      await f.prisma.commsEndpointAgentAccess.deleteMany({ where: { agentId: agent.id } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
      await f.prisma.user.delete({ where: { id: grantor.id } })
    }
  })
})
