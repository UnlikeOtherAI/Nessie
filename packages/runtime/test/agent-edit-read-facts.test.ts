import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { resolveAgentEditAuthority, type AgentEditReadFacts } from '../src/agent-edit-authority.js'

const actor = { organizationId: 'org', userId: 'reader', teamId: 'team' }
const agent = { id: 'agent', organizationId: 'org', ownerUserId: 'reader', systemManaged: false, visibility: 'team' }
const live = { kind: 'local' as const, organizationId: 'org', userId: 'reader' }
const facts: AgentEditReadFacts = { ...actor, agentId: 'agent', uoaMembershipVerified: false,
  accessible: true, localMembership: { role: 'owner', deactivatedAt: null } }

test('read standing reuses exact facts and rereads any mismatched scope', async () => {
  let reads = 0
  const prisma = { organizationMember: { findUnique: async () => { reads++; return null } } } as unknown as PrismaClient
  assert.equal((await resolveAgentEditAuthority(prisma, { ...actor, readFacts: facts }, agent, live)).canEdit, true)
  assert.equal(reads, 0)
  for (const change of [{ organizationId: 'other' }, { userId: 'other' }, { teamId: 'other' },
    { agentId: 'other' }, { uoaMembershipVerified: true }]) {
    assert.equal((await resolveAgentEditAuthority(prisma,
      { ...actor, readFacts: { ...facts, ...change } }, agent, live)).canEdit, false)
  }
  assert.equal(reads, 5)
})

test('a sourceActor path cannot turn read facts into mutation authority', async () => {
  const id = '74000000-0000-4000-8000-000000000042'
  const sourceActor = AuthorizedActionContextSchema.parse({ actor: { actorId: id, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'no-mutation-receipt' } })
  const scope = { organizationId: id, userId: id, teamId: id }
  const result = await resolveAgentEditAuthority({} as PrismaClient, { ...scope, sourceActor,
    readFacts: { ...facts, ...scope } }, { ...agent, organizationId: id, ownerUserId: id },
  { kind: 'local', organizationId: id, userId: id })
  assert.equal(result.canEdit, false)
  assert.equal(result.refusal?.code, 'AGENT_EDIT_MEMBERSHIP_INACTIVE')
})

test('an active local principal with no role keeps the existing owner edit verdict', async () => {
  const prisma = new Proxy({}, { get: () => assert.fail('membership was already read') }) as PrismaClient
  const result = await resolveAgentEditAuthority(prisma, { ...actor,
    readFacts: { ...facts, localMembership: { role: null, deactivatedAt: null } } }, agent, live)
  assert.equal(result.canEdit, true)
  assert.equal(result.isOrgAdmin, false)
})
