import assert from 'node:assert/strict'
import test from 'node:test'
import { canUserReadRunBasis, type RunDisclosurePrisma } from '../src/run-disclosure.js'

const recent = () => new Date(Date.now() - 60_000)
const old = () => new Date(Date.now() - 30 * 24 * 60 * 60_000)
const read = async (createdAt: Date, triggerCreatedAt: Date | null, organizationId = 'company') => {
  const prisma = {
    // Missing authority must use the conservative window without making a network call.
    organization: { findUnique: async () => null },
    runBasisScope: { findMany: async () => [] },
    run: { findUnique: async () => ({ agentId: 'agent', createdAt,
      triggerMessage: triggerCreatedAt ? { createdAt: triggerCreatedAt } : null,
      thread: { channelId: 'channel', channel: { organizationId } } }) },
  } as unknown as RunDisclosurePrisma
  return canUserReadRunBasis(prisma, { organizationId: 'company', runId: 'run',
    userId: 'person', uoaIdentity: undefined })
}

test('basis-free copied run material still checks both its run and actual trigger source dates', async () => {
  assert.equal(await read(recent(), recent()), true)
  assert.equal(await read(old(), recent()), false)
  assert.equal(await read(recent(), old()), false)
  assert.equal(await read(recent(), null), true)
  assert.equal(await read(recent(), recent(), 'other-company'), false)
})
