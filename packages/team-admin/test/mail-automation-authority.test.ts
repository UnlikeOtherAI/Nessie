import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { mailAutomationAgentAuthorized } from '../src/mail-automation-authority.js'
const input = { accountId: 'account', organizationId: 'org', teamId: 'team', ownerUserId: 'owner', agentId: 'agent' }
test('Gmail policy alone never delegates a private human identity to shared agents', async () => {
  let accountRead = false
  const prisma = { agent: { findFirst: async () => ({ agentKind: 'shared', visibility: 'team',
    ownerUserId: null, systemSlug: null, toolPolicy: {} }) },
  commsConnection: { findFirst: async () => { accountRead = true; return {} } } } as unknown as PrismaClient
  assert.equal(await mailAutomationAgentAuthorized(prisma, { ...input, source: 'provider' }), false)
  assert.equal(accountRead, false)
})
test('private routes refuse an agent owned by another person before touching credentials or grants', async () => {
  const prisma = { agent: { findFirst: async () => ({ agentKind: 'shared', visibility: 'private',
    ownerUserId: 'another', systemSlug: null, toolPolicy: {} }) } } as unknown as PrismaClient
  assert.equal(await mailAutomationAgentAuthorized(prisma, { ...input, source: 'mailbox' }), false)
})
test('shared routing uses mailbox grants and read tools, even when another agent is the Clients responder', async () => {
  let granted = true
  let tools = true
  const prisma = { agent: { findFirst: async () => ({ agentKind: 'shared', visibility: 'team',
    ownerUserId: null, systemSlug: null, systemManaged: false, toolPolicy: tools ? { mailbox_read: true } : {} }) },
    mailboxConnection: { findMany: async (query: { where: { agentAccess: { some: { agentId: string } } } }) => {
      assert.equal(query.where.agentAccess.some.agentId, input.agentId)
      return granted ? [{ id: input.accountId, ownerUserId: null, teamId: input.teamId }] : []
    } },
    commsEndpoint: { findFirst: async () => { throw new Error('Clients responder grants cannot authorize mailbox routing') } },
  } as unknown as PrismaClient
  assert.equal(await mailAutomationAgentAuthorized(prisma, { ...input, source: 'mailbox' }), true)
  granted = false
  assert.equal(await mailAutomationAgentAuthorized(prisma, { ...input, source: 'mailbox' }), false)
  granted = true; tools = false
  assert.equal(await mailAutomationAgentAuthorized(prisma, { ...input, source: 'mailbox' }), false)
})
