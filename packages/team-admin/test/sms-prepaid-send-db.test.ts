import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { sendCommsSmsReply } from '../src/comms-sms-reply.js'
import type { SmsPrepaidAuthority } from '../src/sms-prepaid.js'
import { recoverSmsFinancialOperation } from '../src/sms-financial-recovery.js'
import { SmsDomainError } from '../src/sms-domain.js'

if (!process.env.DATABASE_URL) throw new Error('SMS prepaid tests require DATABASE_URL')

for (const scenario of ['insufficient', 'reserve_outage', 'lost_claim', 'claim_timeout', 'recovered_reserve',
  'changed_fence', 'timeout', 'accepted_failed'] as const) {
  test(`prepaid SMS ${scenario} never duplicates dispatch or refunds uncertain provider cost`, async () => {
    await withSmsNumber(async (f) => {
      const user = await f.prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Fixture' } })
      try {
        await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0, teamId: f.teams[0]!.id,
          name: 'SMS', description: '' })
        const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
          where: { numberId: f.number.id, endedAt: null } })
        await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { status: 'active', routingReady: true } })
        await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
        await f.prisma.commsEndpointGrant.create({ data: { endpointId: allocation.endpointId, userId: user.id,
          grantedByUserId: user.id, role: 'manager' } })
        const conversation = await f.prisma.commsConversation.create({ data: { organizationId: f.organizationId,
          topic: 'SMS fixture', assignedUserId: user.id, state: 'needs_reply' } })
        const stream = await f.prisma.commsStream.create({ data: { endpointId: allocation.endpointId,
          externalStreamId: '+447700900456', customerAddress: '+447700900456',
          conversations: { create: { conversationId: conversation.id } } } })
        const inbound = await f.prisma.commsMessage.create({ data: { conversationId: conversation.id,
          streamId: stream.id, kind: 'inbound', body: 'Hello', occurredAt: new Date() } })
        let providerCalls = 0, reserved = 0, released = 0, receipts = 0
        const sid = 'SM' + randomUUID().replaceAll('-', '')
        const prepaid: SmsPrepaidAuthority = {
          reserve: async (binding) => {
            assert.equal(providerCalls, 0); reserved++
            assert.equal(binding.allocationId, allocation.id); assert.equal(binding.maxSegments, 3)
            if (scenario === 'insufficient') throw new SmsDomainError('BILLING_SMS_INSUFFICIENT_CREDITS', 402)
            if (scenario === 'reserve_outage') throw new Error('Billing temporarily unavailable')
            if (scenario === 'recovered_reserve') {
              const operation = await f.prisma.smsOperation.findUniqueOrThrow({ where: {
                organizationId_key: { organizationId: f.organizationId, key: binding.dispatchId } } })
              await recoverSmsFinancialOperation(f.prisma, operation.id, prepaid)
            }
            if (scenario === 'changed_fence') await f.prisma.commsConversation.update({
              where: { id: conversation.id }, data: { sendFenceRevision: { increment: 1 } } })
          },
          claim: async (binding) => {
            if (scenario === 'claim_timeout') throw new Error('Lost claim response')
            return { dispatch_id: binding.dispatchId, state: 'dispatching',
              dispatch_token: scenario === 'lost_claim' ? null : 'winner-only-token', message_sid: null }
          },
          receipt: async (binding, messageSid) => {
            receipts++; assert.equal(messageSid, sid)
            return { dispatch_id: binding.dispatchId, state: 'uncertain', dispatch_token: null, message_sid: sid }
          }, release: async () => { released++ },
        }
        f.deps.provider.fetchImpl = async (_url, init) => {
          providerCalls++
          assert.equal(new URLSearchParams(String(init?.body)).has('MaxPrice'), false)
          if (scenario === 'timeout') throw new Error('Provider timeout')
          return new Response(JSON.stringify({ sid, account_sid: f.number.accountSid, from: f.number.number,
            to: stream.customerAddress, status: 'failed', error_code: 30003 }))
        }
        const input = { organizationId: f.organizationId, conversationId: conversation.id, streamId: stream.id,
          idempotencyKey: randomUUID(), body: 'A'.repeat(307), expectedRevision: conversation.revision,
          expectedSendFenceRevision: conversation.sendFenceRevision, inReplyToMessageId: inbound.id,
          author: { kind: 'person' as const, userId: user.id }, authorize: async () => true }
        const deps = { provider: f.deps.provider, publicStatusUrl: f.deps.publicStatusUrl,
          authorizeDestination: async () => true, prepaid }
        if (scenario === 'accepted_failed') assert.equal((await sendCommsSmsReply(f.prisma, input, deps)).deliveryState, 'failed')
        else await assert.rejects(sendCommsSmsReply(f.prisma, input, deps))
        await sendCommsSmsReply(f.prisma, input, deps)
        assert.equal(reserved, 1)
        assert.equal(providerCalls, ['timeout', 'accepted_failed'].includes(scenario) ? 1 : 0)
        assert.equal(released, ['changed_fence', 'recovered_reserve'].includes(scenario) ? 1 : 0)
        const operation = await f.prisma.smsOperation.findUniqueOrThrow({ where: {
          organizationId_key: { organizationId: f.organizationId, key: input.idempotencyKey } } })
        if (scenario === 'insufficient' || scenario === 'reserve_outage') {
          assert.equal(operation.state, 'no_dispatch')
          const saved = await f.prisma.commsMessage.findUniqueOrThrow({ where: {
            clientRequestId: input.idempotencyKey } })
          assert.equal(saved.deliveryErrorCode, scenario === 'insufficient'
            ? 'BILLING_SMS_INSUFFICIENT_CREDITS' : 'PREPAID_UNAVAILABLE')
          assert.equal(saved.dispatchedAt, null)
          assert.equal(saved.providerMessageId, null)
          await recoverSmsFinancialOperation(f.prisma, operation.id, prepaid)
          const recovered = await f.prisma.commsMessage.findUniqueOrThrow({ where: {
            clientRequestId: input.idempotencyKey } })
          assert.equal(recovered.deliveryErrorCode, saved.deliveryErrorCode, 'reconciliation preserves the refusal')
          assert.equal(providerCalls, 0, 'financial recovery never sends the rejected message')
        }
        if (scenario === 'claim_timeout') {
          assert.equal(operation.state, 'uncertain')
          assert.equal((await f.prisma.commsMessage.findUniqueOrThrow({ where: {
            clientRequestId: input.idempotencyKey } })).deliveryState, 'delivery_unknown')
        }
        assert.equal(receipts, scenario === 'accepted_failed' ? 1 : 0)
      } finally {
        await f.prisma.commsEndpointGrant.deleteMany({ where: { userId: user.id } })
        await f.prisma.commsConversation.updateMany({ where: { organizationId: f.organizationId },
          data: { assignedUserId: null } })
        await f.prisma.commsMessage.updateMany({ where: { authorUserId: user.id }, data: { authorUserId: null } })
        await f.prisma.user.delete({ where: { id: user.id } })
      }
    })
  })
}
