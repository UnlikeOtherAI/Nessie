import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PhoneCall, PrismaClient } from '@prisma/client'

import { assignExternalCallerAgent,
  assignRegisteredCallerAgent } from '../src/services/voice/telephony/phone-agent-target.js'

const call = (agentId: string | null): PhoneCall => ({
  id: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
  allocationId: randomUUID(), providerCallSid: 'CA' + 'a'.repeat(32),
  direction: 'inbound', agentId, callerSubject: 'member-subject',
  proofState: 'registered_caller_id', endedAt: null,
} as PhoneCall)

test('an explicit number specialist stays assigned to a verified caller', async () => {
  const current = call(randomUUID())
  const prisma = { user: { findUnique: async () => { throw new Error('unexpected PA read') } },
    phoneCall: { updateMany: async () => { throw new Error('unexpected write') } } } as unknown as PrismaClient
  assert.equal(await assignRegisteredCallerAgent(prisma, current), current)
})

test('a verified caller without a specialist gets the organisation PA', async () => {
  const current = call(null)
  const assistantId = randomUUID()
  const memberId = randomUUID()
  let saved = current
  const prisma = { user: { findUnique: async () => ({ id: memberId, organizationMembers: [{ id: randomUUID() }] }) },
    channel: { findUnique: async ({ where }: { where: { dmKey: string } }) => {
      assert.equal(where.dmKey, `pa:${current.organizationId}:${memberId}:${current.teamId}`)
      return { id: randomUUID(), organizationId: current.organizationId, deletedAt: null,
        type: 'dm', systemChannelType: 'personal_assistant', members: [{ id: randomUUID() }],
        agentBindings: [{ agent: { id: assistantId, organizationId: current.organizationId,
          deletedAt: null, agentKind: 'personal_assistant', systemManaged: true } }] }
    } }, thread: { findFirst: async () => ({ id: randomUUID() }) },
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
  const prisma = { user: { findUnique: async () => ({ id: randomUUID(),
    organizationMembers: [{ id: randomUUID() }] }) },
    channel: { findUnique: async () => ({ id: randomUUID(), organizationId: current.organizationId,
      deletedAt: null, type: 'dm', systemChannelType: 'personal_assistant', members: [{ id: randomUUID() }],
      agentBindings: [{ agent: { id: randomUUID(), organizationId: current.organizationId,
        deletedAt: null, agentKind: 'personal_assistant', systemManaged: true } }] }) },
    thread: { findFirst: async () => ({ id: randomUUID() }) },
    phoneCall: { updateMany: async () => ({ count: 0 }),
      findUnique: async () => ({ ...current, callerSubject: 'other-subject' }) } } as unknown as PrismaClient
  assert.equal(await assignRegisteredCallerAgent(prisma, current), null)
})

test('a verified caller without their selected-team PA home cannot receive another PA', async () => {
  const current = call(null)
  let writes = 0
  const prisma = { user: { findUnique: async () => ({ id: randomUUID(),
    organizationMembers: [{ id: randomUUID() }] }) },
    channel: { findUnique: async () => null }, phoneCall: { updateMany: async () => { writes += 1 } },
  } as unknown as PrismaClient
  assert.equal(await assignRegisteredCallerAgent(prisma, current), null)
  assert.equal(writes, 0)
})

test('an external caller keeps the number specialist without a Clients responder lookup', async () => {
  const current = { ...call(randomUUID()), callerSubject: null, proofState: 'unstarted' }
  let saved = current
  const prisma = { smsAllocation: { findFirst: async () => {
    throw new Error('unexpected allocation read')
  } }, phoneCall: {
    updateMany: async ({ data }: { data: { proofState: string } }) => {
      saved = { ...saved, proofState: data.proofState }
      return { count: 1 }
    }, findUnique: async () => saved,
  } } as unknown as PrismaClient
  assert.equal((await assignExternalCallerAgent(prisma, current))?.agentId, current.agentId)
  assert.equal(saved.proofState, 'external')
})

test('an unknown caller uses the same automatic agent as the SMS channel', async () => {
  const current = { ...call(null), callerSubject: null, proofState: 'unstarted' }
  const endpointId = randomUUID(), responderId = randomUUID()
  let saved = current
  const prisma = { smsAllocation: { findFirst: async ({ where }: {
    where: { id: string; endpoint: { teamId: string } }
  }) => {
    assert.equal(where.id, current.allocationId)
    assert.equal(where.endpoint.teamId, current.teamId)
    return { endpointId }
  } }, commsEndpointAgentAccess: { findFirst: async ({ where }: {
    where: { endpointId: string; mode: string }
  }) => {
    assert.equal(where.endpointId, endpointId)
    assert.equal(where.mode, 'auto')
    return { agentId: responderId }
  } }, phoneCall: {
    updateMany: async ({ data }: { data: { proofState: string; agentId: string } }) => {
      saved = { ...saved, ...data }
      return { count: 1 }
    }, findUnique: async () => saved,
  } } as unknown as PrismaClient
  const routed = await assignExternalCallerAgent(prisma, current)
  assert.equal(routed?.agentId, responderId)
  assert.equal(routed?.proofState, 'external')
  assert.equal(routed?.callerSubject, null)
})

test('an unknown caller with no automatic responder stays in Clients', async () => {
  const current = { ...call(null), callerSubject: null, proofState: 'unstarted' }
  let saved = current
  const prisma = { smsAllocation: { findFirst: async () => ({ endpointId: randomUUID() }) },
    commsEndpointAgentAccess: { findFirst: async () => null }, phoneCall: {
      updateMany: async ({ data }: { data: { proofState: string; agentId?: string } }) => {
        assert.equal(data.agentId, undefined)
        saved = { ...saved, ...data }
        return { count: 1 }
      }, findUnique: async () => saved,
    } } as unknown as PrismaClient
  const routed = await assignExternalCallerAgent(prisma, current)
  assert.equal(routed?.agentId, null)
  assert.equal(routed?.proofState, 'external')
})

test('a caller that gained a member identity cannot be downgraded to external', async () => {
  const current = { ...call(null), proofState: 'registered_caller_id' }
  const prisma = { phoneCall: { updateMany: async () => {
    throw new Error('unexpected write')
  } } } as unknown as PrismaClient
  assert.equal(await assignExternalCallerAgent(prisma, current), null)
})
