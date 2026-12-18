import assert from 'node:assert/strict'
import test from 'node:test'

import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { prepareLocalFixtureActor } from './local-human-authority.fixture.js'
import { buildMcpToolset } from './mcp-toolset.js'
import {
  currentAllowedGrantFor,
  makeMcpPrisma,
  mcpActorContext,
  type RowSeed,
} from './mcp-toolset-fixtures.js'
import { mcpCatalogOperations } from './tool-catalog-adapter.js'
import { runConnectorInstallTool, runConnectorListTool } from './pa-tools/connectors.js'

test('buildMcpToolset and mcpCatalogOperations expose and disambiguate unlimited same-scope instances', async () => {
  const base: Omit<RowSeed, 'id' | 'accountLabel'> = {
    catalogEntryId: 'catalog-github',
    catalogName: 'GitHub',
    catalogVisibility: 'public',
    scopeType: 'team',
    scopeId: 'team-1',
    toolName: 'list_issues',
    authMethod: 'none',
    authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: 'https://api.githubcopilot.com/mcp' },
  }
  const seeds: RowSeed[] = [
    { ...base, id: '1', accountLabel: 'Work', instanceCreatedAt: new Date(1_000) },
    { ...base, id: '2', accountLabel: 'Personal', instanceCreatedAt: new Date(2_000) },
    // Older instance has a lexicographically larger id (`z-older` vs `a-newer`):
    // worker disambiguation must follow createdAt like the Apps UI, not id order.
    { ...base, id: 'z-older', instanceCreatedAt: new Date(3_000) },
    { ...base, id: 'a-newer', instanceCreatedAt: new Date(4_000) },
  ].map((row) => ({ ...row, grants: [currentAllowedGrantFor(row)] }))

  const toolset = await buildMcpToolset(
    makeMcpPrisma(seeds),
    'org-1',
    null,
    mcpActorContext(),
    { agentId: 'agent-1', agentKind: 'shared', channelId: 'channel-1' },
    { organizationId: 'org-1', actorId: 'agent-1' },
  )

  assert.equal(toolset.entries.length, 4)
  assert.equal(new Set(toolset.entries.map((entry) => entry.instanceId)).size, 4)
  assert.equal(new Set(toolset.entries.map((entry) => entry.exposedName)).size, 4)
  assert.deepEqual(
    toolset.entries.map((entry) => entry.accountLabel),
    ['Work', 'Personal', undefined, undefined],
  )

  const ops = mcpCatalogOperations(toolset)
  assert.equal(ops.length, 4)
  assert.equal(new Set(ops.map((op) => op.groupId)).size, 4)
  const opsByGroupId = new Map(ops.map((op) => [op.groupId, op]))
  assert.equal(opsByGroupId.get('inst-1')?.groupLabel, 'GitHub · Work (team team-1)')
  assert.equal(opsByGroupId.get('inst-2')?.groupLabel, 'GitHub · Personal (team team-1)')
  assert.equal(opsByGroupId.get('inst-z-older')?.groupLabel, 'GitHub (team team-1) (1)')
  assert.equal(opsByGroupId.get('inst-a-newer')?.groupLabel, 'GitHub (team team-1) (2)')
  assert.match(opsByGroupId.get('inst-1')!.summary, /^GitHub · Work \(team team-1\):/)
  assert.match(opsByGroupId.get('inst-z-older')!.summary, /^GitHub \(team team-1\) \(1\):/)
  assert.match(opsByGroupId.get('inst-a-newer')!.summary, /^GitHub \(team team-1\) \(2\):/)
})

