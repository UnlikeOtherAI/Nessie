import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY } from '../src/mcp-tool-grant-fingerprint.js'

import {
  loadMcpRunScopeContext,
  isMcpRegistryRowExposed,
  type McpRunScopeContext,
} from '../src/mcp-tool-access.js'
import { resolveMcpUserAccess } from '../src/mcp-instances.js'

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
    organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }),
      findFirst: async () => ({ id: 'member-1' }) },
    teamMember: { findMany: async () => { reads.push('team'); return [{ teamId: 'team-1' }] } },
    projectMember: { findMany: async () => { reads.push('project'); return [{ projectId: 'project-1' }] } },
    channelMember: { findMany: async () => { reads.push('channel'); return [{ channelId: 'channel-1' }] } },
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

test('owner management does not confer unrelated team connector use', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
      findFirst: async () => ({ id: 'member-1' }) },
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

// A UOA-bound organisation whose local rows still place the requester in a
// team UOA has since removed them from, as they stand until the person's next
// session rotation reconciles them.
const uoaSettings = {
  authBaseUrl: 'https://uoa.example.test',
  clientSecret: 'secret',
  configUrl: 'https://nessie.example.test/config',
  kid: 'kid-1',
  privateKeyPem: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs1' }).toString(),
  sourceDomain: 'nessie.example.test',
}
const uoaIdentity = { organizationId: 'uoa-org', subject: 'subject-1', teamId: 'uoa-team-a', tokenVersion: 4 }
const LOCAL_TEAM_BY_UOA_TEAM: Record<string, string> = { 'uoa-team-a': 'team-a', 'uoa-team-x': 'team-x' }

const uoaBoundPrisma = () => ({
  organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
  organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }) },
  productAccountLink: { findUnique: async () => ({
    status: 'linked', uoaSub: 'subject-1', uoaTokenVersion: 4,
  }) },
  // The UOA-listed teams arm of the live read; no organisation-wide team is seeded.
  team: { findMany: async ({ where }: { where: { externalTeamId: { in: string[] } } }) =>
    where.externalTeamId.in.flatMap((id) =>
      LOCAL_TEAM_BY_UOA_TEAM[id] ? [{ id: LOCAL_TEAM_BY_UOA_TEAM[id] }] : []) },
  teamMember: { findMany: async () => [{ teamId: 'team-a' }, { teamId: 'team-x' }] },
  projectMember: { findMany: async () => [{ projectId: 'project-1' }] },
  channelMember: { findMany: async () => [{ channelId: 'channel-1' }] },
})

const scheduledRunFor = (answer: () => Promise<Response>) => loadMcpRunScopeContext(
  uoaBoundPrisma() as never,
  { actor: { actorType: 'agent', actorId: 'agent-1' }, tenant: { organizationId: 'org-1', teamId: 'team-a' },
    actionContext: { effectiveUserId: CREATOR, uoaIdentity } } as never,
  { agentKind: 'shared', channelId: 'channel-1' },
  { fetchImpl: answer as never, resolveHost: async () => ['8.8.8.8'] as never, settings: uoaSettings },
)

const reaches = (ctx: McpRunScopeContext, scopeType: string, scopeId: string) =>
  exposed({ ctx, instance: { scopeType, scopeId }, requiresExplicitGrant: false })

test('a team UOA no longer places the requester in loses its connector, whatever the local rows say', async () => {
  const scope = await scheduledRunFor(async () => new Response(JSON.stringify({
    org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] },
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
    org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a', 'uoa-team-x'] },
  }), { status: 200 }))
  assert.deepEqual(scope.accessibleTeamIds, ['team-a'])
  assert.equal(reaches(scope, 'team', 'team-a'), true)
  assert.equal(reaches(scope, 'team', 'team-x'), false)
  assert.equal(exposed({ ctx: scope, instance: creatorConnection }), true)
})

test('a bound owner cannot reach a selected team after UOA removes that team', async () => {
  const access = await resolveMcpUserAccess(uoaBoundPrisma() as never, 'org-1', CREATOR, 'team-x',
    uoaIdentity, { settings: uoaSettings, fetchImpl: (async () => new Response(JSON.stringify({
      org: { org_id: 'uoa-org', org_role: 'owner', teams: ['uoa-team-a'] },
    }), { status: 200 })), resolveHost: async () => ['8.8.8.8'] as never })
  assert.equal(access.role, 'owner')
  assert.deepEqual(access.teamIds, [])
  assert.deepEqual(access.projectIds, [])
  assert.deepEqual(access.channelIds, [])
  assert.equal(access.organizationAuthorized, false)
})

test('revoked selected-team authority removes project and channel reach from stale local memberships', async () => {
  const scope = await scheduledRunFor(async () => new Response(JSON.stringify({
    org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-x'] },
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
