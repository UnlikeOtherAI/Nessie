import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { admittedTeamSender, withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { captureSmsReceipt } from '../src/sms-receipt-intake.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'
import { sendCommsSmsReply } from '../src/comms-sms-reply.js'

if (!process.env.DATABASE_URL) throw new Error('SMS service tests require DATABASE_URL; refusing silent skip')
const barrier = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
test('failure callback before delayed HTTP sent response stays failed and leaves captured inbound actionable',
  { timeout: 30000 }, async () => withSmsNumber(async (f) => {
  const user = await f.prisma.user.create({ data: { email: `sms-${randomUUID()}@example.test`,
    displayName: 'SMS test principal' } })
  try {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'SMS', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id,
      endedAt: null } })
    await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { status: 'active', routingReady: true } })
    await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
    await f.prisma.commsEndpointGrant.create({ data: { endpointId: allocation.endpointId, userId: user.id,
      grantedByUserId: user.id, role: 'manager' } })
    await f.prisma.smsAllocation.update({ where: { id: allocation.id }, data: { startedAt: new Date(Date.now(
      ) - 10000) } })
    const readInboundCreation = async () => new Date(Date.now() - 5000)
    const fields = { AccountSid: f.number.accountSid, MessageSid: 'SM' + randomUUID().replaceAll('-', ''),
      From: '+447700900456', To: f.number.number, Body: 'ciao, mi aiuti?', NumMedia: '0' }
    await processSmsReceipt(f.prisma, { receiptId: await captureSmsReceipt(f.prisma, { kind: 'inbound', fields,
      readInboundCreation, accountSid: f.number.accountSid, allocationId: allocation.id,
      senderAdmission: admittedTeamSender(f.teams[0]!.id) }) })
    const stream = await f.prisma.commsStream.findFirstOrThrow({ where: { endpointId: allocation.endpointId },
      include: { conversations: { include: { conversation: true } }, messages: true } })
    const conversation = await f.prisma.commsConversation.update(
      { where: { id: stream.conversations[0]!.conversationId },
      data: { assignedUserId: user.id } })
    const requested = barrier(), respond = barrier(), key = randomUUID(), sid = 'SM' + randomUUID().replaceAll('-', '')
    f.deps.provider.fetchImpl = async () => {
      requested.resolve(); await respond.promise
      return new Response(JSON.stringify({ sid, account_sid: f.number.accountSid,
        from: f.number.number, to: fields.From, status: 'sent', error_code: null }))
    }
    const sending = sendCommsSmsReply(f.prisma, { organizationId: f.organizationId, conversationId: conversation.id,
      streamId: stream.id, inReplyToMessageId: stream.messages[0]!.id, expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision, idempotencyKey: key, body: 'Ti aiuto subito.',
      author: { kind: 'person', userId: user.id }, authorize: async () => true }, {
      provider: f.deps.provider, publicStatusUrl: f.deps.publicStatusUrl, authorizeDestination: async () => true,
      prepaid: { reserve: async () => {}, claim: async (binding) => ({ dispatch_id: binding.dispatchId,
        state: 'dispatching', dispatch_token: 'test-fence', message_sid: null }),
      receipt: async (binding, sid) => ({ dispatch_id: binding.dispatchId,
        state: 'settled', dispatch_token: null, message_sid: sid }), release: async () => {} },
    })
    await requested.promise
    const failed = await captureSmsReceipt(f.prisma, { kind: 'delivery', accountSid: f.number.accountSid, sendKey: key,
      fields: { AccountSid: f.number.accountSid, MessageSid: sid, MessageStatus: 'undelivered', ErrorCode: '30003' } })
    await processSmsReceipt(f.prisma, { receiptId: failed })
    respond.resolve()
    assert.equal((await sending).deliveryState, 'failed')
    assert.equal((await f.prisma.commsMessage.findUniqueOrThrow(
      { where: { id: stream.messages[0]!.id } })).repliedAt, null)
    assert.equal((await f.prisma.commsConversation.findUniqueOrThrow(
      { where: { id: conversation.id } })).state, 'needs_reply')
  } finally {
    await f.prisma.commsEndpointGrant.deleteMany({ where: { userId: user.id } })
    await f.prisma.commsConversation.updateMany({ where: { organizationId: f.organizationId },
      data: { assignedUserId: null } })
    await f.prisma.commsMessage.updateMany({ where: { conversation: { organizationId: f.organizationId } },
      data: { authorUserId: null } })
    await f.prisma.user.delete({ where: { id: user.id } })
  }
}))
