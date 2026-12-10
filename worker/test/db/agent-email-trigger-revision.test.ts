import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { processInboundReceipt } from '../../src/control/agent-email/inbound.js'
import { sweepEmailProcessing } from '../../src/control/agent-email/processing.js'
import { answer, cleanupProcessingSeed, jev, processingDeps, receipt, seedProcessingMailbox }
  from './agent-email-processing-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

for (const renew of [false, true]) {
  runDatabaseTest(`hosted email admission while the standing trigger is ${renew ? 'renewed' : 'unchanged'}`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const seed = await seedProcessingMailbox(prisma)
    try {
      const where = { admittedMailboxId: seed.mailbox.id }
      const standing = await prisma.agentTrigger.findUniqueOrThrow({ where })
      const deps = processingDeps(prisma, seed)
      let decisions = 0
      deps.decisionClient = jev(async () => {
        decisions++
        if (renew) {
          await prisma.agentTrigger.update({ where, data: { enabled: false, status: 'paused' } })
          const current = await prisma.agentTrigger.update({ where, data: { enabled: true, status: 'active' } })
          assert.notEqual(current.launchRevision, standing.launchRevision)
        }
        return answer('act')
      })
      await processInboundReceipt(deps, receipt(seed))
      await sweepEmailProcessing(deps)
      const message = await prisma.emailMessage.findFirstOrThrow({
        where: { mailboxId: seed.mailbox.id }, include: { processing: true },
      })
      assert.equal(decisions, 1)
      assert.equal(message.processing?.admissionState, renew ? 'skipped' : 'admitted')
      const runs = await prisma.run.findMany({ where: { agentId: seed.agent.id }, include: { triggerDelivery: true } })
      assert.equal(runs.length, renew ? 0 : 1)
      assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: standing.id } }), runs.length)
      if (!renew) {
        assert.equal(runs[0]?.triggerId, standing.id)
        assert.equal(runs[0]?.triggerDelivery?.launchRevision, standing.launchRevision)
      }
    } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
  })
}
