import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { sendCommsSmsReply } from '../src/comms-sms-reply.js'
import type { SmsPrepaidAuthority } from '../src/sms-prepaid.js'
import { recoverSmsFinancialOperation } from '../src/sms-financial-recovery.js'
import { SmsDomainError } from '../src/sms-domain.js'
import { checkOutboxReply } from '../src/outbox/followup-transport.js'
import { claimOutboxItemForSend, sendOutboxClaim, settleOutboxSend } from '../src/outbox/deliver.js'
import { prepareOutboxItems } from '../src/outbox/prepare.js'
import type { Prisma } from '@prisma/client'

if (!process.env.DATABASE_URL) throw new Error('SMS prepaid tests require DATABASE_URL')

for (const scenario of ['insufficient', 'reserve_outage', 'lost_claim', 'claim_timeout', 'recovered_reserve',
  'changed_fence', 'timeout', 'accepted_failed', 'followup_sent', 'followup_opt_out_during_claim'] as const) {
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
          streamId: stream.id, kind: 'inbound', salesInboundKind: 'customer', providerMessageId: randomUUID(),
          body: 'Hello', occurredAt: new Date() } })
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
            if (scenario === 'followup_opt_out_during_claim') await f.prisma.operationReceipt.create({ data: {
              scopeKind: 'sms_opt_out', scopeId: f.number.id, operationKey: stream.customerAddress,
              status: 'opted_out', payload: { numberId: f.number.id, address: stream.customerAddress, optedOut: true } } })
            if (scenario === 'claim_timeout') throw new Error('Lost claim response')
            return { dispatch_id: binding.dispatchId, state: 'dispatching',
              dispatch_token: scenario === 'lost_claim' ? null : 'winner-only-token', message_sid: null }
          },
          receipt: async (binding, messageSid) => {
            receipts++; assert.equal(messageSid, sid)
            return { dispatch_id: binding.dispatchId, state: 'uncertain', dispatch_token: null, message_sid: sid }
          }, release: async (_, dispatchToken) => {
            if (scenario === 'followup_opt_out_during_claim') assert.equal(dispatchToken, 'winner-only-token')
            released++
          },
        }
        f.deps.provider.fetchImpl = async (url, init) => {
          if (scenario === 'followup_sent' && init?.method === 'GET') {
            const path = new URL(String(url)).pathname
            if (path.includes('/IncomingPhoneNumbers/')) return Response.json({ sid: f.number.providerSid,
              account_sid: f.number.accountSid, phone_number: f.number.number, sms_method: 'POST',
              sms_url: f.deps.publicInboundUrl + '?allocation=' + allocation.id })
            if (path.startsWith('/v2/PhoneNumbers/')) return Response.json({ phone_number: stream.customerAddress,
              country_code: 'GB' })
            if (path.includes('/PhoneNumbers/')) return Response.json({ sid: f.number.providerSid,
              service_sid: f.number.serviceSid, account_sid: f.number.accountSid, phone_number: f.number.number })
            if (path.startsWith('/v1/Services/')) return Response.json({ sid: f.number.serviceSid,
              account_sid: f.number.accountSid, friendly_name: 'SMS fixture', use_inbound_webhook_on_number: true,
              smart_encoding: f.number.smartEncoding, validity_period: f.number.validityPeriod })
            throw new Error('Unexpected provider read')
          }
          providerCalls++
          assert.equal(new URLSearchParams(String(init?.body)).has('MaxPrice'), false)
          if (scenario === 'timeout') throw new Error('Provider timeout')
          return new Response(JSON.stringify({ sid, account_sid: f.number.accountSid, from: f.number.number,
            to: stream.customerAddress, status: scenario === 'followup_sent' ? 'sent' : 'failed',
            error_code: scenario === 'followup_sent' ? null : 30003 }))
        }
        const input = { organizationId: f.organizationId, conversationId: conversation.id, streamId: stream.id,
          idempotencyKey: randomUUID(), body: 'A'.repeat(307), expectedRevision: conversation.revision,
          expectedSendFenceRevision: conversation.sendFenceRevision, inReplyToMessageId: inbound.id,
          author: { kind: 'person' as const, userId: user.id }, authorize: async () => true }
        const deps = { provider: f.deps.provider, publicStatusUrl: f.deps.publicStatusUrl,
          authorizeDestination: async () => true, prepaid }
        const followup = scenario === 'followup_sent' || scenario === 'followup_opt_out_during_claim'
        const admitOutboxClaim = async (tx: Prisma.TransactionClient, channelClaimed: boolean) => {
          await checkOutboxReply(tx, { binding: input, channelClaimed, organizationId: f.organizationId,
            teamId: f.teams[0]!.id, endpointId: allocation.endpointId, userId: user.id, channel: 'sms',
            primary: stream.customerAddress, recipients: [stream.customerAddress] })
          return true
        }
        const reply = { ...input, ...(followup ? { admitOutboxClaim } : {}) }
        if (scenario === 'followup_sent') {
          const teamId = f.teams[0]!.id
          const scope = { organizationId: f.organizationId, teamId, userId: user.id }
          const agent = await f.prisma.agent.create({ data: { organizationId: f.organizationId, name: 'Sales' } })
          const prepared = await f.prisma.$transaction((tx) => prepareOutboxItems(tx, { ...scope, agentId: agent.id,
            channel: 'sms', endpointId: allocation.endpointId, now: new Date(), requestedByUserId: user.id,
            request: { title: 'Follow up' }, runId: randomUUID(), threadId: null,
            messages: [{ body: input.body, reason: 'Answer the customer', to: { address: stream.customerAddress,
              name: 'Customer' } }] }))
          const id = prepared.created[0]!.id
          await f.prisma.outboxItem.update({ where: { id }, data: { followupConversationId: conversation.id,
            followupStreamId: stream.id, followupAnchorMessageId: inbound.id,
            followupConversationRevision: conversation.revision,
              followupSendFenceRevision: conversation.sendFenceRevision } })
          await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { destinations: ['GB'] } })
          const claim = await f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, scope, id,
            { expectedRevision: 0, message: { body: input.body } }))
          const answer = await sendOutboxClaim(f.prisma, claim, { authorize: input.authorize, email: null,
            sms: { prepaid: async () => prepaid, runtime: { ...f.deps, noBundleRequired: async () => true,
              verifySenderReadiness: async () => true, verifyDestinationReadiness: async () => true } } })
          assert.equal((await settleOutboxSend(f.prisma, claim, answer)).status, 'sent', JSON.stringify(answer))
          const sent = await f.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: claim.sendKey } })
          assert.equal(sent.replyToMessageId, inbound.id)
          assert.equal(sent.streamId, stream.id)
          input.idempotencyKey = reply.idempotencyKey = claim.sendKey
        }
        else if (scenario === 'accepted_failed') assert.equal((await sendCommsSmsReply(f.prisma, reply, deps)).deliveryState, 'failed')
        else await assert.rejects(sendCommsSmsReply(f.prisma, reply, deps))
        await sendCommsSmsReply(f.prisma, reply, deps)
        assert.equal(reserved, 1)
        assert.equal(providerCalls, ['timeout', 'accepted_failed', 'followup_sent'].includes(scenario) ? 1 : 0)
        assert.equal(released, ['changed_fence', 'recovered_reserve', 'followup_opt_out_during_claim'].includes(scenario) ? 1 : 0)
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
        assert.equal(receipts, scenario === 'accepted_failed' || scenario === 'followup_sent' ? 1 : 0)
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
