import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer } from '@nessie/runtime'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { loadConversation } from '../../src/run/execute/prompt.js'
import { resolveConversationRootMessageId } from '../../src/run/execute/reply-placement.js'
import { runDatabaseTest } from './support.js'

/**
 * The run a typed reply resumes must read that reply
 * (docs/standards/agent-cards.md → "A typed reply answers a waiting card").
 *
 * The continuation replays the parked run's trigger, so a card posted inside
 * a reply thread resumes a run whose window is that thread — while the person
 * answered in the main chat, where they were typing. The window holds the
 * main-chat message that answered one of its cards, and the card's note says
 * how it was answered, so a closed secret card never reads as a secret given.
 */

const CHOICE = {
  schemaVersion: 1,
  title: 'Business expenses',
  blocks: [{
    type: 'choice', key: 'expenses', label: 'Which are business expenses?', mode: 'multiple',
    options: [{ value: 'drill', label: 'Makita drill' }, { value: 'ink', label: 'Printer ink' }],
  }],
  actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
}

const SECRET = {
  schemaVersion: 1,
  title: 'Xero client secret',
  blocks: [{
    type: 'secret', key: 'client_secret', label: 'Client secret',
    destination: { kind: 'vault_secret', name: 'XERO_CLIENT_SECRET', scopeType: 'personal' },
  }],
  actions: [{ key: 'save', label: 'Save', style: 'primary', submits: true }],
}

runDatabaseTest('a continuation reads the chat message that answered its card, in the main chat or under a reply', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `chat-answer-${suffix}` } })
  const person = await prisma.user.create({ data: { displayName: 'Asker', email: `chat-answer-${suffix}@test.local` } })
  try {
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: person.id } })
    const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
    const dm = await prisma.channel.create({ data: {
      label: `dm-${suffix}`, members: { create: { userId: person.id } }, organizationId: organization.id,
      projectId: project.id, teamId: team.id, type: 'dm', visibility: 'private',
    } })
    const agent = await prisma.agent.create({ data: {
      name: `clerk-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
    } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: dm.id } })
    const thread = await prisma.thread.create({ data: { channelId: dm.id, title: 'Receipts' } })
    const at = (second: number) => new Date(Date.UTC(2026, 9, 5, 9, 0, second))
    const say = (content: string, second: number, rootMessageId?: string) => prisma.message.create({ data: {
      content, createdAt: at(second), role: 'user', threadId: thread.id, userId: person.id,
      ...(rootMessageId ? { rootMessageId } : {}),
    } })
    const post = (content: string, second: number, rootMessageId?: string) => prisma.message.create({ data: {
      agentId: agent.id, content, createdAt: at(second), role: 'assistant', threadId: thread.id,
      ...(rootMessageId ? { rootMessageId } : {}),
    } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'completed' } })
    const answeredInChat = (messageId: string, responseMessageId: string, spec: object, status: 'resolved' | 'cancelled') =>
      prisma.agentCard.create({ data: {
        agentId: agent.id, channelId: dm.id, messageId, organizationId: organization.id,
        resolvedAt: at(59), resolvedByUserId: person.id, respondentUserIds: [person.id], responseMessageId,
        runId: run.id, spec: spec as never, status, threadId: thread.id,
      } })

    // Under a reply: the person wrote inside a thread, the agent asked there,
    // and the person answered in the main chat.
    const root = await say('Here are last month’s receipts.', 1)
    const trigger = await say('Sort these into business and personal.', 2, root.id)
    const card = await post('Business expenses', 3, root.id)
    const elsewhere = await say('Unrelated: is the office open tomorrow?', 4)
    const answer = await say('jen ta tiskárna, B', 5)
    await answeredInChat(card.id, answer.id, CHOICE, 'resolved')

    const viewer = await resolveDisclosureViewer(prisma, organization.id, person.id, { teamId: team.id })
    const window = async (rootMessageId: string | undefined) => loadConversation(prisma, {
      consumedSources: createConsumedSourceSink(),
      organizationId: organization.id,
      ...(rootMessageId ? { rootMessageId } : {}),
      threadId: thread.id,
      viewer,
    })
    const threadWindow = await window(resolveConversationRootMessageId({ rootMessageId: trigger.rootMessageId }))
    const contents = threadWindow.map((turn) => turn.content)
    assert.deepEqual(contents, [root.content, trigger.content, card.content, answer.content],
      'the reply thread, and the main-chat message that answered its card — nothing else from the main chat')
    assert.ok(!contents.includes(elsewhere.content))
    const cardTurn = threadWindow.find((turn) => turn.content === card.content)
    assert.match(cardTurn?.cardNote ?? '', /answered in chat by Asker .*their message after this card is the answer/)

    // In the main chat: a card that asked for a secret, closed by the person's
    // words. Its run reads the whole conversation, the reply included.
    const secretCard = await post('Xero client secret', 6)
    const instead = await say('I will type it into Xero myself', 7)
    await answeredInChat(secretCard.id, instead.id, SECRET, 'cancelled')
    const mainWindow = await window(undefined)
    assert.ok(mainWindow.some((turn) => turn.content === instead.content))
    const secretTurn = mainWindow.find((turn) => turn.content === secretCard.content)
    assert.match(secretTurn?.cardNote ?? '', /closed unanswered: Asker replied in chat/)
    assert.match(secretTurn?.cardNote ?? '', /no secret was provided/)
    assert.doesNotMatch(secretTurn?.cardNote ?? '', /: provided/)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: person.id } })
    await prisma.$disconnect()
  }
})
