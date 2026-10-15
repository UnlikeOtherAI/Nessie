import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CHANNEL_DECISION_POLICY } from '@nessie/schemas'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runChannelFindTool, runChannelListTool } from './channels.js'
import { recordVisibleAgentRead } from './message-search-basis.js'

/**
 * The delegated reads the Agent Designer uses resolve content as the PERSON —
 * through their own memberships and their own agent entitlement — so each
 * content read owes the disclosure sink the scopes it read through. These assert
 * the stamps land where content was read, because an unfed sink does not fail
 * loudly: an empty basis means unrestricted. A private room's name is its
 * members' alone, so a directory read stamps it; a DM named by its label alone
 * deliberately does not — stamping every DM a list returned shut the project
 * write gate for the rest of the run.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'

const CHANNELS = [
  {
    archivedAt: null,
    id: 'channel-public',
    label: 'General',
    slug: 'general',
    project: { id: 'project-acme', name: 'Acme', channelRoot: false },
    team: { name: 'Core', project: { name: 'Legacy anchor' } },
    topic: null,
    type: 'standard',
    visibility: 'public',
  },
  {
    archivedAt: null,
    id: 'channel-private',
    label: 'Founders',
    slug: 'founders',
    project: { id: 'project-acme', name: 'Acme', channelRoot: false },
    team: { name: 'Core', project: { name: 'Legacy anchor' } },
    topic: null,
    type: 'standard',
    visibility: 'private',
  },
  {
    archivedAt: null,
    id: 'dm-assistant',
    label: 'Agent Designer',
    slug: null,
    project: { id: 'project-acme', name: 'Acme', channelRoot: false },
    team: { name: 'Core', project: { name: 'Legacy anchor' } },
    topic: null,
    type: 'dm',
    visibility: 'private',
  },
  {
    archivedAt: null,
    id: 'dm-with-topic',
    label: 'Founders DM',
    slug: null,
    project: { id: 'project-acme', name: 'Acme', channelRoot: false },
    team: { name: 'Core', project: { name: 'Legacy anchor' } },
    // Free text its members wrote: printing it is a content read.
    topic: 'Acquisition talks',
    type: 'dm',
    visibility: 'private',
  },
]

const buildContext = () => {
  const consumedSources = createConsumedSourceSink()
  const context = {
    actorContext: {
      actionContext: { effectiveUserId: USER },
      actor: { actorId: USER, actorType: 'user', roles: ['member'] },
      tenant: {},
    },
    agentId: 'agent-1',
    agentKind: 'shared',
    channel: { id: 'home-dm', organizationId: ORG, systemChannelType: 'system_agent' },
    consumedSources,
    prisma: {
      channel: { findMany: async () => CHANNELS },
      organizationMember: {
        findUnique: async () => ({ deactivatedAt: null, role: 'member' }),
      },
    },
  } as unknown as BuiltinToolRuntimeContext
  return { consumedSources, context }
}

test('channel_list stamps the private rooms it lists, and a DM only when it prints its topic', async () => {
  const { consumedSources, context } = buildContext()
  const result = await runChannelListTool(context, {})

  assert.match(result.outputPreview ?? '', /Founders/)
  assert.match(result.outputPreview ?? '', /Agent Designer/)
  assert.match(result.outputPreview ?? '', /topic="Acquisition talks"/)
  assert.deepEqual(consumedSources.list(), [
    { scopeId: 'channel-private', scopeType: 'channel' },
    { scopeId: 'dm-with-topic', scopeType: 'channel' },
  ])
  assert.deepEqual(consumedSources.privateConversationSources(), [])
})

test('channel_find stamps a private room it resolves, never a DM it names', async () => {
  const { consumedSources, context } = buildContext()
  const result = await runChannelFindTool(context, { query: 'founders' })

  assert.match(result.outputPreview ?? '', /channelId=channel-private/)
  // The finder prints no topic, so even that DM is a name alone here.
  assert.doesNotMatch(result.outputPreview ?? '', /Acquisition talks/)
  assert.deepEqual(consumedSources.list(), [
    { scopeId: 'channel-private', scopeType: 'channel' },
  ])
})

test('a channel-specific policy read includes current enum options and participant principals', async () => {
  const { consumedSources, context } = buildContext()
  const channelId = '33333333-3333-4333-8333-333333333333'
  const participants = [{ agentId: '44444444-4444-4444-8444-444444444444', principalUserId: USER }]
  context.prisma = {
    channel: { findMany: async (query: { where: { id: string } }) => {
      assert.equal(query.where.id, channelId)
      return [{ ...CHANNELS[1], id: channelId, decisionPolicy: DEFAULT_CHANNEL_DECISION_POLICY,
        agentBindings: participants }]
    } },
  } as unknown as BuiltinToolRuntimeContext['prisma']
  const result = await runChannelListTool(context, { channelId })
  assert.ok(result.outputPreview?.includes(JSON.stringify(DEFAULT_CHANNEL_DECISION_POLICY)))
  assert.ok(result.outputPreview?.includes(JSON.stringify(participants)))
  assert.deepEqual(consumedSources.list(), [{ scopeId: channelId, scopeType: 'channel' }])
})

test('agent_list stamps private agents only, never team-visible ones', () => {
  const consumedSources = createConsumedSourceSink()
  recordVisibleAgentRead({ consumedSources }, [
    { id: 'agent-private', visibility: 'private' },
    { id: 'agent-team', visibility: 'team' },
  ])

  // A team-visible agent is deliberately NOT stamped `agent:<id>`: an org
  // owner's list is wider than the shared visibility predicate that scope
  // denotes, so stamping would withhold the reply from the person who asked.
  assert.deepEqual(consumedSources.list(), [
    { scopeId: 'agent-private', scopeType: 'agent' },
  ])
})
