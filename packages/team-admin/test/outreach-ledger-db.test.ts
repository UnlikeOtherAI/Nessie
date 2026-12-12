import assert from 'node:assert/strict'
import test from 'node:test'

import { admitOutreachBatch, resumeOutreachBatch } from '../src/outreach/admission.js'
import { cancelOutreachBatch } from '../src/outreach/batch.js'
import {
  claimOutreachRecipients,
  outreachSecondLook,
  settleStaleOutreachClaims,
  stampOutreachSendKey,
} from '../src/outreach/claims.js'
import { prepareOutreachRenderings } from '../src/outreach/render.js'
import {
  finishOutreachBatchIfSettled,
  outreachSettlementFor,
  pauseOutreachBatch,
  reviveOutreachBatch,
  settleOutreachRecipient,
} from '../src/outreach/settle.js'
import { addNewsletterSuppression } from '../src/newsletter-suppression.js'
import { outreachFixture } from './outreach-fixture.js'

type Fixture = Awaited<ReturnType<typeof outreachFixture>>

const sendingBatch = async (f: Fixture, addresses: string[], endpointId = f.sms.id) => {
  const ready = await f.readyBatch({ audience: { kind: 'addresses', items: addresses.map((to, index) =>
    ({ name: `Person ${index}`, to })) }, endpointId, ...(endpointId === f.email.id ? { subject: 'Closed' } : {}) })
  await prepareOutreachRenderings(f.prisma, f.scope, ready.id, {})
  const batch = await admitOutreachBatch(f.prisma, f.scope, { actorContext: f.actorContext, batchId: ready.id },
    new Date(), { capture: f.capture })
  return { batch, epochId: batch.currentAuthorityId! }
}

const counts = (f: Fixture, id: string) => f.prisma.outreachBatch.findUniqueOrThrow({ where: { id }, select: {
  failedCount: true, sentCount: true, skippedCount: true, status: true, unknownCount: true } })

test('two claims never hold the same row, and only the current epoch claims at all', async (t) => {
  const f = await outreachFixture(t)
  const { batch, epochId } = await sendingBatch(f, ['+420601100001', '+420601100002', '+420601100003'])
  const [first, second] = await Promise.all([
    claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 2 }),
    claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 2 }),
  ])
  const ids = [...first!, ...second!].map((claim) => claim.id)
  assert.equal(ids.length, 3)
  assert.equal(new Set(ids).size, 3)
  const stale = await claimOutreachRecipients(f.prisma, { authorityEpochId: '00000000-0000-4000-8000-000000000000',
    batchId: batch.id, limit: 5 })
  assert.equal(stale.length, 0)
})

test('the settle table: sent, unknown never again, refused, STOP, and a sender that cannot go on', () => {
  assert.deepEqual(outreachSettlementFor({ conversationId: 'c', kind: 'sent', messageId: 'm' }), { to: 'sent' })
  assert.deepEqual(outreachSettlementFor({ code: 'DELIVERY_UNKNOWN', kind: 'refused' }),
    { failure: 'DELIVERY_UNKNOWN', to: 'unknown' })
  assert.deepEqual(outreachSettlementFor({ code: 'PROVIDER_REJECTED', deliveryErrorCode: 'TWILIO_21610',
    kind: 'refused' }), { reason: 'opted_out', to: 'skipped' })
  assert.deepEqual(outreachSettlementFor({ code: 'PROVIDER_REJECTED', deliveryErrorCode: 'TWILIO_21211',
    kind: 'refused' }), { failure: 'TWILIO_21211', to: 'failed' })
  assert.deepEqual(outreachSettlementFor({ code: 'BILLING_SMS_INSUFFICIENT_CREDITS', kind: 'refused' }),
    { pause: { reason: 'credits', retryMs: null }, to: 'pending' })
  assert.deepEqual(outreachSettlementFor({ code: 'PREPAID_AUTHORIZATION_REQUIRED', kind: 'refused' }),
    { pause: { reason: 'senderUnavailable', retryMs: 600_000 }, to: 'pending' })
  assert.deepEqual(outreachSettlementFor({ code: 'ADDRESS_INVALID', kind: 'refused' }),
    { reason: 'no_address', to: 'skipped' })
  assert.equal(outreachSettlementFor({ code: 'SOMETHING_NEW', kind: 'refused' }).to, 'unknown',
    'an answer the table does not know may have left, and is never sent again')
})

