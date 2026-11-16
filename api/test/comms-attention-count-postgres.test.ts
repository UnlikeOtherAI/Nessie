import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  countCommsAccountAttention, countCommsAttentionConversations,
} from '../src/services/comms/account-attention.js'
import { createOverviewFixture, overviewActor, type OverviewFixture } from './comms-overview-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const withFixture = async (run: (fixture: OverviewFixture) => Promise<void>) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  try { await run(fixture) } finally { await fixture.cleanup(); await prisma.$disconnect() }
}

// The Clients button's number (GET /api/comms/conversations/attention-count):
// the accounts' clause, each conversation once.
databaseTest('the Clients section count is each waiting conversation once, under the accounts’ rules', async () => {
  await withFixture(async (f) => {
    const now = new Date()
    const inbound = async (conversationId: string, endpointId: string, extra = {}) => {
      const stream = await f.prisma.commsStream.findFirstOrThrow({
        where: { endpointId, conversations: { some: { conversationId } } }, select: { id: true },
      })
      await f.prisma.commsMessage.create({ data: { conversationId, streamId: stream.id,
        kind: 'inbound', body: 'A new question', occurredAt: now, createdAt: now, ...extra } })
    }
    const actor = overviewActor(f.org.id, f.me.id)
    assert.equal(await countCommsAttentionConversations(f.prisma, actor), 0)
    // One conversation that reached the team on two of its accounts.
    const both = await f.conversation({ endpoints: [f.emailA.id, f.chatA.id], state: 'needs_reply' })
    await inbound(both, f.emailA.id)
    await inbound(both, f.chatA.id)
    await inbound(f.ids.routing, f.chatA.id)
    await inbound(f.ids.resolved, f.emailA.id)
    await inbound(f.ids.mixed, f.emailA.id)
    await inbound(f.ids.hidden, f.emailB.id)
    await inbound(f.ids.mineRecent, f.chatA.id, { repliedAt: now })
    const perAccount = await countCommsAccountAttention(f.prisma, actor)
    assert.equal(perAccount.reduce((total, row) => total + row.count, 0), 3,
      'the accounts count the two-account conversation on each')
    assert.equal(await countCommsAttentionConversations(f.prisma, actor), 2,
      'the section counts it once, and nothing resolved, replied, mixed or another team’s')
    await f.prisma.commsConversationRead.create({ data: { conversationId: both, userId: f.me.id,
      lastReadAt: new Date(now.getTime() + 1) } })
    assert.equal(await countCommsAttentionConversations(f.prisma, actor), 1, 'reading it clears it for the reader')
    assert.equal(await countCommsAttentionConversations(f.prisma, overviewActor(f.org.id, f.mate.id)), 2,
      'and not for a teammate')
    assert.equal(await countCommsAttentionConversations(f.prisma, overviewActor(f.org.id, f.outsider.id)), 0,
      'another team’s member sees none of it')
    await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.teamA.id, userId: f.me.id } } })
    assert.equal(await countCommsAttentionConversations(f.prisma, actor), 0, 'revoked entitlement closes the count')
  })
})
