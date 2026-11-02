import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { smsStartAddress, startCommsSmsConversation } from '../src/comms-sms-start.js'
import type { SmsPrepaidAuthority } from '../src/sms-prepaid.js'

if (!process.env.DATABASE_URL) throw new Error('SMS start tests require DATABASE_URL')

test('a number in international form is the only address a first text goes to', () => {
  assert.equal(smsStartAddress(' +44 (0)7700-900 123 '), '+447700900123')
  assert.equal(smsStartAddress('07700 900123'), null, 'no guessed country')
  assert.equal(smsStartAddress('+44'), null)
})

test('a first text opens the conversation, held by its sender, and a known number is never started twice',
  async () => {
    await withSmsNumber(async (f) => {
      const user = await f.prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Sender' } })
      try {
        await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0, teamId: f.teams[0]!.id,
          name: 'SMS', description: '' })
        const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
          where: { numberId: f.number.id, endedAt: null },
        })
        await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { status: 'active', routingReady: true } })
        await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
        await f.prisma.commsEndpointGrant.create({ data: { endpointId: allocation.endpointId, userId: user.id,
          grantedByUserId: user.id, role: 'responder' } })
        let providerCalls = 0
        const sid = 'SM' + randomUUID().replaceAll('-', '')
        const prepaid: SmsPrepaidAuthority = {
          reserve: async () => undefined,
          claim: async (binding) => ({ dispatch_id: binding.dispatchId, state: 'dispatching',
            dispatch_token: 'winner-only-token', message_sid: null }),
          receipt: async (binding) => ({ dispatch_id: binding.dispatchId, state: 'settled', dispatch_token: null,
            message_sid: sid }),
          release: async () => undefined,
        }
        f.deps.provider.fetchImpl = async (_url, init) => {
          providerCalls++
          const fields = new URLSearchParams(String(init?.body))
          return new Response(JSON.stringify({ sid, account_sid: f.number.accountSid, from: f.number.number,
            to: fields.get('To'), status: 'sent', error_code: null }))
        }
        const deps = { provider: f.deps.provider, publicStatusUrl: f.deps.publicStatusUrl,
          authorizeDestination: async () => true, prepaid }
        const input = { organizationId: f.organizationId, endpointId: allocation.endpointId, to: '+44 7700 900456',
          idempotencyKey: randomUUID(), body: 'Hello from the shop.', author: { kind: 'person' as const, userId: user.id },
          authorize: async () => true }
        const started = await startCommsSmsConversation(f.prisma, input, deps)
        assert.equal(started.existing, false)
        assert.equal(started.deliveryState, 'sent')
        assert.equal(providerCalls, 1)
        const conversation = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: started.conversationId },
          include: { messages: true, streams: { include: { stream: true } } } })
        assert.equal(conversation.assignedUserId, user.id, 'the sender holds the conversation it opened')
        assert.equal(conversation.streams[0]?.stream.customerAddress, '+447700900456')
        const identity = await f.prisma.commsContactIdentity.findUniqueOrThrow({
          where: { id: conversation.streams[0]!.stream.identityId! },
        })
        assert.deepEqual([identity.provider, identity.providerScope, identity.senderKey, identity.teamId],
          ['sms', '', '+447700900456', f.teams[0]!.id])
        assert.deepEqual(conversation.messages.map((row) => [row.kind, row.replyToMessageId, row.authorUserId]),
          [['outbound', null, user.id]])
        // The same key reports the first send; a new key to the same number opens nothing and sends nothing.
        assert.equal((await startCommsSmsConversation(f.prisma, input, deps)).conversationId, started.conversationId)
        const again = await startCommsSmsConversation(f.prisma, { ...input, idempotencyKey: randomUUID() }, deps)
        assert.deepEqual([again.existing, again.conversationId, again.messageId], [true, started.conversationId, null])
        assert.equal(providerCalls, 1)
        await assert.rejects(startCommsSmsConversation(f.prisma, { ...input, to: '07700 900456',
          idempotencyKey: randomUUID() }, deps), { code: 'ADDRESS_INVALID' })
      } finally {
        await f.prisma.commsEndpointGrant.deleteMany({ where: { userId: user.id } })
        await f.prisma.commsConversation.updateMany({ where: { organizationId: f.organizationId },
          data: { assignedUserId: null } })
        await f.prisma.commsMessage.updateMany({ where: { authorUserId: user.id }, data: { authorUserId: null } })
        await f.prisma.user.delete({ where: { id: user.id } })
      }
    })
  })
