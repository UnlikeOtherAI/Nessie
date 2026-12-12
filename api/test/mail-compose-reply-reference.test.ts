import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadReadableCard } from '../src/services/agent-cards.js'
import { appFor, cleanupWaitingCard, seedWaitingCard } from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('authorized compose-card Edit read preserves the frozen original reply reference and private read gate', async t => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma)
  const app = appFor(prisma, seed, [])
  const outsider = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Outsider' } })
  t.after(async () => {
    await app.close()
    await cleanupWaitingCard(prisma, seed)
    await prisma.user.delete({ where: { id: outsider.id } })
    await prisma.$disconnect()
  })
  for (const source of ['mailbox', 'gmail'] as const) {
    const reference = { source, accountId: randomUUID(), inReplyTo: 'original@example.test',
      ...(source === 'gmail' ? { threadId: 'provider-thread' } : { folder: 'Recruiting', inReplyToUid: 9, uidValidity: 7 }) }
    await prisma.agentCard.update({ where: { id: seed.card.id }, data: {
      mailCompose: reference, status: 'resolved', resolvedActionKey: 'edit',
      resolutionValues: { to: 'sender@example.test, decisions@example.test', cc: 'colleague@example.test',
        bcc: '', subject: 'Re: Decisions', body: 'Human edited decision' },
    } })
    const response = await app.inject({ method: 'GET', url: `/api/v1/agents/agent-cards/${seed.card.id}` })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data.mailCompose, reference)
    assert.equal(response.json().data.resolution.values.cc, 'colleague@example.test')
    assert.equal(await loadReadableCard(prisma, { cardId: seed.card.id, organizationId: seed.organization.id,
      teamId: seed.team.id, userId: outsider.id }), null)
  }
})
