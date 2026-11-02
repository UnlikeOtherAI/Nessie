import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { recoverSmsInboundMessages } from '../src/sms-inbound-recovery.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'
import { publishSmsReceiptRealtime } from '../src/sms-receipt-realtime.js'

if (!process.env.DATABASE_URL) throw new Error('SMS recovery tests require DATABASE_URL; refusing silent skip')

test('recovered inbound without UOA sender proof is visible once without automatic replies', async () => withSmsNumber(async (f) => {
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    teamId: f.teams[0]!.id, name: 'SMS', description: '' })
  const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
  await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
  const created = new Date(Math.ceil(allocation.startedAt.getTime() / 1000) * 1000 + 2000)
  f.deps.now = () => new Date(created.getTime() + 1000)
  const message = { sid: 'SM' + randomUUID().replaceAll('-', ''), account_sid: f.number.accountSid,
    from: '+447700900555', to: f.number.number, direction: 'inbound', body: 'Ahoj', num_media: '0',
    date_created: created.toUTCString() }
  f.deps.provider.fetchImpl = async (target) => {
    const url = new URL(String(target))
    assert.equal(url.searchParams.get('To'), f.number.number)
    assert.equal(url.searchParams.get('DateSent>'), allocation.startedAt.toISOString().slice(0, 10))
    return new Response(JSON.stringify({ messages: [message], next_page_uri: null }))
  }
  await recoverSmsInboundMessages(f.deps, f.number.id)
  await recoverSmsInboundMessages(f.deps, f.number.id)
  const receipts = await f.prisma.smsReceipt.findMany({ where: { messageSid: message.sid } })
  assert.equal(receipts.length, 1)
  assert.equal(receipts[0]!.allocationId, allocation.id)
  let wakes = 0
  await processSmsReceipt(f.prisma, { receiptId: receipts[0]!.id, onEligibleInbound: async () => { wakes++ } })
  await processSmsReceipt(f.prisma, { receiptId: receipts[0]!.id, onEligibleInbound: async () => { wakes++ } })
  const stored = await f.prisma.commsMessage.findMany({ where: { providerMessageId: message.sid },
    include: { stream: true } })
  assert.equal(stored.length, 1)
  assert.equal(stored[0]!.stream?.endpointId, allocation.endpointId)
  assert.equal(stored[0]!.stream?.identityId, null)
  assert.equal(wakes, 0, 'Catch-up does not automatically answer old texts')
  const events: unknown[] = []
  const publishWs = async (scopes: unknown, event: unknown) => { events.push({ scopes, event }); return {} as never }
  await publishSmsReceiptRealtime(f.prisma, { publishWs }, receipts[0]!.id)
  await publishSmsReceiptRealtime(f.prisma, { publishWs }, receipts[0]!.id)
  assert.equal(events.length, 2)
  assert.ok((await f.prisma.smsReceipt.findUniqueOrThrow({ where: { id: receipts[0]!.id } })).processedAt)
}))

test('foreign-account history is refused without a receipt or advancing the catch-up cursor', async () => withSmsNumber(async (f) => {
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    teamId: f.teams[0]!.id, name: 'SMS', description: '' })
  f.deps.provider.fetchImpl = async () => new Response(JSON.stringify({ messages: [{
    sid: 'SM' + randomUUID().replaceAll('-', ''), account_sid: 'AC' + randomUUID().replaceAll('-', ''),
    from: '+447700900555', to: f.number.number, direction: 'inbound', body: 'Ahoj', num_media: '0',
    date_created: new Date().toUTCString(),
  }], next_page_uri: null }))
  await assert.rejects(recoverSmsInboundMessages(f.deps, f.number.id), { code: 'RECEIPT_MISMATCH' })
  assert.equal(await f.prisma.smsReceipt.count({ where: { allocation: { numberId: f.number.id } } }), 0)
  assert.equal(await f.prisma.smsOperation.count({ where: { numberId: f.number.id, kind: 'inbound_sync' } }), 0)
}))

test('the first inbox-version sync recovers branded, short-code and ordinary gaps behind the old cursor', async () =>
  withSmsNumber(async f => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'SMS', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    const startedAt = new Date(Date.now() - 3 * 86400000)
    const created = new Date(Date.now() - 2 * 86400000)
    await f.prisma.smsAllocation.update({ where: { id: allocation.id }, data: { startedAt } })
    await f.prisma.smsOperation.create({ data: { organizationId: f.organizationId, numberId: f.number.id,
      actorUserId: f.actor.userId, kind: 'inbound_sync', state: 'active', key: randomUUID(),
      input: { checkedAt: new Date().toISOString() } } })
    const messages = ['Apple', '12345', '+447700900555'].map(from => ({
      sid: 'SM' + randomUUID().replaceAll('-', ''), account_sid: f.number.accountSid, from,
      to: f.number.number, direction: 'inbound', body: 'Historical synthetic text', num_media: '0',
      date_created: created.toUTCString(),
    }))
    let reads = 0
    f.deps.provider.fetchImpl = async target => {
      const url = new URL(String(target))
      assert.equal(url.searchParams.get('To'), f.number.number)
      assert.equal(url.searchParams.get('DateSent>'), (reads++ === 0 ? startedAt
        : new Date(Date.now() - 60000)).toISOString().slice(0, 10))
      return Response.json({ messages, next_page_uri: null })
    }
    await recoverSmsInboundMessages(f.deps, f.number.id)
    await recoverSmsInboundMessages(f.deps, f.number.id)
    for (const message of messages) {
      const receipt = await f.prisma.smsReceipt.findFirstOrThrow({ where: { messageSid: message.sid } })
      await processSmsReceipt(f.prisma, { receiptId: receipt.id,
        onEligibleInbound: async () => { assert.fail('History must never wake an agent') } })
      assert.equal(await f.prisma.commsMessage.count({ where: { providerMessageId: message.sid } }), 1)
      assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `personal-sms:${receipt.id}` } }), 0)
    }
    assert.equal(await f.prisma.smsReceipt.count({ where: { allocationId: allocation.id } }), 3)
  }))
