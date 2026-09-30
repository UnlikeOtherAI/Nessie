import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createMaintenanceFixture, preparePrivateMaintenanceHome } from './helpers/maintenance-fixture.js'

const old = () => new Date(Date.now() - 180_000)

test('stale replies settle only exact original claims using metadata and never resend private messages', async (t) => {
  const f = await createMaintenanceFixture()
  try {
    const home = await preparePrivateMaintenanceHome(f, 0)
    const connections = await f.scoped(0, async () => {
      const rows = []
      for (const label of ['Own mail', 'Other own mail']) rows.push(await f.db.mailboxConnection.create({ data: {
        organizationId: f.org.id, ownerUserId: f.humans[0]!.id, label, address: `${randomUUID()}@fixture.invalid`,
        imapHost: 'fixture.invalid', imapPort: 993, smtpHost: 'fixture.invalid', smtpPort: 587, username: 'Own fixture',
      } }))
      return rows
    })
    const seed = async (kind: 'sent' | 'failed' | 'mismatch' | 'meta_pending' | 'meta_dispatching') =>
      f.scoped(0, async () => {
        const requestId = randomUUID(), otherClaim = randomUUID()
        const thread = await f.db.thread.create({ data: { channelId: home.channel.id, agentId: home.agent.id } })
        const conversation = await f.db.commsConversation.create({ data: { organizationId: f.org.id,
          agentThreadId: thread.id, topic: 'Private customer conversation', state: 'needs_reply' } })
        const meta = kind.startsWith('meta_')
          ? await f.db.commsMetaPageConnection.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
            pageId: randomUUID(), pageName: 'Own fixture page', grantedScopes: [], pageTasks: [],
            connectedByUserId: f.humans[0]!.id } }) : null
        const mailbox = meta ? null : await f.db.mailboxConnection.create({ data: {
          organizationId: f.org.id, ownerUserId: f.humans[0]!.id, label: 'Own recovery source',
          address: `${randomUUID()}@fixture.invalid`, imapHost: 'fixture.invalid', imapPort: 993,
          smtpHost: 'fixture.invalid', smtpPort: 587, username: 'Own fixture',
        } })
        const endpoint = await f.db.commsEndpoint.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
          provider: meta ? 'facebook' : 'email', externalAccountId: randomUUID(), label: 'Own inbox',
          address: `${randomUUID()}@fixture.invalid`, mailboxConnectionId: mailbox?.id,
          metaPageConnectionId: meta?.id, status: 'active' } })
        const stream = await f.db.commsStream.create({ data: { endpointId: endpoint.id, externalStreamId: randomUUID(),
          customerAddress: 'private-customer@fixture.invalid', sendClaimId: requestId, sendClaimedAt: old(),
          sendClaimFenceRevision: conversation.sendFenceRevision } })
        await f.db.commsConversationStream.create({ data: { conversationId: conversation.id, streamId: stream.id } })
        const inbound = await f.db.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
          kind: 'inbound', body: 'PRIVATE CUSTOMER REQUEST', occurredAt: old(), replyClaimId: requestId } })
        const other = await f.db.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
          kind: 'inbound', body: 'OTHER PRIVATE CUSTOMER REQUEST', occurredAt: old(), replyClaimId: otherClaim } })
        const action = ['sent', 'mismatch'].includes(kind) ? await f.db.mailboxSendAction.create({ data: {
          id: randomUUID(), organizationId: f.org.id, ownerUserId: f.humans[0]!.id,
          connectionId: kind === 'sent' ? mailbox!.id : connections[1]!.id,
          clientRequestId: kind === 'sent' ? requestId : randomUUID(), contentFingerprint: 'a'.repeat(64),
          messageId: `<${randomUUID()}@fixture.invalid>`, state: 'sent', sentAt: old(),
        } }) : null
        const outbound = await f.db.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
          kind: 'outbound', body: 'PRIVATE OUTGOING CONTENT', occurredAt: old(), createdAt: old(),
          clientRequestId: requestId, deliveryState: kind === 'meta_dispatching' ? 'dispatching' : 'pending',
          dispatchedAt: kind === 'meta_dispatching' ? old() : null, sendActionId: action?.id,
          attachmentSummary: [{ private: 'PRIVATE ATTACHMENT' }] } })
        return { conversation, stream, inbound, other, outbound, action }
      })
    await t.test('actual sent action updates its own exact claim and preserves another claimed inbound message', async () => {
      const rows = await seed('sent'), c = await f.claim('stale_comms_reply', rows.outbound.id)
      await assert.rejects(f.broker.reduceCommsReplyExpiry(await c.cap(), {
        ...c.proof, clientRequestId: randomUUID(),
      }))
      assert.deepEqual(await f.broker.reduceCommsReplyExpiry(await c.cap(), { ...c.proof }), { changed: true })
      await f.scoped(0, async () => {
        const outbound = await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.outbound.id } })
        assert.equal(outbound.deliveryState, 'sent')
        assert.equal(outbound.sendActionId, rows.action!.id)
        assert.equal(outbound.rfcMessageId, rows.action!.messageId)
        assert.equal(outbound.body, rows.outbound.body)
        assert.deepEqual(outbound.attachmentSummary, rows.outbound.attachmentSummary)
        const inbound = await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.inbound.id } })
        assert.ok(inbound.repliedAt)
        assert.equal(inbound.replyClaimId, null)
        assert.deepEqual(await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.other.id } }), rows.other)
        assert.equal((await f.db.commsStream.findUniqueOrThrow({ where: { id: rows.stream.id } })).sendClaimId, null)
        const conversation = await f.db.commsConversation.findUniqueOrThrow({ where: { id: rows.conversation.id } })
        assert.equal(conversation.revision, rows.conversation.revision + 1)
        assert.equal(conversation.state, 'needs_reply')
      })
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.commsMessage.findUnique({ where: { id: rows.outbound.id } }), null)
      })
      await assert.rejects(f.broker.reduceCommsReplyExpiry(await c.cap(), { ...c.proof }))
    })
    await t.test('an absent action fails without marking any private inbound message replied', async () => {
      const rows = await seed('failed'), c = await f.claim('stale_comms_reply', rows.outbound.id)
      assert.deepEqual(await f.broker.reduceCommsReplyExpiry(await c.cap(), { ...c.proof }), { changed: true })
      await f.scoped(0, async () => {
        assert.equal((await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.outbound.id } })).deliveryState, 'failed')
        const inbound = await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.inbound.id } })
        assert.equal(inbound.repliedAt, null)
        assert.equal(inbound.replyClaimId, null)
        assert.equal((await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.other.id } })).replyClaimId,
          rows.other.replyClaimId)
      })
    })
    await t.test('an unrelated send action cannot become an active reply source at all', async () => {
      await assert.rejects(seed('mismatch'))
    })
    await t.test('a newer explicit resolution keeps its private outcome and cannot be overwritten by a stale send fence',
      async () => {
      const rows = await seed('sent')
      const resolved = await f.scoped(0, () => f.db.commsConversation.update({ where: { id: rows.conversation.id },
        data: { state: 'resolved', resolutionOutcome: 'PRIVATE CUSTOMER RESOLUTION',
          sendFenceRevision: { increment: 1 } } }))
      const c = await f.claim('stale_comms_reply', rows.outbound.id)
      assert.deepEqual(await f.broker.reduceCommsReplyExpiry(await c.cap(), { ...c.proof }), { changed: true })
      const current = await f.scoped(0, () => f.db.commsConversation.findUniqueOrThrow({ where: {
        id: rows.conversation.id,
      } }))
      assert.equal(current.state, 'resolved')
      assert.equal(current.resolutionOutcome, resolved.resolutionOutcome)
      assert.equal(current.sendFenceRevision, resolved.sendFenceRevision)
    })
    await t.test('Meta pending replies fail while dispatched replies remain unknown with their original claims', async () => {
      for (const kind of ['meta_pending', 'meta_dispatching'] as const) {
        const rows = await seed(kind), c = await f.claim('stale_comms_reply', rows.outbound.id)
        assert.deepEqual(await f.broker.reduceCommsReplyExpiry(await c.cap(), { ...c.proof }), { changed: true })
        await f.scoped(0, async () => {
          const outbound = await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.outbound.id } })
          assert.equal(outbound.deliveryState, kind === 'meta_pending' ? 'failed' : 'delivery_unknown')
          assert.equal(outbound.body, rows.outbound.body)
          const inbound = await f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.inbound.id } })
          assert.equal(inbound.repliedAt, null)
          assert.equal(inbound.replyClaimId, kind === 'meta_pending' ? null : rows.inbound.replyClaimId)
        })
      }
    })
    await t.test('a receipt cannot demote an already sent reply after the original target changes', async () => {
      const rows = await seed('meta_pending'), c = await f.claim('stale_comms_reply', rows.outbound.id)
      await f.scoped(0, () => f.db.commsMessage.update({ where: { id: rows.outbound.id }, data: { deliveryState: 'sent' } }))
      await assert.rejects(f.broker.reduceCommsReplyExpiry(await c.cap(), { ...c.proof }))
      assert.equal((await f.scoped(0, () => f.db.commsMessage.findUniqueOrThrow({ where: { id: rows.outbound.id } })))
        .deliveryState, 'sent')
    })
    for (const sql of ['SELECT body FROM comms_messages', 'SELECT attachment_summary FROM comms_messages',
      'SELECT resolution_outcome FROM comms_conversations',
      'SELECT secret_ciphertext FROM mailbox_connection_credentials']) await assert.rejects(f.native.query(sql), {
      code: '42501',
    })
  } finally { await f.close() }
})
