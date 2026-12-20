import { mcpOriginalAuthorityFixture } from './mcp-tool-authority-fixture.js'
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

test('membership of both teams cannot expose the unselected team with a current tool grant', () => {
  const ctx = run({ accessibleTeamIds: ['team-1', 'team-2'] })
  const grants = [{ agentId: 'agent-designer',
    config: { [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: 'fingerprint' }, state: 'allowed' }]
  assert.equal(exposed({ ctx, instance: { scopeType: 'team', scopeId: 'team-1' }, grants }), true)
  assert.equal(exposed({ ctx, instance: { scopeType: 'team', scopeId: 'team-2' }, grants }), false)
  assert.equal(exposed({ ctx: { ...ctx, teamId: 'team-2' },
    instance: { scopeType: 'team', scopeId: 'team-2' }, grants }), true)
})

test('selected team and live membership both select shared scopes, without narrowing to the ambient project', () => {
  const ctx = run({ teamId: 'team-1', projectId: 'channel-root',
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

test('scope discovery uses the owning team of the PA home instead of its system placement', async () => {
  const reads: string[] = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }),
      findFirst: async () => ({ id: 'member-1' }) },
    teamMember: { findMany: async () => { reads.push('team'); return [{ teamId: 'team-1' }] } },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => { reads.push('project'); return [{ projectId: 'project-1' }] } },
    channelMember: { findMany: async () => { reads.push('channel'); return [{ channelId: 'channel-1' }] } },
    mcpServerInstance: { findMany: async () => [] },
  }
  const actorContext = { actor: { actorType: 'user', actorId: CREATOR },
    tenant: { organizationId: 'org-1', teamId: 'system-team', projectId: 'channel-root' },
    actionContext: { effectiveUserId: CREATOR } }
  const scope = await loadMcpRunScopeContext(prisma as never, actorContext as never,
    { agentKind: 'personal_assistant', channelId: 'pa-system-channel', selectedTeamId: 'team-1' })
  assert.deepEqual(reads.sort(), ['channel', 'project', 'team'])
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'team', scopeId: 'team-1' },
    requiresExplicitGrant: false }), true)
  assert.equal(exposed({ ctx: scope, instance: { scopeType: 'team', scopeId: 'system-team' },
    requiresExplicitGrant: false }), false)
})

test('a guest of the team uses what is connected to their projects and nothing made for everybody', async () => {
  const person = (guest: boolean) => ({
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }),
      findFirst: async () => ({ id: 'member-1' }) },
    teamMember: { findMany: async () => [{ teamId: 'team-1' }] },
    guestSetup: { count: async () => (guest ? 1 : 0) },
    projectMember: { findMany: async () => [{ projectId: 'project-1' }] },
    channelMember: { findMany: async () => [{ channelId: 'channel-1' }] },
    mcpServerInstance: { findMany: async () => [{ id: 'audience-1' }] },
  })
  const scopeFor = (guest: boolean) => loadMcpRunScopeContext(person(guest) as never, {
    actor: { actorType: 'user', actorId: CREATOR }, tenant: { organizationId: 'org-1', teamId: 'team-1' },
    actionContext: { effectiveUserId: CREATOR },
  } as never, { agentKind: 'shared', channelId: 'channel-1', selectedTeamId: 'team-1' })
  const [guest, colleague] = await Promise.all([scopeFor(true), scopeFor(false)])
  for (const [scopeType, scopeId, guestToo] of [
    ['project', 'project-1', true], ['channel', 'channel-1', true], ['custom', 'audience-1', true],
    ['user', CREATOR, true], ['team', 'team-1', false], ['organization', 'org-1', false], ['system', 'org-1', false],
  ] as const) {
    // An admin allowing the agent the operation does not make it the guest's to ask for.
    const reach = { instance: { scopeType, scopeId }, requiresExplicitGrant: false, toolPolicy: { 'row-1': true } }
    assert.equal(exposed({ ...reach, ctx: colleague }), true, `${scopeType} for a colleague`)
    assert.equal(exposed({ ...reach, ctx: guest }), guestToo, `${scopeType} for a guest`)
  }
})

