import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'
import { withSmsNumber } from './sms-domain-support.js'

if (!process.env.DATABASE_URL) throw new Error('SMS identity tests require DATABASE_URL')

test('inbound replay and allocation change keep each team’s SMS identity separate', async () => {
  await withSmsNumber(async (fixture) => {
    const sender = '+447700900456'
    await allocateSmsNumber(fixture.deps, fixture.actor, { numberId: fixture.number.id,
      revision: 0, teamId: fixture.teams[0]!.id, name: 'First team', description: '' })
    const firstAllocation = await fixture.prisma.smsAllocation.findFirstOrThrow({
      where: { numberId: fixture.number.id, endedAt: null },
    })
    await fixture.prisma.commsEndpoint.update({ where: { id: firstAllocation.endpointId },
      data: { status: 'active' } })
    const receipt = async (allocationId: string) => {
      const messageSid = `SM${randomUUID().replaceAll('-', '')}`
      return fixture.prisma.smsReceipt.create({ data: {
        accountSid: fixture.number.accountSid, messageSid, kind: 'inbound', allocationId,
        senderAdmissionStatus: 'admitted', senderSubject: 'verified-uoa-sender',
        senderTokenVersion: 1, senderAccessScope: 'team_member',
        fields: { AccountSid: fixture.number.accountSid, MessageSid: messageSid,
          From: sender, To: fixture.number.number, Body: 'Dobrý den', NumMedia: '0',
          nessieOccurredAt: new Date().toISOString() },
      } })
    }
    const oldReceipt = await receipt(firstAllocation.id)
    await Promise.all([processSmsReceipt(fixture.prisma, { receiptId: oldReceipt.id }),
      processSmsReceipt(fixture.prisma, { receiptId: oldReceipt.id })])
    await allocateSmsNumber(fixture.deps, fixture.actor, { numberId: fixture.number.id,
      revision: 1, teamId: fixture.teams[1]!.id, name: 'Second team', description: '' })
    const nextAllocation = await fixture.prisma.smsAllocation.findFirstOrThrow({
      where: { numberId: fixture.number.id, endedAt: null },
    })
    await fixture.prisma.commsEndpoint.update({ where: { id: nextAllocation.endpointId },
      data: { status: 'active' } })
    const newReceipt = await receipt(nextAllocation.id)
    await processSmsReceipt(fixture.prisma, { receiptId: oldReceipt.id })
    await processSmsReceipt(fixture.prisma, { receiptId: newReceipt.id })
    await processSmsReceipt(fixture.prisma, { receiptId: newReceipt.id })
    const streams = await fixture.prisma.commsStream.findMany({ where: { customerAddress: sender,
      endpoint: { organizationId: fixture.organizationId } }, include: { identity: true, messages: true } })
    assert.equal(streams.length, 2)
    assert.equal(streams.reduce((sum, stream) => sum + stream.messages.length, 0), 2)
    assert.deepEqual(streams.map((stream) => stream.identity?.teamId).sort(),
      fixture.teams.map((team) => team.id).sort())
    assert.equal(new Set(streams.map((stream) => stream.identityId)).size, 2)
    for (const stream of streams) {
      assert.deepEqual([stream.identity?.provider, stream.identity?.providerScope, stream.identity?.senderKey],
        ['sms', '', sender])
    }
  })
})
