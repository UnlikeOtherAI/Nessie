import assert from 'node:assert/strict'
import test from 'node:test'
import { MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY } from '../src/mcp-tool-grant-fingerprint.js'

import {
  loadMcpRunScopeContext,
  isMcpRegistryRowExposed,
  type McpRunScopeContext,
} from '../src/mcp-tool-access.js'

const CREATOR = 'user-creator'
const COLLEAGUE = 'user-colleague'

const run = (overrides: Partial<McpRunScopeContext> = {}): McpRunScopeContext => ({
  agentKind: 'shared',
  channelId: 'channel-1',
  effectiveUserId: CREATOR,
  isPersonalAssistantPresence: false,
  projectId: 'project-1',
  teamId: 'team-1',
  accessibleTeamIds: ['team-1'],
  accessibleProjectIds: ['project-1'],
  accessibleChannelIds: ['channel-1'],
  ...overrides,
})

const exposed = (input: {
  ctx: McpRunScopeContext
  instance: { scopeType: string; scopeId: string }
  toolPolicy?: Record<string, boolean> | null
  requiresExplicitGrant?: boolean
  grants?: Array<{ agentId: string | null; config: unknown; state: string }>
}): boolean =>
  isMcpRegistryRowExposed(
    input.toolPolicy ?? null,
    'row-1',
    input.instance,
    input.ctx,
    { requiresExplicitGrant: input.requiresExplicitGrant ?? true },
    input.grants ?? [],
    'agent-designer',
    'fingerprint',
  )

const creatorConnection = { scopeId: CREATOR, scopeType: 'user' }

test('a shared agent uses the connection of the person it is talking to, without a grant', () => {
  assert.equal(exposed({ ctx: run(), instance: creatorConnection }), true)
})

test('the personal assistant uses its person\'s connection outside a presence session too', () => {
  assert.equal(
    exposed({ ctx: run({ agentKind: 'personal_assistant' }), instance: creatorConnection }),
    true,
  )
})

test('an explicit per-tool deny still withholds the person\'s own connection', () => {
  assert.equal(
    exposed({ ctx: run(), instance: creatorConnection, toolPolicy: { 'row-1': false } }),
    false,
  )
})

test('a colleague talking to the same agent never reaches the creator\'s connection', () => {
  assert.equal(
    exposed({
      ctx: run({ effectiveUserId: COLLEAGUE }),
      grants: [{ agentId: 'agent-designer', config: {}, state: 'allowed' }],
      instance: creatorConnection,
      toolPolicy: { 'row-1': true },
    }),
    false,
  )
})

test('a shared team connection still needs its per-agent grant', () => {
  assert.equal(
    exposed({ ctx: run(), instance: { scopeId: 'team-1', scopeType: 'team' },
      requiresExplicitGrant: true }),
    false,
  )
})

test('non-explicit shared connections are on within scope unless explicitly denied', () => {
  for (const instance of [
    { scopeId: 'org-1', scopeType: 'organization' },
    { scopeId: 'team-1', scopeType: 'team' },
    { scopeId: 'project-1', scopeType: 'project' },
    { scopeId: 'channel-1', scopeType: 'channel' },
  ]) {
    assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: false }), true)
    assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: false,
      toolPolicy: { 'row-1': false } }), false)
  }
})

test('protected shared connections require a current allowed descriptor grant', () => {
  const instance = { scopeId: 'team-1', scopeType: 'team' }
  const grant = (fingerprint: string, state = 'allowed') => [{ agentId: 'agent-designer',
    config: { [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: fingerprint }, state }]
  assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: true,
    grants: grant('fingerprint') }), true)
  assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: true,
    grants: grant('previous-fingerprint') }), false)
  assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: true,
    grants: grant('fingerprint', 'denied') }), false)
  assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: true,
    grants: grant('fingerprint'), toolPolicy: { 'row-1': false } }), false)
})