test('owner management does not confer unrelated team connector use', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
      findFirst: async () => ({ id: 'member-1' }) },
    teamMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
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
  const scope = await loadMcpRunScopeContext({
    channel: { findMany: async () => [{ id: 'channel-1' }] },
  } as never, {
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

test('an unattended agent in no active selected-team channel receives no organisation or system reach', async () => {
  const scope = await loadMcpRunScopeContext({
    channel: { findMany: async () => [] }, project: { findMany: async () => [{ id: 'project-1' }] },
  } as never, { actor: { actorType: 'agent', actorId: 'agent' },
    tenant: { organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' },
    actionContext: {} } as never,
  { agentKind: 'shared', channelId: 'missing-channel', selectedTeamId: 'team-1' })
  assert.equal(scope.authorizedOrganization, false)
  assert.deepEqual(scope.accessibleProjectIds, [])
  for (const scopeType of ['organization', 'system']) {
    assert.equal(exposed({ ctx: scope, instance: { scopeType, scopeId: 'org-1' }, requiresExplicitGrant: false }), false)
  }
})

// Scheduled work uses its original carried proof, never reconstructed local memberships.
const scheduledRunFor = async (answer: () => Promise<Response>) => {
  const fixture = await mcpOriginalAuthorityFixture(answer)
  return loadMcpRunScopeContext(fixture.prisma, fixture.actor,
    { agentKind: 'shared', channelId: 'channel-1' })
}

const reaches = (ctx: McpRunScopeContext, scopeType: string, scopeId: string) =>
  exposed({ ctx, instance: { scopeType, scopeId }, requiresExplicitGrant: false })

test('a team UOA no longer places the requester in loses its connector, whatever the local rows say', async () => {
  const scope = await scheduledRunFor(async () => new Response(JSON.stringify({
    org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'], team_roles: { 'uoa-team-a': 'member' } },
  }), { status: 200 }))

  assert.deepEqual(scope.accessibleTeamIds, ['team-a'])
  assert.equal(reaches(scope, 'team', 'team-a'), true)
  assert.equal(reaches(scope, 'team', 'team-x'), false)
  assert.equal(reaches(scope, 'organization', 'org-1'), true)
  assert.equal(reaches(scope, 'project', 'project-1'), true)
  assert.equal(exposed({ ctx: scope, instance: creatorConnection }), true)
})

test('live UOA membership of both teams stays confined to the selected run team', async () => {
  const scope = await scheduledRunFor(async () => new Response(JSON.stringify({
    org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a', 'uoa-team-x'], team_roles: { 'uoa-team-a': 'member', 'uoa-team-x': 'member' } },
  }), { status: 200 }))
  assert.deepEqual(scope.accessibleTeamIds, ['team-a'])
  assert.equal(reaches(scope, 'team', 'team-a'), true)
  assert.equal(reaches(scope, 'team', 'team-x'), false)
  assert.equal(exposed({ ctx: scope, instance: creatorConnection }), true)
})

test('revoked selected-team authority removes project and channel reach from stale local memberships', async () => {
  const scope = await scheduledRunFor(async () => new Response(JSON.stringify({
    org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-x'], team_roles: { 'uoa-team-x': 'member' } },
  }), { status: 200 }))
  assert.equal(reaches(scope, 'team', 'team-a'), false)
  assert.equal(reaches(scope, 'project', 'project-1'), false)
  assert.equal(reaches(scope, 'channel', 'channel-1'), false)
})

test('a UOA refusal or outage reaches no connector, not even the requester\'s own', async () => {
  for (const status of [403, 503]) {
    const scope = await scheduledRunFor(async () => new Response('no', { status }))

    assert.equal(scope.authorizedOrganization, false)
    assert.equal(reaches(scope, 'team', 'team-a'), false)
    assert.equal(reaches(scope, 'organization', 'org-1'), false)
    assert.equal(reaches(scope, 'channel', 'channel-1'), false)
    assert.equal(exposed({ ctx: scope, instance: creatorConnection }), false)
  }
})

test('a bound run cannot serialize or replace its original proof after withdrawal', async () => {
  const f = await mcpOriginalAuthorityFixture(async () => new Response(JSON.stringify({
    org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'], team_roles: { 'uoa-team-a': 'member' } } })))
  f.assertPrepared()
  const runtime = { agentKind: 'shared' as const, channelId: 'channel-1' }
  const initial = await loadMcpRunScopeContext(f.prisma, f.actor, runtime)
  assert.equal(exposed({ ctx: initial, instance: creatorConnection }), true)
  const missing = await loadMcpRunScopeContext(f.prisma, f.original, runtime)
  assert.equal(missing.authorizedOrganization, false)
  const serialized = await loadMcpRunScopeContext(f.prisma, JSON.parse(JSON.stringify(f.actor)), runtime)
  assert.equal(serialized.authorizedOrganization, false)
  f.revoke()
  const withdrawn = await loadMcpRunScopeContext(f.prisma, f.actor, runtime)
  assert.equal(exposed({ ctx: withdrawn, instance: creatorConnection }), false)
})
