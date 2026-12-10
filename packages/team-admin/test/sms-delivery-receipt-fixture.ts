import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { SmsDomainDeps } from '../src/sms-domain.js'
import { admittedTeamSender, withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { captureSmsReceipt } from '../src/sms-receipt-intake.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'
import { sendCommsSmsReply } from '../src/comms-sms-reply.js'

export const verifyDeliveryReceipts = async (captureStatus: (
  deps: SmsDomainDeps, sendKey: string, fields: Record<string, string>
) => Promise<string | { receiptId: string; observeProcessed: () => Promise<void> }>) => withSmsNumber(async f => {
    const user = await f.prisma.user.create({ data: { email: `sms-${randomUUID()}@example.test`,
      displayName: 'SMS receipts principal' } })
    try {
      await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
        teamId: f.teams[0]!.id, name: 'SMS', description: '' })
      const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
        where: { numberId: f.number.id, endedAt: null } })
      await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { status: 'active', routingReady: true } })
      await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
      await f.prisma.commsEndpointGrant.create({ data: { endpointId: allocation.endpointId, userId: user.id,
        grantedByUserId: user.id, role: 'manager' } })
      await f.prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { startedAt: new Date(Date.now() - 10000) } })
      const fields = { AccountSid: f.number.accountSid, MessageSid: 'SM' + randomUUID().replaceAll('-', ''),
        From: '+447700900456', To: f.number.number, Body: 'hi do u deliver on sundays??', NumMedia: '0' }
      await processSmsReceipt(f.prisma, { receiptId: await captureSmsReceipt(f.prisma, { kind: 'inbound', fields,
        readInboundCreation: async () => new Date(Date.now() - 5000), accountSid: f.number.accountSid,
        allocationId: allocation.id, senderAdmission: admittedTeamSender(f.teams[0]!.id) }) })
      const stream = await f.prisma.commsStream.findFirstOrThrow({ where: { endpointId: allocation.endpointId },
        include: { conversations: true, messages: true } })
      const conversation = await f.prisma.commsConversation.update({
        where: { id: stream.conversations[0]!.conversationId }, data: { assignedUserId: user.id } })
      const key = randomUUID()
      const sid = 'SM' + randomUUID().replaceAll('-', '')
      f.deps.provider.fetchImpl = async () => new Response(JSON.stringify({ sid, account_sid: f.number.accountSid,
        from: f.number.number, to: fields.From, status: 'sent', error_code: null }))
      const sent = await sendCommsSmsReply(f.prisma, { organizationId: f.organizationId,
        conversationId: conversation.id, streamId: stream.id, inReplyToMessageId: stream.messages[0]!.id,
        expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
        idempotencyKey: key, body: 'Yes, every day until 6pm.', author: { kind: 'person', userId: user.id },
        authorize: async () => true }, {
        provider: f.deps.provider, publicStatusUrl: f.deps.publicStatusUrl, authorizeDestination: async () => true,
        prepaid: { reserve: async () => {}, claim: async (binding) => ({ dispatch_id: binding.dispatchId,
          state: 'dispatching', dispatch_token: 'test-fence', message_sid: null }),
        receipt: async (binding, messageSid) => ({ dispatch_id: binding.dispatchId,
          state: 'settled', dispatch_token: null, message_sid: messageSid }), release: async () => {} },
      })
      assert.equal(sent.deliveryState, 'sent')
      const status = async (MessageStatus: string, ErrorCode?: string) => {
        const receipt = await captureStatus(f.deps, key, { AccountSid: f.number.accountSid, MessageSid: sid,
          MessageStatus, ...(ErrorCode ? { ErrorCode } : {}) })
        await processSmsReceipt(f.prisma, { receiptId: typeof receipt === 'string' ? receipt : receipt.receiptId })
        if (typeof receipt !== 'string') await receipt.observeProcessed()
      }
      const reply = () => f.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key } })
      assert.equal((await reply()).deliveredAt, null, 'Twilio accepting a message is not a delivery')

      const replyWork = () => Promise.all([
        f.prisma.run.count({ where: { agent: { organizationId: f.organizationId } } }),
        f.prisma.queueJob.count({ where: { topic: 'comms.agent.wake',
          payload: { path: ['conversationId'], equals: conversation.id } } }),
        f.prisma.commsMessage.count({ where: { conversationId: conversation.id } }),
      ])
      const beforeReceipts = await replyWork()
      await status('delivered')
      const delivered = await reply()
      assert.equal(delivered.deliveryState, 'sent')
      assert.ok(delivered.deliveredAt, 'delivered stamps the receipt')
      assert.equal(delivered.readAt, null)

      // Out of order: a late `sent` after delivery changes nothing.
      await status('sent')
      assert.deepEqual(await reply(), delivered)

      await status('read')
      const read = await reply()
      assert.ok(read.readAt, 'read where the channel reports it')
      assert.deepEqual(read.deliveredAt, delivered.deliveredAt, 'the delivery instant stays')
      assert.equal(read.providerDeliveryStatus, 'read')
      // A `delivered` arriving after the read never lowers it (as if the read had raced ahead of it).
      const first = await f.prisma.smsReceipt.findFirstOrThrow({
        where: { messageSid: sid, kind: 'delivery:delivered' } })
      await f.prisma.queueJob.deleteMany({ where: { idempotencyKey: `sms-receipt:${first.id}` } })
      await f.prisma.smsReceipt.delete({ where: { id: first.id } })
      await status('delivered')
      assert.deepEqual(await reply(), read)
      // A failure reported after the read is out of order too.
      await status('undelivered', '30003')
      assert.deepEqual(await reply(), read)
      assert.deepEqual(await replyWork(), beforeReceipts, 'status changes cannot start a run, queue a wake or add a reply')
    } finally {
      await f.prisma.commsEndpointGrant.deleteMany({ where: { userId: user.id } })
      await f.prisma.commsConversation.updateMany({ where: { organizationId: f.organizationId },
        data: { assignedUserId: null } })
      await f.prisma.commsMessage.updateMany({ where: { conversation: { organizationId: f.organizationId } },
        data: { authorUserId: null } })
      await f.prisma.user.delete({ where: { id: user.id } })
    }
  })
