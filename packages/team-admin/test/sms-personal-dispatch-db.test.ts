import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { SmsDomainError } from '../src/sms-domain.js'
import { sendPrivateSms } from '../src/private-sms-dispatch.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'
import type { SmsPrepaidAuthority } from '../src/sms-prepaid.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('personal receipt queues a private reply without Clients, CRM or attachment rows', async () => withSmsNumber(async f => {
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    teamId: f.teams[0]!.id, name: 'Personal', description: '' })
  const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id, endedAt: null } })
  await f.prisma.smsAllocation.update({ where: { id: allocation.id }, data: { personalOwnerSub: 'owner' } })
  await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
  const sid = `SM${randomUUID().replaceAll('-', '')}`
  const receipt = await f.prisma.smsReceipt.create({ data: { accountSid: f.number.accountSid, messageSid: sid,
    kind: 'inbound', allocationId: allocation.id, senderAdmissionStatus: 'admitted', senderSubject: 'guest',
    senderTokenVersion: 1, senderAccessScope: 'personal_guest', personalOwnerSub: 'owner', fields: {
      AccountSid: f.number.accountSid, MessageSid: sid, From: '+447700900456', To: f.number.number,
      Body: 'MÃ…Â¯Ã…Â¾u se zeptat na schÃ…Â¯zku?', NumMedia: '0', nessieOccurredAt: new Date().toISOString(),
    } } })
  try {
    await processSmsReceipt(f.prisma, { receiptId: receipt.id,
      onEligibleInbound: async () => { assert.fail('Personal SMS must not wake Clients') } })
    await processSmsReceipt(f.prisma, { receiptId: receipt.id })
    assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `personal-sms:${receipt.id}` } }), 1)
    assert.equal(await f.prisma.commsStream.count({ where: { endpointId: allocation.endpointId } }), 0)
    assert.equal(await f.prisma.commsConversation.count({ where: { organizationId: f.organizationId } }), 0)
  } finally { await f.prisma.queueJob.deleteMany({ where: { idempotencyKey: `personal-sms:${receipt.id}` } }) }
}))

dbTest('private dispatcher requires a financial claim and never replays an uncertain provider call', async () =>
  withSmsNumber(async f => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'Personal', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
      where: { numberId: f.number.id, endedAt: null } })
    await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
    await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { status: 'active', routingReady: true } })
    await f.prisma.smsApplication.update({ where: { id: f.number.applicationId }, data: { numberType: 'local' } })
    let sends = 0
    const order: string[] = []
    const dispatchId = randomUUID()
    const prepaid: SmsPrepaidAuthority = {
      grantScope: { grantId: 'grant', delegateId: 'delegate' },
      reserve: async binding => {
        assert.equal(binding.numberType, 'local'); assert.equal(binding.grantId, 'grant'); order.push('reserve')
      },
      claim: async () => { order.push('claim'); return { dispatch_id: dispatchId, state: 'dispatching',
        dispatch_token: 'test-token', message_sid: null } },
      release: async () => { assert.fail('An uncertain send must retain its hold') },
      receipt: async () => { assert.fail('No provider SID was received') },
    }
    const input = { prisma: f.prisma, organizationId: f.organizationId, teamId: f.teams[0]!.id,
      actorUserId: f.actor.userId, kind: 'personal_reply' as const, numberId: f.number.id,
      destination: '+447700900456', body: 'Ahoj', dispatchId, authorizeDestination: async () => true, prepaid,
      provider: { ...f.deps.provider, fetchImpl: async () => { sends++; order.push('provider'); throw new Error('lost') } } }
    await assert.rejects(sendPrivateSms(input))
    assert.deepEqual(order, ['reserve', 'claim', 'provider'])
    await assert.rejects(sendPrivateSms(input))
    await assert.rejects(sendPrivateSms({ ...input, body: 'Changed body' }), error => error instanceof SmsDomainError && error.code === 'OPERATION_KEY_REUSED')
    assert.equal(sends, 1)
    assert.equal(await f.prisma.commsMessage.count({
      where: { conversation: { organizationId: f.organizationId } } }), 0)
  }))
