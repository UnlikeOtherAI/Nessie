import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { recoverSmsInboundMessages } from '../src/sms-inbound-recovery.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'
import { publishSmsReceiptRealtime } from '../src/sms-receipt-realtime.js'

if (!process.env.DATABASE_URL) throw new Error('SMS recovery tests require DATABASE_URL; refusing silent skip')

test('lost inbound Ahoj is recovered once into its original Clients inbox and emits a content-free team event', async () => withSmsNumber(async (f) => {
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
  assert.equal(stored[0]!.body, 'Ahoj')
  assert.equal(stored[0]!.stream!.endpointId, allocation.endpointId)
  assert.equal(wakes, 0, 'Catch-up does not automatically answer old texts')
  const events: unknown[] = []
  const publishWs = async (scopes: unknown, event: unknown) => { events.push({ scopes, event }); return {} as never }
  await publishSmsReceiptRealtime(f.prisma, { publishWs }, receipts[0]!.id)
  await publishSmsReceiptRealtime(f.prisma, { publishWs }, receipts[0]!.id)
  assert.equal(events.length, 2)
  assert.deepEqual(events[0], events[1], 'Publication retries use the same event, timestamp and dedupe key')
  assert.deepEqual(events[0], { scopes: [{ kind: 'team', organizationId: f.organizationId, teamId: f.teams[0]!.id }],
    event: { event: 'comms.updated', data: { endpointId: allocation.endpointId, conversationId: stored[0]!.conversationId },
      idempotencyKey: 'sms-receipt:' + receipts[0]!.id + ':changed',
      ts: (await f.prisma.smsReceipt.findUniqueOrThrow({ where: { id: receipts[0]!.id } })).processedAt!.toISOString() } })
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
