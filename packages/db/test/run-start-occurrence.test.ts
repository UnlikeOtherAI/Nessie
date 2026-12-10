import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { assertRunAdmission, recordRunAdmission } from '../src/independent-run-admission.js'
import { captureRunAuthorityOrigin } from '../src/run-authority.js'
import { runHasCurrentStartOccurrence } from '../src/run-start-occurrence.js'
import { seedLiveness } from './run-liveness-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('physical starts require a current occurrence and durable human across the rollout fence', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedLiveness(prisma)
  const { agentId, threadId, organizationId } = seed
  const { channel } = await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const teamId = channel.teamId
  const person = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Sponsor' } })
  t.after(async () => {
    await seed.cleanup()
    await prisma.user.delete({ where: { id: person.id } })
    await prisma.$disconnect()
  })
  const trigger = await prisma.agentTrigger.create({
    data: { agentId, type: 'interval', targetChannelId: channel.id, targetThreadId: threadId },
  })
  const actor = (sponsored: boolean) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: agentId },
    tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID(), purpose: 'scheduler',
      ...(sponsored ? { authorizerOrigin: { organizationId, teamId, userId: person.id } } : {}) },
  })
  const makeRun = async (withDelivery: boolean, sponsored: boolean, createdAt?: Date) => {
    const delivery = withDelivery ? await prisma.agentTriggerDelivery.create({
      data: { triggerId: trigger.id, source: 'scheduler', status: 'delivered' },
    }) : null
    const message = await prisma.message.create({ data: { threadId, role: 'system', content: 'Fixture start' } })
    const run = await prisma.run.create({ data: { agentId, threadId, triggerMessageId: message.id,
      triggerId: delivery?.triggerId ?? null, triggerDeliveryId: delivery?.id ?? null,
      ...(createdAt ? { createdAt } : {}) } })
    const candidate = { runId: run.id, threadId, agentId }
    await captureRunAuthorityOrigin(prisma, run.id, actor(sponsored), candidate)
    return candidate
  }

  const sponsored = await makeRun(true, true)
  await assertRunAdmission(prisma, sponsored)
  assert.equal(await runHasCurrentStartOccurrence(prisma, sponsored.runId), true)

  const serviceOnly = await makeRun(true, false)
  await assertRunAdmission(prisma, serviceOnly)
  assert.equal(await runHasCurrentStartOccurrence(prisma, serviceOnly.runId), false)

  const missing = await makeRun(false, true)
  const originalMode = process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE
  try {
    process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE = 'compare'
    await assertRunAdmission(prisma, missing)
    assert.equal(await runHasCurrentStartOccurrence(prisma, missing.runId), false)
  } finally {
    if (originalMode === undefined) delete process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE
    else process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE = originalMode
  }

  const old = new Date('2000-01-01T00:00:00Z')
  for (const withDelivery of [false, true]) {
    const legacy = await makeRun(withDelivery, true, old)
    await prisma.$transaction(async (tx) => {
      await recordRunAdmission(tx, legacy.runId, false)
      await tx.queueJob.create({ data: { topic: 'run.execute', payload: legacy, enqueuedAt: old } })
    })
    assert.equal(await runHasCurrentStartOccurrence(prisma, legacy.runId), withDelivery)
  }
  await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false, status: 'paused' } })
  assert.equal(await runHasCurrentStartOccurrence(prisma, sponsored.runId), false)
})
