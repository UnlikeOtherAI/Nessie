import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import type { ConnectedMailDeps } from '../src/connected-mail.js'
import { claimOutboxItemForSend, claimScheduledOutboxSend, sendOutboxClaim, settleOutboxSend,
  type OutboxSendClaim } from '../src/outbox/deliver.js'
import { scheduleOutboxItem } from '../src/outbox/schedule.js'
import { resolveOutboxFollowupAnchor } from '../src/outbox/followup-transport.js'
import { outboxFixture } from './outbox-fixture.js'

test('Outbox sends the reviewed email on its original stream and fences a scheduled reply', async (t) => {
  const f = await outboxFixture(t)
  const db = f.prisma
  const encryptionSecret = randomUUID()
  const mailbox = await db.mailboxConnection.create({ data: { address: f.email.address, label: 'Sales',
    imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587,
    organizationId: f.organization.id, teamId: f.team.id, status: 'active', username: f.email.address } })
  await db.mailboxConnectionCredential.create({ data: { connectionId: mailbox.id,
    secretCiphertext: sealSecret(encryptionSecret, 'fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } })
  await db.commsEndpoint.update({ where: { id: f.email.id }, data: { mailboxConnectionId: mailbox.id } })
  const wire: Array<Parameters<NonNullable<ConnectedMailDeps['sendMailbox']>>[1]> = []
  const email: ConnectedMailDeps = { encryptionSecret, threadTokenSecret: randomUUID(),
    sendMailbox: async (_, mail) => { wire.push(mail) } }
  const senders = { authorize: async () => true, email, sms: null }
  const send = async (claim: OutboxSendClaim) => {
    const answer = await sendOutboxClaim(db, claim, senders)
    const settled = await settleOutboxSend(db, claim, answer)
    assert.equal(settled.status, 'sent', JSON.stringify(answer))
    return db.commsMessage.findUniqueOrThrow({ where: { clientRequestId: claim.sendKey } })
  }
  const to = 'customer@example.test'
  const message = { body: 'Following up', subject: 'A further detail', cc: 'assistant@example.test' }
  const prepare = async () => (await f.prepare([f.message(to)])).created[0]!.id
  const claim = (id: string) => db.$transaction((tx) => claimOutboxItemForSend(tx, f.scope(), id,
    { expectedRevision: 0, message }))
  const first = await send(await claim(await prepare()))
  const { conversationId, streamId } = first
  assert.ok(streamId)
  const addIneligibleInbound = async () => {
    const base = { conversationId, streamId, kind: 'inbound' as const, occurredAt: new Date() }
    await db.commsMessage.createMany({ data: [
      { ...base, salesInboundKind: 'system', providerMessageId: randomUUID(), body: 'Automatic reply' },
      { ...base, salesInboundKind: 'system', providerMessageId: randomUUID(), body: 'Delivery report' },
      { ...base, salesInboundKind: 'customer', providerMessageId: randomUUID(), rfcMessageId: 'deleted@example.test',
        body: 'Deleted message', providerDeletedAt: new Date() },
    ] })
  }
  const eligibleAnchor = () => resolveOutboxFollowupAnchor(db, { conversationId, streamId, channel: 'email' })
  assert.equal(await resolveOutboxFollowupAnchor(db, { conversationId, streamId, channel: 'web' }), null)
  await addIneligibleInbound()
  assert.equal((await eligibleAnchor())?.id, first.id)
  const prepareReply = async (anchorId: string) => {
    const result = await f.prepare([f.message(to, { inReplyToMessageId: anchorId })])
    assert.deepEqual(result.refused, [])
    return result.created[0]!.id
  }
  const differentRecipient = await f.prepare([f.message('another@example.test', { inReplyToMessageId: first.id })])
  assert.equal(differentRecipient.created.length, 0)
  assert.equal(differentRecipient.refused.length, 1)
  const secondTouch = await prepareReply(first.id)
  assert.ok((await db.outboxItem.findUniqueOrThrow({ where: { id: secondTouch } })).requestId)
  const second = await send(await claim(secondTouch))
  assert.equal(second.streamId, streamId)
  assert.equal(second.replyToMessageId, first.id)
  assert.equal(wire[1]?.inReplyTo, first.rfcMessageId)
  const inbound = await db.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound',
    salesInboundKind: 'customer', providerMessageId: randomUUID(), body: 'Tell me more',
    rfcMessageId: 'reply@example.test', occurredAt: new Date() } })
  await addIneligibleInbound()
  assert.equal((await eligibleAnchor())?.id, inbound.id)
  const third = await send(await claim(await prepareReply(inbound.id)))
  assert.equal(third.replyToMessageId, inbound.id)
  assert.equal(wire[2]?.inReplyTo, inbound.rfcMessageId)
  assert.deepEqual(wire[2]?.cc, [message.cc])
  assert.deepEqual(wire[2]?.to, [to])
  assert.equal(wire[2]?.subject, message.subject)

  const scheduledId = await prepareReply(inbound.id)
  const now = new Date()
  const sendAt = new Date(now.getTime() + 60_000)
  const scheduled = await db.$transaction((tx) => scheduleOutboxItem(tx, f.scope(), scheduledId,
    { actor: f.actor, expectedRevision: 0, message, now, sendAt }, f.capture))
  const delayed = await db.$transaction((tx) => claimScheduledOutboxSend(tx,
    { itemId: scheduledId, now: sendAt, scheduleId: scheduled.scheduleId }))
  assert.ok(delayed)
  await assert.rejects(db.commsMessage.create({ data: { conversationId, streamId, kind: 'outbound',
    clientRequestId: delayed.sendKey, body: 'Old first-message sender', occurredAt: new Date() } }),
  /does not match the reviewed thread/u)
  const newer = await db.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound', body: 'Another question',
    salesInboundKind: 'customer', providerMessageId: randomUUID(), occurredAt: new Date(), rfcMessageId: 'new@example.test' } })
  const refused = await sendOutboxClaim(db, delayed, senders)
  assert.equal(refused.kind, 'refused')
  assert.equal((await settleOutboxSend(db, delayed, refused)).status, 'to_review')
  assert.equal(wire.length, 3)
  assert.equal(await db.commsMessage.count({ where: { clientRequestId: delayed.sendKey } }), 0)

  const racing = await claim(await prepareReply(newer.id))
  let latest = newer
  const duringAdmission = { ...senders, authorize: async () => {
    if (latest.id === newer.id && await db.commsMessage.count({ where: { clientRequestId: racing.sendKey } })) {
      latest = await db.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound',
        salesInboundKind: 'customer', providerMessageId: randomUUID(), body: 'Wait',
        occurredAt: new Date(), rfcMessageId: 'wait@example.test' } })
    }
    return true
  } }
  const raced = await sendOutboxClaim(db, racing, duringAdmission)
  assert.equal((await settleOutboxSend(db, racing, raced)).status, 'to_review')
  assert.notEqual(latest.id, newer.id)
  assert.equal(wire.length, 3)
  const uncertain = await claim(await prepareReply(latest.id))
  let attempts = 0
  const interrupted = { ...senders, email: { ...email, sendMailbox: async () => {
    attempts++
    throw new Error('Connection closed after DATA')
  } } }
  const result = await sendOutboxClaim(db, uncertain, interrupted)
  assert.equal((await settleOutboxSend(db, uncertain, result)).status, 'sent')
  assert.equal((await db.outboxItem.findUniqueOrThrow({ where: { id: uncertain.itemId } })).sendKey, uncertain.sendKey)
  await sendOutboxClaim(db, uncertain, interrupted)
  assert.equal(attempts, 1)
})
