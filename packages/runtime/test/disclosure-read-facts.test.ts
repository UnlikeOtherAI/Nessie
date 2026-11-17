import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { canUserReadDisclosureBasis } from '../src/disclosure-access.js'
import { disclosureGrantAbsent, type DisclosureGrantAbsence } from '../src/disclosure-read-facts.js'

const subject = { agentId: 'agent', channelId: 'channel', messageId: 'message' }
const absence: DisclosureGrantAbsence = { organizationId: 'org', subjects: [subject], anyLiveGrant: false }
const input = { ...subject, organizationId: 'org', userId: 'reader', basis: [{ scopeType: 'user', scopeId: 'other' }],
  liveEntitlements: { kind: 'local' as const, organizationId: 'org', userId: 'reader' },
  readFacts: { organizationId: 'org', userId: 'reader', channelId: 'channel', owningTeamId: 'team',
    viewer: { kind: 'user' as const, userId: 'reader', teamId: 'team',
      scopes: [{ scopeType: 'channel', scopeId: 'channel' }] }, grantAbsence: async () => absence } }

test('a grouped ledger absence can only withhold, without resolving a grant per child', async () => {
  // The joined context supplied this exact reader/channel and both ledgers have no live candidates.
  const prisma = new Proxy({}, { get: (_target, key) => assert.fail(`unexpected repeat: ${String(key)}`) }) as PrismaClient
  assert.equal(await canUserReadDisclosureBasis(prisma, input), false)
})

test('grant absence is specific to the organization and exact message/run destination', () => {
  assert.equal(disclosureGrantAbsent(absence, input), true)
  for (const mismatch of [{ organizationId: 'elsewhere' }, { agentId: 'elsewhere' },
    { channelId: 'elsewhere' }, { messageId: null }]) {
    assert.equal(disclosureGrantAbsent(absence, { ...input, ...mismatch }), false)
  }
  assert.equal(disclosureGrantAbsent({ ...absence, anyLiveGrant: true }, input), false)
})

test('a live candidate retains all canonical grant checks and does not itself release material', async () => {
  let messageReads = 0
  let scopeReads = 0
  // Both canonical ledgers find no grant for this audience. A broad presence result is never authority.
  const prisma = { disclosureGrant: { findMany: async () => { messageReads++; return [] } },
    scopeDisclosureGrant: { findMany: async () => { scopeReads++; return [] } } } as unknown as PrismaClient
  assert.equal(await canUserReadDisclosureBasis(prisma, { ...input, readFacts: { ...input.readFacts,
    grantAbsence: async () => ({ ...absence, anyLiveGrant: true }) } }), false)
  assert.equal(messageReads, 1)
  assert.equal(scopeReads, 1)
})