test('settling names the claim, moves the counts once and finishes the batch', async (t) => {
  const f = await outreachFixture(t)
  const { batch, epochId } = await sendingBatch(f, ['+420601200001', '+420601200002', '+420601200003',
    '+420601200004'])
  const claims = await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 10 })
  for (const claim of claims) assert.ok(await stampOutreachSendKey(f.prisma, claim, epochId))
  const [sent, unknown, failed, released] = claims
  assert.ok(await settleOutreachRecipient(f.prisma, sent!, { to: 'sent' }, { conversationId: null, messageId: null }))
  assert.equal(await settleOutreachRecipient(f.prisma, sent!, { to: 'sent' }), false, 'a claim settles once')
  assert.ok(await settleOutreachRecipient(f.prisma, unknown!, { failure: 'DELIVERY_UNKNOWN', to: 'unknown' }))
  assert.ok(await settleOutreachRecipient(f.prisma, failed!, { failure: 'TWILIO_21211', to: 'failed' }))
  assert.ok(await settleOutreachRecipient(f.prisma, released!, { pause: null, to: 'pending' }))
  const row = await f.prisma.outreachRecipient.findUniqueOrThrow({ where: { id: released!.id } })
  assert.deepEqual([row.state, row.sendKey, row.claimedAt], ['pending', null, null])
  assert.equal(await finishOutreachBatchIfSettled(f.prisma, batch.id), null, 'one is still waiting')
  const again = await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 10 })
  assert.equal(again.length, 1)
  assert.ok(await settleOutreachRecipient(f.prisma, again[0]!, { reason: 'opted_out', to: 'skipped' }))
  assert.equal(await finishOutreachBatchIfSettled(f.prisma, batch.id), 'sent')
  assert.deepEqual(await counts(f, batch.id),
    { failedCount: 1, sentCount: 1, skippedCount: 1, status: 'sent', unknownCount: 1 })
})

test('past the horizon, a key with a message under it is unknown; one without goes back', async (t) => {
  const f = await outreachFixture(t)
  const { batch, epochId } = await sendingBatch(f, ['+420601300001', '+420601300002'])
  const claims = await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 10 })
  const keys = await Promise.all(claims.map((claim) => stampOutreachSendKey(f.prisma, claim, epochId)))
  const conversation = await f.prisma.commsConversation.create({ data: { organizationId: f.organization.id,
    topic: claims[0]!.address } })
  const message = await f.prisma.commsMessage.create({ data: { body: 'Hi', clientRequestId: keys[0]!,
    conversationId: conversation.id, kind: 'outbound', occurredAt: new Date() } })
  assert.deepEqual(await settleStaleOutreachClaims(f.prisma, batch.id), { released: 0, unknown: 0 },
    'inside the horizon nothing is touched')
  await f.prisma.$executeRaw`UPDATE outreach_recipients SET claimed_at = claimed_at - interval '5 minutes'
    WHERE batch_id = ${batch.id}::uuid`
  assert.deepEqual(await settleStaleOutreachClaims(f.prisma, batch.id), { released: 1, unknown: 1 })
  const lost = await f.prisma.outreachRecipient.findUniqueOrThrow({ where: { id: claims[0]!.id } })
  assert.deepEqual([lost.state, lost.messageId], ['unknown', message.id])
  assert.equal((await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: message.id } })).outreachRecipientId,
    lost.id)
  const back = await f.prisma.outreachRecipient.findUniqueOrThrow({ where: { id: claims[1]!.id } })
  assert.deepEqual([back.state, back.sendKey], ['pending', null])
  assert.equal(await stampOutreachSendKey(f.prisma, claims[1]!, epochId), null, 'the old claim writes nothing')
  const reclaimed = await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 10 })
  assert.deepEqual(reclaimed.map((claim) => claim.id), [claims[1]!.id], 'the unknown one is never claimed again')
})

