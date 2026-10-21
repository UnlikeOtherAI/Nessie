import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { admittedTeamSender, withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { captureSmsReceipt } from '../src/sms-receipt-intake.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'

if (!process.env.DATABASE_URL) throw new Error('SMS service tests require DATABASE_URL; refusing silent skip')
test('queued, replayed and delayed-first inbound receipts remain in the original team allocation', async (
  ) => withSmsNumber(async (f) => {
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    teamId: f.teams[0]!.id, name: 'Original', description: '' })
  const original = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id, endedAt: null } })
  const originalCreated = new Date(Date.now() - 5000)
  await f.prisma.smsAllocation.update({ where: { id: original.id }, data: { startedAt: new Date(Date.now() - 10000) } })
  const readInboundCreation = async () => originalCreated
  const fields = { AccountSid: f.number.accountSid, MessageSid: 'SM' + randomUUID().replaceAll('-', ''),
    From: '+447700900456', To: f.number.number, Body: 'Dobrý den, máme dotaz 🙂', NumMedia: '0' }
  const queued = await captureSmsReceipt(f.prisma, { kind: 'inbound', fields,
    readInboundCreation, accountSid: f.number.accountSid, allocationId: original.id,
    senderAdmission: admittedTeamSender(f.teams[0]!.id) })
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 1,
    teamId: f.teams[1]!.id, name: 'Reallocated', description: '' })
  const current = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id, endedAt: null } })
  assert.equal(await captureSmsReceipt(f.prisma, { kind: 'inbound', fields,
    readInboundCreation: async () => { throw new Error('A replay must not re-resolve ownership') },
    accountSid: f.number.accountSid, allocationId: current.id }), queued)
  const lateFields = { ...fields, MessageSid: 'SM' + randomUUID().replaceAll('-', ''), Body: 'hey, cn u help?' }
  const late = await captureSmsReceipt(f.prisma, { kind: 'inbound', fields: lateFields,
    readInboundCreation, accountSid: f.number.accountSid, allocationId: current.id,
    senderAdmission: admittedTeamSender(f.teams[0]!.id) })
  let wakes = 0
  for (const receiptId of [queued, late]) await processSmsReceipt(f.prisma, { receiptId,
    onEligibleInbound: async () => { wakes += 1 } })
  assert.equal(wakes, 0)
  for (const receiptId of [queued, late]) assert.equal((await f.prisma.smsReceipt.findUniqueOrThrow({
    where: { id: receiptId }, select: { allocationId: true },
  })).allocationId, original.id)
  const old = await f.prisma.commsMessage.findMany({ where: { stream: { endpointId: original.endpointId } } })
  assert.equal(old.length, 0, 'retired allocations retain receipts without exposing old content')
  assert.equal(await f.prisma.commsMessage.count({ where: { stream: { endpointId: current.endpointId } } }), 0)
  await assert.rejects(captureSmsReceipt(f.prisma, { kind: 'inbound', fields: {
    ...fields, MessageSid: 'SM' + randomUUID().replaceAll('-', '') }, accountSid: f.number.accountSid,
  allocationId: current.id, readInboundCreation: async () => new Date(current.startedAt.getTime() - 500) }),
  { code: 'CALLBACK_ATTRIBUTION_AMBIGUOUS' })
  await assert.rejects(captureSmsReceipt(f.prisma, { kind: 'inbound', fields: {
    ...fields, MessageSid: 'SM' + randomUUID().replaceAll('-', '') }, readInboundCreation,
      accountSid: f.number.accountSid }),
  { code: 'CALLBACK_ALLOCATION_UNKNOWN' })
}))
