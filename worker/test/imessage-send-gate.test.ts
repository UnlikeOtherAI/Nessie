import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { buildIMessageSendApprovalHook } from '../src/run/execute/imessage-send-gate.js'

/**
 * The first-message approval for `executor_imessage_send`
 * (docs/standards/imessage.md): somebody the owner already corresponds with on
 * this Mac — in their Personal Assistant home, or in Clients mode on their own
 * iMessage channel — is written to at once; anybody else waits for approval.
 */
const MAC = '11111111-1111-4111-8111-111111111111'
const CHANNEL = '22222222-2222-4222-8222-222222222222'

const prismaWith = (clientsChats: string[]) => ({
  executorBinding: { findMany: async () => [{ executorId: MAC }] },
  executorIMessage: { findUnique: async () => ({ ownerUserId: 'owner', commsEndpointId: CHANNEL }) },
  executorIMessageRecipient: { count: async () => 0 },
  thread: { count: async () => 0 },
  commsStream: {
    count: async ({ where }: { where: { endpointId: string; customerAddress: { equals: string } } }) =>
      Number(where.endpointId === CHANNEL && clientsChats.includes(where.customerAddress.equals.toLowerCase())),
  },
}) as unknown as PrismaClient

test('an address with a conversation on the owner\'s iMessage channel is known; a new one waits', async () => {
  const hook = buildIMessageSendApprovalHook(prismaWith(['+447700900123', 'jana@example.cz']), 'run')
  const send = (to: string) => hook({ toolName: 'executor_imessage_send', args: { to, text: 'Ahoj' } })
  assert.deepEqual(await send('+447700900123'), { escalate: false })
  assert.deepEqual(await send('Jana@Example.cz'), { escalate: false }, 'an email address in another case')
  const unknown = await send('+447700900999')
  assert.equal(unknown?.escalate, true)
  assert.equal(unknown && 'requiredApproverUserId' in unknown ? unknown.requiredApproverUserId : null, 'owner')
})
