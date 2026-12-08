import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  commsConversationWhere, countOpenCommsConversations,
  type CommsConversationCriteria, type CommsConversationScope,
} from '../src/comms-conversation-query.js'
import { outboxFixture } from './outbox-fixture.js'

/**
 * A first message sent from the Outbox waits under Outbox › Sent. The Inbox
 * query — its list in every view, its counts, the Dashboard and an agent's
 * `clients_list` — leaves the conversation out until the customer writes back,
 * whether or not the team has had its sales-lifecycle rollout. A search and
 * the contact's own conversations still reach it.
 */
test('a first send stays out of the Inbox and its counts until the customer writes back', async t => {
  const f = await outboxFixture(t)
  const { prisma } = f
  const organizationId = f.organization.id
  const scope: CommsConversationScope = { organizationId, actorUserId: f.reviewer.id, teamIds: [f.team.id],
    endpoints: [{ id: f.email.id, teamId: f.team.id }] }
  const sentAt = new Date('2026-12-07T09:00:00Z')
  const contact = await prisma.commsContact.create({ data: { organizationId, teamId: f.team.id } })
  const identity = await prisma.commsContactIdentity.create({ data: { organizationId, teamId: f.team.id,
    contactId: contact.id, provider: 'email', senderKey: 'brewer@example.test',
    firstSeenAt: sentAt, lastSeenAt: sentAt } })
  // What `startCommsMailboxConversation` opens for an Outbox send: held by the
  // sender, waiting on the customer, one outbound message.
  const conversation = await prisma.commsConversation.create({ data: { organizationId,
    topic: 'A guest ale from up the road', state: 'waiting_on_customer', awaitingFirstReply: true,
    assignedUserId: f.reviewer.id, latestMessageAt: sentAt } })
  const stream = await prisma.commsStream.create({ data: { endpointId: f.email.id,
    externalStreamId: `outbound:${randomUUID()}`, customerAddress: 'brewer@example.test', identityId: identity.id,
    conversations: { create: { conversationId: conversation.id } } } })
  const message = (kind: 'inbound' | 'outbound', at: Date, salesInboundKind?: 'customer' | 'system') =>
    prisma.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id, kind, body: kind,
      occurredAt: at, ...(kind === 'outbound' ? { authorUserId: f.reviewer.id, deliveryState: 'sent' as const }
        : { providerMessageId: randomUUID(), salesInboundKind }) } })
  await message('outbound', sentAt)

  const views: CommsConversationCriteria[] = [{}, { state: 'open' }, { view: 'mine', state: 'open' },
    { view: 'assigned' }, { endpointId: f.email.id }, { teamId: f.team.id }, { state: 'waiting_on_customer' }]
  const listed = async (criteria: CommsConversationCriteria) => (await prisma.commsConversation.findMany({
    where: commsConversationWhere(scope, criteria), select: { id: true } })).some(({ id }) => id === conversation.id)
  const nothing = { all: 0, mine: 0, assigned: 0, unassigned: 0 }

  for (const salesLifecycleReadyAt of [null, new Date()]) {
    await prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt } })
    const when = salesLifecycleReadyAt ? 'after the lifecycle rollout' : 'before the lifecycle rollout'
    for (const criteria of views) assert.equal(await listed(criteria), false, `${JSON.stringify(criteria)} ${when}`)
    assert.deepEqual(await countOpenCommsConversations(prisma, scope), nothing, when)
    assert.equal(await listed({ state: 'open', search: 'brewer@' }), true, `a search finds it ${when}`)
    assert.equal(await listed({ contact: contact.id }), true, `the contact's conversations list it ${when}`)
    assert.equal(await listed({ state: 'open', contact: contact.id }), true, when)
    assert.equal(await listed({ view: 'unassigned', search: 'brewer@' }), false, 'a lookup keeps its other filters')
  }

  await message('inbound', new Date('2026-12-07T09:05:00Z'), 'system')
  assert.equal(await listed({}), false, 'an automatic reply is not the customer writing back')

  const repliedAt = new Date('2026-12-08T10:00:00Z')
  await message('inbound', repliedAt, 'customer')
  assert.equal((await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } }))
    .awaitingFirstReply, false, 'the database clears the mark as the reply lands')
  await prisma.commsConversation.update({ where: { id: conversation.id }, data: {
    state: 'needs_reply', oldestNeedsReplyAt: repliedAt, latestMessageAt: repliedAt } })
  for (const criteria of [...views.slice(0, -1), { state: 'open', onlyUnreplied: 'true' } as const]) {
    assert.equal(await listed(criteria), true, `after the reply: ${JSON.stringify(criteria)}`)
  }
  const answered = { all: 1, mine: 1, assigned: 1, unassigned: 0 }
  assert.deepEqual(await countOpenCommsConversations(prisma, scope), answered)

  const answeredAt = new Date('2026-12-08T11:00:00Z')
  await message('outbound', answeredAt)
  await prisma.commsConversation.update({ where: { id: conversation.id }, data: {
    state: 'waiting_on_customer', oldestNeedsReplyAt: null, latestMessageAt: answeredAt } })
  for (const criteria of views) {
    assert.equal(await listed(criteria), true, `after answering: ${JSON.stringify(criteria)}`)
  }
  assert.deepEqual(await countOpenCommsConversations(prisma, scope), answered, 'a later reply of ours keeps it in')
})
