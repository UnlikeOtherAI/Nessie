import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { listMailboxConversations, listConversationMessages } from '../src/services/agent-mailbox.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('mail folders paginate equal timestamps and derive Inbox summaries only from admitted messages', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mail-folders-${randomUUID()}` } })
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Mail' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail' } })
    const agent = await prisma.agent.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, name: 'Research', role: 'assistant' } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'Mail', slug: `mail-${randomUUID()}` } })
    const mailbox = await prisma.agentMailbox.create({ data: { organizationId: org.id, agentId: agent.id,
      teamId: team.id, channelId: channel.id, address: `${randomUUID()}@example.test` } })
    const sameTime = new Date('2026-10-13T10:00:00.000Z')
    const makeConversation = async (time: Date, subject: string) => {
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      const conversation = await prisma.emailConversation.create({ data: { organizationId: org.id,
        mailboxId: mailbox.id, threadId: thread.id, lastMessageAt: time, subject } })
      await prisma.emailMessage.create({ data: { organizationId: org.id, mailboxId: mailbox.id,
        conversationId: conversation.id, direction: 'inbound', occurredAt: time,
        rfcMessageId: `<${randomUUID()}@example.test>`, fromAddress: 'reader@example.test',
        toAddresses: [mailbox.address], subject, snippet: subject, textBody: subject } })
      return conversation
    }
    const first = await makeConversation(sameTime, 'First clean message')
    const second = await makeConversation(sameTime, 'Second clean message')
    const olderTime = new Date('2026-10-12T10:00:00.000Z')
    const mixed = await makeConversation(olderTime, 'Older clean message')
    const spamTime = new Date('2026-10-14T10:00:00.000Z')
    await prisma.emailConversation.update({ where: { id: mixed.id }, data: {
      lastMessageAt: spamTime, subject: 'SPAM SUBJECT', participants: ['spam@example.test'], messageCount: 3,
    } })
    await prisma.emailMessage.create({ data: { organizationId: org.id, mailboxId: mailbox.id,
      conversationId: mixed.id, direction: 'inbound', occurredAt: spamTime, folder: 'spam',
      rfcMessageId: `<${randomUUID()}@example.test>`, fromAddress: 'spam@example.test',
      subject: 'SPAM SUBJECT', snippet: 'SPAM BODY', textBody: 'SPAM BODY' } })
    await prisma.emailMessage.create({ data: { organizationId: org.id, mailboxId: mailbox.id,
      conversationId: mixed.id, direction: 'inbound', occurredAt: spamTime, deletedAt: spamTime,
      rfcMessageId: `<${randomUUID()}@example.test>`, fromAddress: 'deleted@example.test',
      subject: 'DELETED SUBJECT', snippet: 'DELETED BODY', textBody: 'DELETED BODY' } })
    // Held and unscreened mail never shapes the Inbox either.
    for (const folder of ['quarantine', 'screening']) {
      await prisma.emailMessage.create({ data: { organizationId: org.id, mailboxId: mailbox.id,
        conversationId: mixed.id, direction: 'inbound', occurredAt: spamTime, folder,
        rfcMessageId: `<${randomUUID()}@example.test>`, fromAddress: `${folder}@example.test`,
        subject: `HELD ${folder}`, snippet: 'HELD BODY', textBody: 'HELD BODY', spamReason: 'prompt_injection' } })
    }

    const collected = []
    let cursor: string | undefined
    do {
      const page = await listMailboxConversations(prisma, { mailboxId: mailbox.id, filter: 'inbox', limit: 1, cursor })
      assert.equal(page.pagination.total, 3, 'total counts the whole folder on every page')
      collected.push(...page.items)
      cursor = page.pagination.nextCursor ?? undefined
    } while (cursor)
    assert.deepEqual(collected.map((row) => row.id), [first.id, second.id].sort().reverse().concat(mixed.id))
    assert.equal(collected[2]?.subject, 'Older clean message')
    assert.equal(collected[2]?.lastMessageAt, olderTime.toISOString())
    assert.equal(collected[2]?.messageCount, 1)
    assert.doesNotMatch(JSON.stringify(collected), /SPAM|DELETED|HELD|spam@example|deleted@example|quarantine@|screening@/)

    const spam = await listMailboxConversations(prisma, { mailboxId: mailbox.id, filter: 'spam', limit: 10 })
    assert.equal(spam.items.length, 1)
    assert.equal(spam.items[0]?.subject, 'SPAM SUBJECT')
    assert.equal(spam.items[0]?.messageCount, 1)
    const cleanMessages = await listConversationMessages(prisma, { mailboxId: mailbox.id, conversationId: mixed.id })
    assert.equal(cleanMessages?.length, 1)
    assert.equal(cleanMessages?.[0]?.subject, 'Older clean message')
    const quarantine = await listMailboxConversations(prisma, { mailboxId: mailbox.id, filter: 'quarantine', limit: 10 })
    assert.deepEqual(quarantine.items.map((row) => row.subject), ['HELD quarantine'])
    const held = await listConversationMessages(prisma, { mailboxId: mailbox.id, conversationId: mixed.id,
      filter: 'quarantine' })
    assert.deepEqual(held?.map((row) => [row.folder, row.holdReason]), [['quarantine', 'prompt_injection']])
  } finally {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
})
