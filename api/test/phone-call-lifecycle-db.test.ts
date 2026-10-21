import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { allocateSmsNumber } from '../../packages/team-admin/src/sms-number-allocation.js'
import { withSmsNumber } from '../../packages/team-admin/test/sms-domain-support.js'
import { recordPhoneAssistantText } from '../src/services/voice/telephony/phone-call-transcript.js'

if (!process.env.DATABASE_URL) throw new Error('Telephone lifecycle tests require DATABASE_URL')

test('concurrent transcript replay is one immutable row and a parent admits one transfer', async () =>
  withSmsNumber(async f => {
    const teamId = f.teams[0]!.id
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId, name: 'Telephone lifecycle', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
      where: { numberId: f.number.id, endedAt: null },
    })
    const call = await f.prisma.phoneCall.create({ data: { organizationId: f.organizationId, teamId,
      allocationId: allocation.id, bindingRevision: 0, accountSid: f.number.accountSid,
      direction: 'outbound', fromNumber: f.number.number, toNumber: '+447700900456', initiatedBySubject: 'test-owner' } })
    try {
      await Promise.all(Array.from({ length: 5 }, () => recordPhoneAssistantText(f.prisma, call.id,
        { itemId: 'provider-item', contentIndex: 0, text: 'Generated answer' })))
      assert.equal(await f.prisma.phoneCallTranscript.count({ where: { callId: call.id } }), 1)
      await assert.rejects(recordPhoneAssistantText(f.prisma, call.id,
        { itemId: 'provider-item', contentIndex: 0, text: 'Conflicting answer' }))
      const requests = await Promise.allSettled(Array.from({ length: 2 }, () => f.prisma.phoneCallTransfer.create({
        data: { id: randomUUID(), callId: call.id, requestedBySubject: 'test-owner', fromNumber: f.number.number,
          toNumber: '+447700900456', deadline: new Date(Date.now() + 60_000), maxDurationSeconds: 60,
          fingerprint: 'test-fingerprint' },
      })))
      assert.equal(requests.filter(result => result.status === 'fulfilled').length, 1)
      assert.equal(await f.prisma.phoneCallTransfer.count({ where: { callId: call.id } }), 1)
    } finally {
      await f.prisma.phoneCallTranscript.deleteMany({ where: { callId: call.id } })
      await f.prisma.phoneCallTransfer.deleteMany({ where: { callId: call.id } })
      await f.prisma.phoneCall.delete({ where: { id: call.id } })
    }
  }))
