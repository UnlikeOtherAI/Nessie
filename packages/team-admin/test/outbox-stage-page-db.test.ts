import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { commsConversationWhere } from '../src/comms-conversation-query.js'
import { listOutboxItems, outboxSummary, readOutboxPage } from '../src/outbox/reads.js'
import { outboxItemView } from '../src/outbox/view.js'
import { loadOutboxItem, outboxAgentReadableWhere } from '../src/outbox/rows.js'
import { outboxFixture } from './outbox-fixture.js'

test('stage pages bind scope and filters, handle ties, and redact restricted evidence before limiting', async t => {
  const f = await outboxFixture(t)
  const scope = f.scope()
  await f.prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt: null } })
  for (const start of [0, 20, 40]) {
    await f.prepare(Array.from({ length: 20 }, (_, i) => f.message(`pub-${start + i}@example.test`)))
  }
  assert.equal((await outboxSummary(f.prisma, scope)).lifecycleReady, false)
  const draftQuery = { unsent: 'true' } as const
  const drafts = await readOutboxPage(f.prisma, scope, draftQuery)
  assert.ok(drafts?.nextCursor)
  const moreDrafts = await readOutboxPage(f.prisma, scope, { ...draftQuery, cursor: drafts.nextCursor })
  assert.ok(moreDrafts)
  assert.equal(new Set([...drafts.rows, ...moreDrafts.rows].map(row => row.id)).size, 60)
  assert.equal(await readOutboxPage(f.prisma, scope, { cursor: drafts.nextCursor }), null)
  await f.prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt: new Date() } })
  const now = new Date()
  await f.prisma.outboxItem.updateMany({ where: { teamId: f.team.id }, data: { queueEnteredAt: now } })
  const query = { lifecycle: 'uncontacted' }
  const summary = await outboxSummary(f.prisma, scope)
  assert.equal(summary.lifecycle?.find(stage => stage.key === query.lifecycle)?.count, 60)
  const first = await readOutboxPage(f.prisma, scope, query)
  assert.ok(first?.nextCursor)
  assert.equal(first.rows.length, 50)
  const continuation = { ...query, cursor: first.nextCursor }
  assert.equal(await readOutboxPage(f.prisma, f.scope(f.teammate.id), continuation), null)
  assert.equal(await readOutboxPage(f.prisma, scope, { ...continuation, view: 'to_review' }), null)
  const second = await readOutboxPage(f.prisma, scope, continuation)
  assert.ok(second)
  assert.equal(second.nextCursor, null)
  const ids = [...first.rows, ...second.rows].map(row => row.id)
  assert.equal(new Set(ids).size, 60)
  assert.deepEqual(ids, [...ids].sort().reverse())

  const item = first.rows[0]!
  const viewScope = { names: new Map<string, string>(), sendable: new Set<string>(), answerable: new Set<string>() }
  const permitted = outboxItemView(item, viewScope)
  assert.equal(permitted.lifecycle, 'uncontacted')
  assert.deepEqual('lifecycleStage' in permitted && permitted.lifecycleStage,
    { key: 'uncontacted', label: 'Uncontacted', color: '#88929e', mark: 'uncontacted' })
  const relationshipId = item.salesRelationshipId!
  await f.prisma.salesRelationshipEvidenceEndpoint.create({ data: { relationshipId, endpointId: f.sms.id } })
  const visible = [f.email.id]
  const readable = outboxAgentReadableWhere({ ...scope, agentId: f.agent.id, endpointIds: visible })
  const options = { readable, evidenceEndpointIds: visible }
  const restricted = await loadOutboxItem(f.prisma, scope, item.id, readable, visible)
  assert.equal(restricted.salesRelationship, null)
  const restrictedView = outboxItemView(restricted, viewScope)
  assert.equal('lifecycle' in restrictedView, false)
  assert.equal('lifecycleStage' in restrictedView, false)
  assert.equal((await listOutboxItems(f.prisma, scope, query, options)).rows.length, 59)
  assert.equal((await listOutboxItems(f.prisma, scope, { view: 'to_review' }, options)).rows.length, 60)

  const conversation = await f.prisma.commsConversation.create({ data: { organizationId: scope.organizationId, topic: 'Reply to outreach' } })
  const reply = await f.prisma.commsMessage.create({ data: { conversationId: conversation.id,
    kind: 'inbound', body: 'Thanks', occurredAt: new Date() } })
  await f.prisma.outboxItem.update({ where: { id: item.id }, data: {
    status: 'sent', sendKey: randomUUID(), answeredByMessageId: reply.id,
  } })
  assert.equal((await listOutboxItems(f.prisma, scope, { view: 'sent' }, options)).rows.length, 0)
  assert.equal((await listOutboxItems(f.prisma, scope, draftQuery)).rows.length, 59)
  assert.equal((await listOutboxItems(f.prisma, scope, { view: 'sent', request: item.requestId! }, options)).rows.length, 1)
  await f.prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt: null } })
  assert.equal((await listOutboxItems(f.prisma, scope, { view: 'sent' })).rows.length, 1)
  assert.equal((await loadOutboxItem(f.prisma, scope, item.id)).salesRelationship, null)
})

