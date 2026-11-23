import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { processInboundReceipt } from '../../src/control/agent-email/inbound.js'
import { sweepEmailProcessing } from '../../src/control/agent-email/processing.js'
import { cleanupProcessingSeed, processingDeps, receipt, seedProcessingMailbox } from './agent-email-processing-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('bound mailbox without a usable original proof preserves indexing and its retry budget', async () => {
  const prisma = new PrismaClient()
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    let embeds = 0, decisions = 0
    deps.modelClient.embedMany = async () => { embeds++; throw new Error('No provider spend without proof') }
    deps.decisionClient = { evaluate: async () => { decisions++; throw new Error('No admission without proof') } }
    await processInboundReceipt(deps, receipt(seed))
    const message = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    const externalOrgId = `uoa-${randomUUID()}`, externalTeamId = `uoa-${randomUUID()}`
    await prisma.$transaction(async tx => {
      await tx.organizationMember.deleteMany({ where: { organizationId: seed.org.id } })
      await tx.teamMember.deleteMany({ where: { teamId: seed.team.id } })
      await tx.user.update({ where: { id: seed.user.id }, data: {
        email: null, displayName: null, uoaSub: `uoa-${randomUUID()}` } })
      await tx.organization.update({ where: { id: seed.org.id }, data: { name: null, externalOrgId } })
      await tx.team.update({ where: { id: seed.team.id }, data: { name: null, externalOrgId, externalTeamId } })
      await tx.agentMailbox.update({ where: { id: seed.mailbox.id }, data: { inferenceOrigin: {
        userId: seed.user.id, consentId: randomUUID(), uoaIdentity: { subject: 'original-subject',
          organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 1,
          assuranceCredentialId: randomUUID() },
      } } })
    })
    await sweepEmailProcessing(deps, 1)
    const state = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: message.id } })
    assert.equal(state.screenState, 'pending', 'nothing is screened without the authorizer’s proof')
    assert.equal(state.screenAttempts, 0)
    assert.equal(state.indexState, 'pending')
    assert.equal(state.indexAttempts, 0)
    assert.equal(state.indexCursor, 0)
    assert.equal(state.lastError, 'uoa_authority_unavailable')
    assert.equal(state.leaseToken, null)
    assert.ok(state.nextAttemptAt.getTime() > Date.now())
    assert.equal(embeds, 0); assert.equal(decisions, 0)
    assert.equal(await prisma.run.count({ where: { agentId: seed.agent.id } }), 0)
    assert.equal((await prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).textBody,
      message.textBody)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})
