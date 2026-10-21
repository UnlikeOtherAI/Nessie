import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PhoneCall, PrismaClient } from '@prisma/client'

import { assignRegisteredCallerAgent } from '../src/services/voice/telephony/phone-agent-target.js'

const makeCall = (agentId: string | null, callerSubject = 'caller-subject'): PhoneCall => ({
  id: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
  allocationId: randomUUID(), providerCallSid: 'CA' + 'a'.repeat(32),
  direction: 'inbound', agentId, callerSubject, callerAccessScope: null,
  proofState: 'registered_caller_id', endedAt: null,
} as PhoneCall)

const router = (call: PhoneCall, ownerSubject: string | null) => {
  const ownerId = randomUUID(), assistantId = randomUUID()
  let saved = call
  let homeKey: string | null = null
  const prisma = {
    smsAllocation: { findFirst: async () => ({ personalOwnerSub: ownerSubject }) },
    user: { findUnique: async ({ where }: { where: { uoaSub: string } }) => {
      assert.equal(where.uoaSub, ownerSubject)
      return { id: ownerId, organizationMembers: [{ id: randomUUID() }] }
    } },
    channel: { findUnique: async ({ where }: { where: { dmKey: string } }) => {
      homeKey = where.dmKey
      return { id: randomUUID(), organizationId: call.organizationId, deletedAt: null,
        type: 'dm', systemChannelType: 'personal_assistant', members: [{ id: randomUUID() }],
        agentBindings: [{ agent: { id: assistantId, organizationId: call.organizationId,
          deletedAt: null, agentKind: 'personal_assistant', systemManaged: true } }] }
    } },
    thread: { findFirst: async () => ({ id: randomUUID() }) },
    phoneCall: { updateMany: async ({ where, data }: {
      where: { callerSubject: string; callerAccessScope: null }; data: Partial<PhoneCall>
    }) => {
      assert.equal(where.callerSubject, call.callerSubject)
      assert.equal(where.callerAccessScope, null)
      saved = { ...saved, ...data }
      return { count: 1 }
    }, findUnique: async () => saved },
  } as unknown as PrismaClient
  return { prisma, ownerId, assistantId, homeKey: () => homeKey }
}

test('team number uses its specialist with team-member scope, never caller PA', async () => {
  const call = makeCall(randomUUID())
  const fixture = router(call, null)
  const selected = await assignRegisteredCallerAgent(fixture.prisma, call)
  assert.equal(selected?.agentId, call.agentId)
  assert.equal(selected?.callerAccessScope, 'team_member')
  assert.equal(fixture.homeKey(), null)
})

test('owner and teammate reach the named owner PA with different authority', async () => {
  for (const caller of ['owner-subject', 'teammate-subject']) {
    const call = makeCall(null, caller)
    const fixture = router(call, 'owner-subject')
    const selected = await assignRegisteredCallerAgent(fixture.prisma, call)
    assert.equal(selected?.agentId, fixture.assistantId)
    assert.equal(selected?.callerAccessScope, caller === 'owner-subject' ? 'personal_owner' : 'personal_guest')
    assert.equal(fixture.homeKey(), `pa:${call.organizationId}:${fixture.ownerId}:${call.teamId}`)
  }
})

test('a team number without a specialist cannot fall back to the caller PA', async () => {
  const call = makeCall(null)
  const fixture = router(call, null)
  assert.equal(await assignRegisteredCallerAgent(fixture.prisma, call), null)
  assert.equal(fixture.homeKey(), null)
})

test('a changed caller claim never receives the personal route', async () => {
  const call = makeCall(null)
  const fixture = router(call, 'owner-subject')
  fixture.prisma.phoneCall.findUnique = async () => ({ ...call, callerSubject: 'other-subject' })
  assert.equal(await assignRegisteredCallerAgent(fixture.prisma, call), null)
})
