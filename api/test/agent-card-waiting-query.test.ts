import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseTeamId, parseUserId } from '@nessie/schemas'
import { appFor, cleanupWaitingCard, press, seedWaitingCard, type Published } from './agent-card-waiting-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a card forty replies back belongs to its respondents and disappears in both views after a peer answers', async t => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, { otherPerson: true, underReply: true })
  const events: Published[] = []
  const asker = appFor(prisma, seed, events)
  assert.ok(seed.other && seed.root)
  const colleague = appFor(prisma, { ...seed, actorContext: {
    ...seed.actorContext, actor: { ...seed.actorContext.actor, actorId: parseUserId(seed.other.id) },
  } }, events)
  t.after(async () => {
    await Promise.all([asker.close(), colleague.close()])
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  const rootId = seed.root.id
  await prisma.message.createMany({ data: Array.from({ length: 40 }, (_, i) => ({
    role: 'user' as const, userId: seed.user.id, content: String(i), threadId: seed.thread.id, rootMessageId: rootId,
  })) })
  const url = `/api/v1/agents/threads/${seed.thread.id}/waiting-card?channelId=${seed.channel.id}`
  const reply = url + '&rootMessageId=' + rootId
  const lookup = async (app: typeof asker, path: string) => {
    const result = await app.inject({ method: 'GET', url: path })
    assert.equal(result.statusCode, 200, result.body)
    return result.json().data.card
  }
  const reference = { cardId: seed.card.id, messageId: seed.cardMessage.id, rootMessageId: rootId }
  assert.deepEqual(await lookup(asker, url), reference)
  assert.deepEqual(await lookup(asker, reply), reference)
  assert.equal(await lookup(asker, url + '&rootMessageId=' + randomUUID()), null)
  assert.equal(await lookup(colleague, url), null)
  // A thread id retained from the previous channel must never reveal that channel's prompt.
  assert.equal((await asker.inject({ url: url.replace(seed.channel.id, randomUUID()) })).statusCode, 404)

  await prisma.agentCard.update({ where: { id: seed.card.id }, data: { respondentUserIds: [] } })
  assert.deepEqual(await lookup(colleague, reply), reference)
  const answered = await press(colleague, seed, { actionKey: 'send', values: { expenses: ['ink'] } })
  assert.equal(answered.statusCode, 200, answered.body)
  assert.ok(events.some(event => event.event === 'card.updated' && event.data.cardId === seed.card.id))
  assert.equal(await lookup(asker, url), null)
  assert.equal(await lookup(asker, reply), null)
})

databaseTest('disclosure, expiry and the selected team apply before returning a card pointer', async t => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, { otherPerson: true })
  assert.ok(seed.other)
  const app = appFor(prisma, seed, [])
  t.after(async () => {
    await app.close()
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  const url = `/api/v1/agents/threads/${seed.thread.id}/waiting-card?channelId=${seed.channel.id}`
  await prisma.messageBasisScope.create({ data: {
    messageId: seed.card.messageId, organizationId: seed.organization.id, scopeType: 'user', scopeId: seed.other.id,
  } })
  const read = async () => {
    const result = await app.inject({ url })
    assert.equal(result.statusCode, 200, result.body)
    return result.json().data.card
  }
  assert.equal(await read(), null)
  await prisma.messageBasisScope.deleteMany({ where: { messageId: seed.card.messageId } })
  assert.equal((await read()).cardId, seed.card.id)
  await prisma.agentCard.update({ where: { id: seed.card.id }, data: { expiresAt: new Date(0) } })
  assert.equal(await read(), null)

  const otherTeam = appFor(prisma, { ...seed, actorContext: { ...seed.actorContext,
    tenant: { ...seed.actorContext.tenant, teamId: parseTeamId(randomUUID()) },
  } }, [])
  t.after(() => otherTeam.close())
  assert.equal((await otherTeam.inject({ url })).statusCode, 404)
})
