import assert from 'node:assert/strict'
import test from 'node:test'
import { MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY } from '../src/mcp-tool-grant-fingerprint.js'
import { TeamScopeError } from '@nessie/db'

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

test('the same-Team requester entitlement narrows individual product scopes', () => {
  const ctx = run({ projectId: 'channel-root',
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

// Authority and UOA retirement positives live in the actual restricted
// mcp-credential-recovery proof. Membership-shaped fakes cannot mint a source.
test('local membership-shaped objects cannot create an executable MCP scope', async () => {
  let reads = 0
  const prisma = new Proxy({}, { get: () => { reads += 1; throw new Error('No content read is admitted.') } })
  const actor = { actor: { actorType: 'user', actorId: CREATOR },
    tenant: { organizationId: 'org-1', teamId: 'team-1' }, actionContext: { effectiveUserId: CREATOR } }
  await assert.rejects(loadMcpRunScopeContext(prisma as never, actor as never,
    { agentKind: 'personal_assistant', channelId: 'channel-1' }, Object.freeze({}) as never), TeamScopeError)
  assert.equal(reads, 0)
})

test('an unattended actor tuple cannot substitute for an original executable source', async () => {
  await assert.rejects(loadMcpRunScopeContext({} as never, {
    actor: { actorType: 'agent', actorId: 'agent-1' }, tenant: { organizationId: 'org-1', teamId: 'team-1' },
    actionContext: { effectiveUserId: null },
  } as never, { agentKind: 'shared', channelId: 'channel-1' }, {} as never), TeamScopeError)
})