test('out-of-scope connections stay unavailable even with current grants', () => {
  const grant = [{ agentId: 'agent-designer',
    config: { [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: 'fingerprint' }, state: 'allowed' }]
  for (const instance of [
    { scopeId: 'another-user', scopeType: 'user' },
    { scopeId: 'another-team', scopeType: 'team' },
    { scopeId: 'another-project', scopeType: 'project' },
    { scopeId: 'another-channel', scopeType: 'channel' },
  ]) {
    assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: false, grants: grant }), false)
    assert.equal(exposed({ ctx: run(), instance, requiresExplicitGrant: true, grants: grant }), false)
  }
})

test('requester membership, not ambient session team and project, selects shared scopes', () => {
  const ctx = run({ teamId: 'system-pa-team', projectId: 'channel-root',
    accessibleTeamIds: ['team-1'], accessibleProjectIds: ['project-1'],
    accessibleChannelIds: ['channel-1'] })
  assert.equal(exposed({ ctx, instance: { scopeType: 'team', scopeId: 'team-1' },
    requiresExplicitGrant: false }), true)
  assert.equal(exposed({ ctx, instance: { scopeType: 'project', scopeId: 'project-1' },
    requiresExplicitGrant: false }), true)
  assert.equal(exposed({ ctx, instance: { scopeType: 'team', scopeId: 'system-pa-team' },
    requiresExplicitGrant: false }), false)
})

test('a revoked organization membership removes even a previously connected user app', () => {
  assert.equal(exposed({ ctx: run({ authorizedOrganization: false }),
    instance: creatorConnection }), false)
})

test('scope discovery reads the requester memberships and ignores the PA system placement', async () => {
  const reads: string[] = []
  const prisma = {
    organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }) },
    teamMember: { findMany: async () => { reads.push('team'); return [{ teamId: 'team-1' }] } },
    projectMember: { findMany: async () => { reads.push('project'); return [{ projectId: 'project-1' }] } },
    channelMember: { findMany: async () => { reads.push('channel'); return [{ channelId: 'channel-1' }] } },
  }
  const actorContext = { actor: { actorType: 'user', actorId: CREATOR },
    tenant: { organizationId: 'org-1', teamId: 'system-team', projectId: 'channel-root' },
    actionContext: { effectiveUserId: CREATOR } }
  const scope = await loadMcpRunScopeContext(prisma as never, actorContext as never,
    { agentKind: 'personal_assistant', channelId: 'pa-system-channel' })
  assert.deepEqual(reads.sort(), ['channel', 'project', 'team'])
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'team', scopeId: 'team-1' },
    requiresExplicitGrant: false }), true)
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'team', scopeId: 'system-team' },
    requiresExplicitGrant: false }), false)
})

test('owner management does not confer unrelated team connector use', async () => {
  const prisma = {
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }) },
    teamMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    channelMember: { findMany: async () => [] },
  }
  const scope = await loadMcpRunScopeContext(prisma as never, {
    actor: { actorType: 'user', actorId: CREATOR }, tenant: { organizationId: 'org-1' },
    actionContext: { effectiveUserId: CREATOR },
  } as never, { agentKind: 'personal_assistant', channelId: 'pa-system-channel' })
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'team', scopeId: 'other-team' },
    requiresExplicitGrant: false }), false)
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'organization', scopeId: 'org-1' },
    requiresExplicitGrant: false }), true)
})

test('unattended agent uses its bound room scope but no unrelated private scopes', async () => {
  const scope = await loadMcpRunScopeContext({} as never, {
    actor: { actorType: 'agent', actorId: 'agent-1' }, tenant: { organizationId: 'org-1',
      teamId: 'ambient-team' }, actionContext: { effectiveUserId: null },
  } as never, { agentKind: 'shared', channelId: 'channel-1' })
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'organization', scopeId: 'org-1' },
    requiresExplicitGrant: false }), true)
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'team', scopeId: 'ambient-team' },
    requiresExplicitGrant: false }), true)
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'team', scopeId: 'other-team' },
    requiresExplicitGrant: false }), false)
})
