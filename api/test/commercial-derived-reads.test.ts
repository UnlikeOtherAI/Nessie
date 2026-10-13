import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadConversationForUser } from '@nessie/team-admin'
import { searchMessages } from '../src/services/message-search.js'
import { seed } from './disclosure-read-fixtures.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('commercial notices do not escape through search or previews; generic funding rows remain readable', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const s = await seed(prisma, suffix)
  await prisma.thread.update({ where: { id: s.threadId }, data: { agentId: s.agentId, startedByUserId: s.insiderId } })
  const canary = `commercialcanary${suffix.replace(/[^a-z]/g, 'q')}`
  const generic = await prisma.message.create({ data: { threadId: s.threadId, agentId: s.agentId,
    role: 'assistant', content: `${canary} generic funding request`, metadata: { billingAttention: true },
    createdAt: new Date(Date.now() - 1000) } })
  const reader = { organizationId: s.organizationId, teamId: s.teamId, userId: s.insiderId }
  assert.equal((await loadConversationForUser(prisma, { ...reader, threadId: s.threadId }))?.lastMessagePreview, generic.content)
  const privateNotice = await prisma.message.create({ data: { threadId: s.threadId, agentId: s.agentId,
    role: 'assistant', content: `${canary} private payment details`, metadata: { commercialNotice: {
      version: 1, key: 'payment_recovery', category: 'storage', stage: 'initial',
      graceEndsAt: '2026-10-14T12:00:00.000Z', resourceId: null, recoveryPath: '/admin/billing',
    } } } })
  for (const role of ['member', 'owner', 'admin']) {
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: s.organizationId, userId: s.insiderId } }, data: { role } })
    const preview = await loadConversationForUser(prisma, { ...reader, threadId: s.threadId })
    assert.equal(preview?.lastMessagePreview, null)
    const results = await searchMessages(prisma, { ...reader, query: canary })
    assert.ok(results.some(row => row.id === generic.id), 'ordinary funding content still participates in search')
    assert.ok(!results.some(row => row.id === privateNotice.id), 'payment details never become an unguarded snippet')
  }
})