test('Inbox eligibility uses every stream and evidence endpoint, with an independent admission fence', async t => {
  const f = await outboxFixture(t)
  assert.ok(f.team.salesLifecycleReadyAt, 'new teams use the lifecycle on their first conversation')
  await f.prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt: null } })
  const conversation = await f.prisma.commsConversation.create({ data: {
    organizationId: f.organization.id, topic: 'Conference', awaitingFirstReply: true,
  } })
  const stream = await f.prisma.commsStream.create({ data: { endpointId: f.email.id,
    externalStreamId: randomUUID(), customerAddress: 'reader@example.test' } })
  await f.prisma.commsConversationStream.create({ data: { conversationId: conversation.id, streamId: stream.id } })
  const scope = { organizationId: f.organization.id, teamIds: [f.team.id], actorUserId: f.teammate.id,
    endpoints: [{ id: f.email.id, teamId: f.team.id }] }
  const count = (lifecycle?: string) => f.prisma.commsConversation.count({
    where: commsConversationWhere(scope, { lifecycle }),
  })
  assert.equal(await count(), 0, 'a first send waits under Outbox › Sent before the lifecycle rollout too')
  await f.prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt: new Date() } })
  assert.equal(await count(), 0)
  await f.prisma.commsConversation.update({ where: { id: conversation.id }, data: { awaitingFirstReply: false } })
  await f.prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt: null } })
  assert.equal(await count(), 1)
  assert.equal(await count('uncontacted'), 0, 'stages wait for the rollout')
  await f.prisma.team.update({ where: { id: f.team.id }, data: { salesLifecycleReadyAt: new Date() } })
  assert.equal(await count('uncontacted'), 1)
  await f.prisma.salesRelationshipEvidenceEndpoint.create({ data: {
    relationshipId: stream.salesRelationshipId!, endpointId: f.sms.id,
  } })
  assert.equal(await count(), 1)
  assert.equal(await count('uncontacted'), 0)
  scope.endpoints.push({ id: f.sms.id, teamId: f.team.id })
  assert.equal(await count('uncontacted'), 1)
})

test('summary counts only visible channels and excludes conversations with restricted streams', async t => {
  const f = await outboxFixture(t)
  await f.prisma.commsEndpoint.update({ where: { id: f.email.id }, data: { grantRequired: true } })
  const mixed = await f.prepare([f.message('mixed@example.test')], { title: 'Mixed channels' })
  const publicItem = await f.prepare([f.message('+447700900412', { subject: undefined })],
    { channel: 'sms', requestId: mixed.request.id })
  const privateOnly = await f.prepare([f.message('restricted@example.test')], { title: 'Restricted channel' })
  assert.equal(publicItem.created.length, 1)

  const conversation = async (sources: Array<{ endpointId: string; address: string }>) => {
    const { id } = await f.prisma.commsConversation.create({ data: { organizationId: f.organization.id,
      topic: 'Conference', state: 'needs_reply', awaitingFirstReply: false } })
    for (const { endpointId, address } of sources) {
      const stream = await f.prisma.commsStream.create({ data: {
        endpointId, externalStreamId: randomUUID(), customerAddress: address,
      } })
      await f.prisma.commsConversationStream.create({ data: { conversationId: id, streamId: stream.id } })
    }
  }
  await conversation([{ endpointId: f.sms.id, address: '+447700900421' }])
  await conversation([{ endpointId: f.email.id, address: 'private-inbox@example.test' }])
  await conversation([{ endpointId: f.sms.id, address: '+447700900422' },
    { endpointId: f.email.id, address: 'mixed-inbox@example.test' }])

  const allowed = await outboxSummary(f.prisma, f.scope())
  assert.equal(allowed.counts.to_review, 3)
  assert.deepEqual(new Map(allowed.requests.map(({ id, waiting }) => [id, waiting])),
    new Map([[mixed.request.id, 2], [privateOnly.request.id, 1]]))
  assert.equal(allowed.lifecycle?.find(stage => stage.key === 'uncontacted')?.count, 3)
  assert.deepEqual(allowed.inboxLifecycle, [], 'inbound conversations alone do not open the sales lifecycle')

  const markSent = async (id: string) => f.prisma.outboxItem.update({ where: { id }, data: {
    status: 'sent', sendKey: randomUUID(), sentAt: new Date(),
  } })
  await markSent(privateOnly.created[0]!.id)
  assert.equal((await outboxSummary(f.prisma, f.scope())).inboxLifecycle?.find(stage => stage.key === 'uncontacted')?.count, 3)

  const scope = f.scope(f.teammate.id)
  const restricted = await outboxSummary(f.prisma, scope)
  assert.equal(restricted.counts.to_review, 1)
  assert.deepEqual(restricted.requests.map(({ id, waiting }) => ({ id, waiting })),
    [{ id: mixed.request.id, waiting: 1 }])
  assert.equal(restricted.lifecycle?.find(stage => stage.key === 'uncontacted')?.count, 1)
  assert.deepEqual(restricted.inboxLifecycle, [], 'an unreadable send does not reveal that a lifecycle exists')
  assert.deepEqual((await listOutboxItems(f.prisma, scope, { unsent: 'true' })).rows.map(row => row.id),
    [publicItem.created[0]!.id])
  await markSent(publicItem.created[0]!.id)
  assert.equal((await outboxSummary(f.prisma, scope)).inboxLifecycle?.find(stage => stage.key === 'uncontacted')?.count, 1)

  await f.prisma.commsEndpoint.update({ where: { id: f.sms.id }, data: { grantRequired: true } })
  const empty = await outboxSummary(f.prisma, scope)
  assert.equal(empty.counts.to_review, 0)
  assert.equal(empty.lifecycleReady, true)
  assert.deepEqual(empty.requests, [])
  assert.deepEqual(empty.lifecycle, [])
  assert.deepEqual(empty.inboxLifecycle, [])
})
