import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PhoneCall, PrismaClient } from '@prisma/client'

import { assignRegisteredCallerAgent } from '../src/services/voice/telephony/phone-agent-target.js'

const call = (agentId: string | null): PhoneCall => ({
  id: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
  allocationId: randomUUID(), providerCallSid: 'CA' + 'a'.repeat(32),
  direction: 'inbound', agentId, callerSubject: 'member-subject',
  proofState: 'registered_caller_id', endedAt: null,
} as PhoneCall)

test('an explicit number specialist stays assigned to a verified caller', async () => {
  const current = call(randomUUID())
  const prisma = { agent: { findFirst: async () => { throw new Error('unexpected PA read') } },
    phoneCall: { updateMany: async () => { throw new Error('unexpected write') } } } as unknown as PrismaClient
  assert.equal(await assignRegisteredCallerAgent(prisma, current), current)
})

test('a verified caller without a specialist gets the organisation PA', async () => {
  const current = call(null)
  const assistantId = randomUUID()
  let saved = current
  const prisma = { agent: { findFirst: async () => ({ id: assistantId }) },
    phoneCall: {
      updateMany: async ({ where, data }: { where: { teamId: string; callerSubject: string };
        data: { agentId: string } }) => {
        assert.equal(where.teamId, current.teamId)
        assert.equal(where.callerSubject, current.callerSubject)
        saved = { ...saved, agentId: data.agentId }
        return { count: 1 }
      },
      findUnique: async () => saved,
    } } as unknown as PrismaClient
  assert.equal((await assignRegisteredCallerAgent(prisma, current))?.agentId, assistantId)
})

test('a changed caller claim cannot receive the selected PA', async () => {
  const current = call(null)
  const prisma = { agent: { findFirst: async () => ({ id: randomUUID() }) },
    phoneCall: { updateMany: async () => ({ count: 0 }),
      findUnique: async () => ({ ...current, callerSubject: 'other-subject' }) } } as unknown as PrismaClient
  assert.equal(await assignRegisteredCallerAgent(prisma, current), null)
})