test('cancel stops claims at once and ends the batch when the row in flight settles', async (t) => {
  const f = await outreachFixture(t)
  const { batch, epochId } = await sendingBatch(f, ['+420601400001', '+420601400002', '+420601400003'])
  const [inFlight] = await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 1 })
  await stampOutreachSendKey(f.prisma, inFlight!, epochId)
  const cancelling = await cancelOutreachBatch(f.prisma, f.scope, batch.id)
  assert.equal(cancelling.status, 'sending')
  assert.ok(cancelling.cancelRequestedAt)
  assert.equal((await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id,
    limit: 5 })).length, 0)
  assert.ok(await settleOutreachRecipient(f.prisma, inFlight!, { to: 'sent' }))
  assert.equal(await finishOutreachBatchIfSettled(f.prisma, batch.id), 'cancelled')
  assert.deepEqual(await counts(f, batch.id),
    { failedCount: 0, sentCount: 1, skippedCount: 2, status: 'cancelled', unknownCount: 0 })
  await assert.rejects(cancelOutreachBatch(f.prisma, f.scope, batch.id), { code: 'OUTREACH_NOT_CANCELLABLE' })
})

test('a sender that cannot go on pauses; the worker revives its own waits, a person resumes the rest',
  async (t) => {
    const f = await outreachFixture(t)
    const { batch, epochId } = await sendingBatch(f, ['+420601500001'])
    assert.ok(await pauseOutreachBatch(f.prisma, { authorityEpochId: epochId, batchId: batch.id,
      reason: 'senderUnavailable', until: new Date(Date.now() - 1000) }))
    assert.equal(await reviveOutreachBatch(f.prisma, batch.id), epochId)
    assert.ok(await pauseOutreachBatch(f.prisma, { authorityEpochId: epochId, batchId: batch.id, reason: 'credits',
      until: null }))
    assert.equal(await reviveOutreachBatch(f.prisma, batch.id), null, 'credit waits for a person')
    const resumed = await resumeOutreachBatch(f.prisma, f.scope, { actorContext: f.actorContext, batchId: batch.id },
      { capture: f.capture })
    assert.equal(resumed.status, 'sending')
    assert.notEqual(resumed.currentAuthorityId, epochId, 'a Resume is a new epoch')
    assert.equal((await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id,
      limit: 5 })).length, 0, 'the old epoch claims nothing')
  })

test('the second look skips an address unsubscribed since approval, a recent message, and withdrawn consent',
  async (t) => {
    const f = await outreachFixture(t)
    const { batch, epochId } = await sendingBatch(f, ['ana@example.test', 'ben@example.test', 'cy@example.test'],
      f.email.id)
    await addNewsletterSuppression(f.prisma, { email: 'ana@example.test', kind: 'unsubscribed', listId: null,
      organizationId: f.organization.id, teamId: f.team.id })
    // Another batch is texting ben right now.
    const other = await sendingBatch(f, ['ben@example.test'], f.email.id)
    assert.equal((await claimOutreachRecipients(f.prisma, { authorityEpochId: other.epochId,
      batchId: other.batch.id, limit: 1 })).length, 1)
    const claims = await claimOutreachRecipients(f.prisma, { authorityEpochId: epochId, batchId: batch.id, limit: 10 })
    const cy = claims.find((claim) => claim.address === 'cy@example.test')!
    const skips = await outreachSecondLook(f.prisma, { ...batch, purpose: 'marketing' }, claims, new Date(),
      new Map([[cy.id, { at: null, source: 'unsubscribe' as const, state: 'declined' as const }]]))
    assert.deepEqual(Object.fromEntries([...skips].map(([id, reason]) =>
      [claims.find((claim) => claim.id === id)!.address, reason])),
    { 'ana@example.test': 'suppressed', 'ben@example.test': 'too_recent', 'cy@example.test': 'declined' })
    const service = await outreachSecondLook(f.prisma, batch, claims, new Date(),
      new Map([[cy.id, { at: null, source: 'unsubscribe' as const, state: 'declined' as const }]]))
    assert.equal(service.has(cy.id), false, 'declined marketing never holds back a service message')
  })
