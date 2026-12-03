import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { EmailTriggerAuthority } from '../src/email-trigger-authority.js'
import { emailTriggerIncomingActions, readClientsEmailTriggerSources } from '../src/email-trigger-sources.js'
import { mergeTriggerConfigPreservingIdentity, stripServerOwnedTriggerConfig } from '../src/trigger-config-identity.js'

test('the Clients source projection uses the selected team and canonical role reader, never fake triggers', async () => {
  const viewer = { organizationId: 'org', teamId: '10000000-0000-4000-8000-000000000001', userId: 'person', isManager: true }
  const actor = {} as AuthorizedActionContext
  const authority = { viewer: async () => viewer, decision: async () => ({ status: 'allowed' as const,
    entitlements: { kind: 'local' as const, organizationId: viewer.organizationId, userId: viewer.userId } }) } satisfies EmailTriggerAuthority
  let settings: unknown = {}
  let managedTriggers: Array<{ id: string; managedSourceKey: string }> = []
  const prisma = { agent: { findFirst: async () => ({ id: 'agent' }) },
    agentTrigger: { findMany: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { agentId: 'agent', managedSourceKey: { in: ['clients.reply:access'] } })
      return managedTriggers
    } },
    commsEndpointAgentAccess: { findMany: async ({ where }: { where: {
      organizationId: string; mode: { in: string[] }; endpoint: { teamId: string; provider: string } } }) => {
      assert.equal(where.organizationId, viewer.organizationId)
      assert.equal(where.endpoint.teamId, viewer.teamId)
      assert.equal(where.endpoint.provider, 'email')
      assert.deepEqual(where.mode.in, ['draft', 'auto'])
      return [{ id: 'access', mode: 'draft', endpoint: { id: 'endpoint',
        mailboxConnectionId: 'account', label: 'Support', status: 'active',
        mailboxConnection: { mailAutomationSettings: settings } } }]
    } } } as unknown as PrismaClient
  const sources = await readClientsEmailTriggerSources(prisma, viewer, 'agent', actor, authority, async (_db, endpoint, user) => {
    assert.equal(endpoint, 'endpoint'); assert.equal(user, viewer.userId)
    return 'allowed'
  })
  assert.deepEqual(sources, [{ source: 'clients_email', endpointId: 'endpoint', agentId: 'agent',
    accountId: 'account', label: 'Support', mode: 'draft', status: 'active', receivesInbox: true, settingsUrl: '/comms/accounts/endpoint' }])
  const reader = '10000000-0000-4000-8000-000000000002'
  settings = { version: 1, teams: { [viewer.teamId]: { defaultAction: reader, folderActions: {},
    routingTriggerIds: { [reader]: '10000000-0000-4000-8000-000000000003' } } } }
  const blocked = await readClientsEmailTriggerSources(prisma, viewer, 'agent', actor, authority, async () => 'allowed')
  assert.equal(blocked[0]?.receivesInbox, false, 'a configured Clients role does not claim the generic reader’s arrivals')
  settings = { version: 1, teams: { [viewer.teamId]: { defaultAction: reader, folderActions: { INBOX: 'none' },
    routingTriggerIds: {} } } }
  const separate = await readClientsEmailTriggerSources(prisma, viewer, 'agent', actor, authority, async () => 'allowed')
  assert.equal(separate[0]?.receivesInbox, true, 'No action for the generic reader retains separate Clients intake')
  assert.equal(Object.hasOwn(sources[0]!, 'triggerId'), false)
  managedTriggers = [{ id: 'trigger', managedSourceKey: 'clients.reply:access' }]
  const managed = await readClientsEmailTriggerSources(prisma, viewer, 'agent', actor, authority, async () => 'allowed')
  assert.equal(managed[0]?.triggerId, 'trigger')
  assert.deepEqual(await readClientsEmailTriggerSources(prisma, viewer, 'agent', actor, authority, async () => 'denied'), [])
  await assert.rejects(readClientsEmailTriggerSources(prisma, viewer, 'agent', actor, authority, async () => 'unavailable'),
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

test('the builder projects secondary readers and honors an explicit Graph Inbox action', () => {
  const teamId = '10000000-0000-4000-8000-000000000001'
  const first = '10000000-0000-4000-8000-000000000002'
  const second = '10000000-0000-4000-8000-000000000003'
  const settings = { defaultAction: 'none', inboxFolderId: 'graph-folder', folderActions: { INBOX: 'none' },
    inboxAgentIds: [first, second], routingTriggerIds: { [second]: '10000000-0000-4000-8000-000000000004' } }
  const stored = { version: 1, teams: { [teamId]: settings } }
  const incoming = emailTriggerIncomingActions(stored, teamId)
  assert.deepEqual(incoming.inboxReaderAgentIds, [first, second])
  assert.equal(incoming.inboxReaderHasTrigger, true)
  assert.equal(incoming.inboxFolderId, 'graph-folder')
  const overridden = { ...settings, folderActions: { 'graph-folder': 'none' } }
  assert.deepEqual(emailTriggerIncomingActions({ version: 1, teams: { [teamId]: overridden } }, teamId)
    .inboxReaderAgentIds, [])
  const legacy = { ...overridden, inboxFolderId: undefined }
  assert.deepEqual(emailTriggerIncomingActions({ version: 1, teams: { [teamId]: legacy } }, teamId, 'graph-folder')
    .inboxReaderAgentIds, [])
})