test('connector_install accepts accountLabel, creates multiple instances per scope, and connector_list labels them', async () => {
  const organizationId = '11111111-1111-4111-8111-111111111111'
  const userId = '22222222-2222-4222-8222-222222222222'
  const teamId = '33333333-3333-4333-8333-333333333333'
  const catalogEntryId = '44444444-4444-4444-8444-444444444444'

  const catalogEntry = {
    id: catalogEntryId,
    name: 'github',
    label: 'GitHub',
    displayName: 'GitHub',
    organizationId: null,
    visibility: 'public',
    status: 'published',
    moderationState: 'approved',
    protocol: 'http',
    authMethod: 'none',
    authConfig: { method: 'none' },
    authHint: null,
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    integratedProducts: [],
  }

  const createdInstances: Array<{
    id: string
    organizationId: string
    catalogEntryId: string
    scopeType: string
    scopeId: string
    accountLabel: string | null
    enabled: boolean
    status: string
    lifecycleState: string
    credentialRef: string | null
    transportConfig: Record<string, unknown>
    fullToolset: boolean
    installedBy: string
    createdBy: string
    createdAt: Date
    updatedAt: Date
    catalogEntry: typeof catalogEntry
  }> = []

  const models = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: {
      findFirst: async () => ({ id: 'member-row' }),
      findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
    },
    teamMember: { findMany: async () => [{ teamId }] },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [] },
    channelMember: { findMany: async () => [] },
    team: {
      findMany: async () => [{ id: teamId }],
      findFirst: async () => ({
        id: teamId,
        organizationId,
        externalOrgId: null,
        externalTeamId: null,
        systemManaged: false,
      }),
    },
    channel: { findMany: async () => [], findFirst: async () => null },
    project: { findMany: async () => [], findFirst: async () => null },
    mcpCatalogEntry: {
      findFirst: async () => catalogEntry,
      findMany: async (args?: { where?: { id?: unknown } }) =>
        args?.where?.id ? [catalogEntry] : [],
      findUnique: async () => catalogEntry,
    },
    mcpServerInstance: {
      findMany: async (args?: { where?: { id?: { not?: string } } }) => createdInstances
        .filter((inst) => !args?.where?.id?.not || inst.id !== args.where.id.not)
        .map((inst) => ({
          ...inst,
          _count: { toolRegistryEntries: 0 },
        })),
      findFirst: async () => null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        createdInstances.find((inst) => inst.id === where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const index = createdInstances.length + 1
        const row = {
          id: `55555555-5555-4555-8555-55555555550${index}`,
          organizationId: String(data.organizationId),
          catalogEntryId: String(data.catalogEntryId),
          scopeType: String(data.scopeType),
          scopeId: String(data.scopeId),
          accountLabel: typeof data.accountLabel === 'string' ? data.accountLabel : null,
          enabled: true,
          status: typeof data.status === 'string' ? data.status : 'configured',
          lifecycleState: typeof data.lifecycleState === 'string' ? data.lifecycleState : 'pending_setup',
          credentialRef: null,
          transportConfig: (data.transportConfig as Record<string, unknown> | undefined) ?? {},
          fullToolset: Boolean(data.fullToolset),
          installedBy: String(data.installedBy ?? userId),
          createdBy: String(data.createdBy ?? userId),
          createdAt: new Date(index * 1000),
          updatedAt: new Date(index * 1000),
          catalogEntry,
        }
        createdInstances.push(row)
        return row
      },
    },
    mcpServerCredentialOverride: { findUnique: async () => null },
    toolRegistryEntry: { findMany: async () => [], upsert: async () => ({}) },
  }

  const prisma = {
    ...models,
    $transaction: async <T>(work: (client: typeof models) => Promise<T>): Promise<T> => work(models),
  }

  const context = {
    prisma,
    actorContext: {
      actor: { actorType: 'agent', actorId: 'assistant-agent', roles: ['viewer'] },
      tenant: { organizationId, teamId },
      actionContext: { requestId: 'unlimited-connector-install', effectiveUserId: userId },
    },
    channel: { id: 'channel-1', organizationId, owningTeamId: teamId },
  } as unknown as BuiltinToolRuntimeContext
  context.actorContext = await prepareLocalFixtureActor(context.prisma, context.actorContext)

  const invalid = await runConnectorInstallTool(context, {
    catalogEntryId,
    scope: 'team',
    accountLabel: 'x'.repeat(81),
  })
  assert.equal(invalid.outputPreview, 'Account label must be up to 80 printable characters.')
  assert.equal(createdInstances.length, 0)

  const first = await runConnectorInstallTool(context, {
    catalogEntryId,
    scope: 'team',
    accountLabel: 'Billing',
  })
  assert.match(first.outputPreview, /Installed "GitHub" \(Billing\) at team scope/)
  assert.doesNotMatch(first.outputPreview, /already exist/)

  const second = await runConnectorInstallTool(context, {
    catalogEntryId,
    scope: 'team',
    accountLabel: 'Support',
  })
  assert.match(second.outputPreview, /Installed "GitHub" \(Support\) at team scope/)
  assert.match(second.outputPreview, /1 other GitHub connection\(s\) already exist at this scope \(Billing/)
  assert.equal(createdInstances.length, 2)

  const listed = await runConnectorListTool(context)
  assert.match(listed.outputPreview, /GitHub \(Billing\)/)
  assert.match(listed.outputPreview, /GitHub \(Support\)/)
})
