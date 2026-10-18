import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { prepareTicketWorkOwner, consumeTicketWorkOwner } from '../../src/control/ticket-work-owner.js'
import { seedTicketWork } from './ticket-work-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('local ticket work retains its actual editor and consumes that source under effect locks', async t => {
  const prisma = new PrismaClient()
  const fixture = await seedTicketWork(prisma)
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  const factory = localFixtureAdmission(prisma)
  let locked = false
  let preparations = 0
  const admission: HumanAuthorityAdmission = { ...factory, prepare: async (...args) => {
    assert.equal(locked, false, 'preparation is outside product locks')
    preparations++
    return factory.prepare(...args)
  } }
  const trigger = { ...await prisma.agentTrigger.findUniqueOrThrow({ where: { id: fixture.triggerId } }),
    organizationId: fixture.organizationId }
  const original = await prepareTicketWorkOwner(prisma, { trigger }, admission)
  assert.equal(original.ownerOrigin?.userId, fixture.editorId)
  assert.equal(original.ownerOrigin?.teamId, fixture.teamId)
  const preparedCount = preparations
  await prisma.$transaction(async tx => {
    locked = true
    try { await consumeTicketWorkOwner(tx, original, fixture.projectId) } finally { locked = false }
  })
  assert.equal(preparations, preparedCount)
  await assert.rejects(prisma.$transaction(async tx => {
    await tx.teamMember.delete({ where: { teamId_userId: { teamId: fixture.teamId, userId: fixture.editorId } } })
    locked = true
    try { await consumeTicketWorkOwner(tx, original, fixture.projectId) } finally { locked = false }
  }), /original authorizer/)
  assert.ok(await prisma.teamMember.findUnique({ where: {
    teamId_userId: { teamId: fixture.teamId, userId: fixture.editorId } } }), 'withdrawal transaction rolled back')
  assert.equal(preparations, preparedCount)
})

runDatabaseTest('local ticket source changes and missing originals cannot acquire a current editor implicitly', async t => {
  const prisma = new PrismaClient()
  const fixture = await seedTicketWork(prisma)
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  const admission = localFixtureAdmission(prisma)
  const trigger = { ...await prisma.agentTrigger.findUniqueOrThrow({ where: { id: fixture.triggerId } }),
    organizationId: fixture.organizationId }
  const original = await prepareTicketWorkOwner(prisma, { trigger }, admission)
  await assert.rejects(prisma.$transaction(async tx => {
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: { config: {
      ...JSON.parse(JSON.stringify(trigger.config)), authorizerOrigin: { ...original.ownerOrigin,
        userId: fixture.outsiderId },
    } } })
    await consumeTicketWorkOwner(tx, original, fixture.projectId)
  }), /original authorizer/)
  await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { config: { authorUserId: fixture.editorId } } })
  const legacy = { ...await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } }),
    organizationId: fixture.organizationId }
  await assert.rejects(prepareTicketWorkOwner(prisma, { trigger: legacy }, admission), /original authorizer/)
})
