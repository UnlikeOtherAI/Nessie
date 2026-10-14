import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { readClientsEmailTriggerSources } from '../src/email-trigger-sources.js'
import { mergeTriggerConfigPreservingIdentity, stripServerOwnedTriggerConfig } from '../src/trigger-config-identity.js'

test('the Clients source projection uses the selected team and canonical role reader, never fake triggers', async () => {
  const viewer = { organizationId: 'org', teamId: 'selected', userId: 'person', isManager: true }
  const prisma = { agent: { findFirst: async () => ({ id: 'agent' }) },
    commsEndpointAgentAccess: { findMany: async ({ where }: { where: {
      organizationId: string; mode: { in: string[] }; endpoint: { teamId: string; provider: string } } }) => {
      assert.equal(where.organizationId, viewer.organizationId)
      assert.equal(where.endpoint.teamId, viewer.teamId)
      assert.equal(where.endpoint.provider, 'email')
      assert.deepEqual(where.mode.in, ['draft', 'auto'])
      return [{ mode: 'draft', endpoint: { id: 'endpoint', mailboxConnectionId: 'account', label: 'Support', status: 'active' } }]
    } } } as unknown as PrismaClient
  const sources = await readClientsEmailTriggerSources(prisma, viewer, 'agent', async (_db, endpoint, user) => {
    assert.equal(endpoint, 'endpoint'); assert.equal(user, viewer.userId)
    return 'allowed'
  })
  assert.deepEqual(sources, [{ source: 'clients_email', endpointId: 'endpoint', agentId: 'agent',
    accountId: 'account', label: 'Support', mode: 'draft', status: 'active', settingsUrl: '/comms/accounts/endpoint' }])
  assert.equal(Object.hasOwn(sources[0]!, 'triggerId'), false)
  assert.deepEqual(await readClientsEmailTriggerSources(prisma, viewer, 'agent', async () => 'denied'), [])
  await assert.rejects(readClientsEmailTriggerSources(prisma, viewer, 'agent', async () => 'unavailable'),
    /could not be checked/, 'an upstream outage cannot paint an empty automatic-source list')
})

test('generic trigger writes cannot mint or replace the canonical email source or reply preference', () => {
  const source = { version: 1, account: { kind: 'mailbox', id: 'original' } }
  assert.deepEqual(stripServerOwnedTriggerConfig({ emailSource: source, emailReplyBehavior: 'automatic', prompt: 'Read' }),
    { prompt: 'Read' })
  assert.deepEqual(mergeTriggerConfigPreservingIdentity({ emailSource: source, emailReplyBehavior: 'review', prompt: 'Old' },
    { emailSource: { approved: true }, emailReplyBehavior: 'automatic', prompt: 'New' }),
  { emailSource: source, emailReplyBehavior: 'review', prompt: 'New' })
})
