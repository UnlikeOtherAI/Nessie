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
test('shared mailbox routing can select only the existing responder, not another agent with generic mail tools', async () => {
  const prisma = { agent: { findFirst: async () => ({ agentKind: 'shared', visibility: 'team',
    ownerUserId: null, systemSlug: null, toolPolicy: {} }) }, commsEndpoint: { findFirst: async () => ({ id: 'endpoint' }) },
  commsEndpointAgentAccess: { findFirst: async () => ({ agentId: 'existing', mode: 'draft', grantedByUserId: 'manager' }) },
  } as unknown as PrismaClient
  assert.equal(await mailAutomationAgentAuthorized(prisma, { ...input, source: 'mailbox' }), false)
})
