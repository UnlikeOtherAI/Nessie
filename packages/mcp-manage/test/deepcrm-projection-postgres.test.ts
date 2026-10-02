import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { Prisma, PrismaClient } from '@prisma/client'
import type { McpToolDescriptor } from '@nessie/mcp-client'
import { DeepCrmSyncStateSchema } from '@nessie/schemas'
import { AGENT_TOOL_POLICY_ERROR_CODES, AgentToolPolicyError } from '@nessie/team-admin'

import { setAgentToolPoliciesForRegistryEntries } from '../src/agent-tool-policy-registry.js'
import {
  DEEP_CRM_PROJECTION_ERROR_CODES,
  DeepCrmProjectionError,
  projectDeepCrmTeamTools,
  type DeepCrmSyncIdentity,
} from '../src/deepcrm-projection.js'
import { runWithDeepWaterTransitionLock } from '../src/deepwater-transition-lock.js'
import {
  fingerprintMcpToolDescriptor,
  isCurrentAllowedMcpToolGrant,
} from '../src/mcp-tool-grant-fingerprint.js'
import { projectMcpToolDescriptors } from '../src/mcp-tool-registry-projection.js'
import { acquireProductTransitionLock, runWithProductTransitionLock } from '../src/product-transition-lock.js'

/**
 * DeepCRM's `tools/list` projected onto a team (tool-sync.md → "The projection
 * function"), the batch grant writer a group switch uses, and the product
 * transition locks both take. Lock order and all-or-nothing writes only exist
 * in PostgreSQL.
 */
const runIfDatabase = process.env.DATABASE_URL ? test : test.skip

const DEEPCRM_CATALOG_ID = 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003'
const group = (id: string, label: string, order: number) => ({ id, label, order })
const RECORDS = group('records', 'Records', 2)
const ACTIVITY = group('activity', 'Activities, tasks and pipelines', 5)
const SEARCH = group('search-quality', 'Search, quality and merge', 6)
const IO = group('io', 'Files, exports, changes and webhooks', 8)
const LISTS = group('lists-views', 'Lists and views', 4)

const tool = (
  name: string,
  toolGroup: ReturnType<typeof group>,
  access: 'standard' | 'explicit',
  description = `${name} v1`,
): McpToolDescriptor => ({
  name,
  description,
  inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
  meta: { 'live.deepcrm/group': toolGroup, 'live.deepcrm/access': access },
})

const V1 = [
  tool('crm_record_get', RECORDS, 'standard'),
  tool('crm_record_delete', RECORDS, 'explicit'),
  tool('crm_merge_records', SEARCH, 'explicit'),
  tool('crm_export', IO, 'standard'),
  tool('crm_webhook_set', IO, 'explicit'),
  tool('crm_note_add', ACTIVITY, 'standard'),
]

const V2 = [
  tool('crm_record_get', RECORDS, 'standard', 'crm_record_get v2'),
  tool('crm_record_delete', RECORDS, 'explicit', 'crm_record_delete v2'),
  tool('crm_merge_records', SEARCH, 'standard'),
  tool('crm_export', IO, 'explicit'),
  tool('crm_note_add', ACTIVITY, 'standard'),
  tool('crm_list_create', LISTS, 'explicit'),
]

type Seed = {
  prisma: PrismaClient
  ids: Record<'organization' | 'project' | 'team' | 'person' | 'pa' | 'agentA' | 'agentB' | 'instance', string>
  identity: DeepCrmSyncIdentity
  cleanup: () => Promise<void>
}

/** The public `deep-crm` entry and its product link, exactly as the seed and migration leave them. */
const ensureDeepCrmCatalog = async (prisma: PrismaClient): Promise<void> => {
  await prisma.$executeRawUnsafe(`
    INSERT INTO mcp_catalog_entries (id, organization_id, name, label, description, protocol, auth_method,
      auth_config, default_transport_config, vendor, status, visibility, created_by, created_at, updated_at)
    VALUES ($1::uuid, NULL, 'deep-crm', 'DeepCRM', 'DeepCRM', 'http', 'bearer', '{"method":"bearer"}'::jsonb,
      '{"transport":"http","url":"https://api.deepcrm.live/mcp"}'::jsonb, 'UnlikeOtherAI', 'published', 'public',
      '00000000-0000-0000-0000-000000000000'::uuid, now(), now())
    ON CONFLICT (id) DO NOTHING`, DEEPCRM_CATALOG_ID)
  await prisma.$executeRawUnsafe(`
    UPDATE integrated_products SET mcp_catalog_entry_id = $1::uuid
    WHERE slug = 'deep-crm' AND mcp_catalog_entry_id IS NULL`, DEEPCRM_CATALOG_ID)
}

const seed = async (): Promise<Seed> => {
  const prisma = new PrismaClient()
  await ensureDeepCrmCatalog(prisma)
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `deepcrm-${suffix}` } })
  const project = await prisma.project.create({ data: { name: 'P', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Sales', projectId: project.id } })
  const person = await prisma.user.create({ data: { displayName: 'Ondrej', email: `deepcrm-${suffix}@example.test` } })
  const pa = await prisma.agent.create({
    data: {
      name: `pa-${suffix}`, organizationId: organization.id, agentKind: 'personal_assistant', systemManaged: true,
      surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user',
    },
  })
  const agentA = await prisma.agent.create({ data: { name: 'Sales Assistant', organizationId: organization.id, teamId: team.id } })
  const agentB = await prisma.agent.create({ data: { name: 'Researcher', organizationId: organization.id, teamId: team.id } })
  const instance = await prisma.mcpServerInstance.create({
    data: {
      catalogEntryId: DEEPCRM_CATALOG_ID, organizationId: organization.id, scopeType: 'team', scopeId: team.id,
      credentialRef: 'DEEPCRM_MCP_APP_KEY', installedBy: person.id, lifecycleState: 'pending_setup',
      transportConfig: { transport: 'http', url: 'https://api.deepcrm.live/mcp' },
    },
  })
  return {
    prisma,
    ids: {
      organization: organization.id, project: project.id, team: team.id, person: person.id,
      pa: pa.id, agentA: agentA.id, agentB: agentB.id, instance: instance.id,
    },
    identity: {
      userId: person.id, subject: 'uoa-user', tokenVersion: 7,
      organizationId: 'uoa-org', teamId: 'uoa-sales', capturedAt: '2026-09-29T10:00:00.000Z',
    },
    cleanup: async () => {
      await prisma.$executeRawUnsafe('DELETE FROM organizations WHERE id = $1::uuid', organization.id)
      await prisma.$executeRawUnsafe('DELETE FROM users WHERE id = $1::uuid', person.id)
      await prisma.$disconnect()
    },
  }
}

const withSeed = (name: string, body: (s: Seed) => Promise<void>): void => {
  runIfDatabase(name, async () => {
    const s = await seed()
    try {
      await body(s)
    } finally {
      await s.cleanup()
    }
  })
}

const project = (s: Seed, descriptors: McpToolDescriptor[], extra: { syncIdentity?: DeepCrmSyncIdentity } = {}) =>
  s.prisma.$transaction((tx) => projectDeepCrmTeamTools(tx, {
    organizationId: s.ids.organization,
    teamId: s.ids.team,
    instanceId: s.ids.instance,
    descriptors,
    toolListEtag: `build-${descriptors.length}`,
    guides: [{ id: 'filtering', title: 'Filtering', text: 'Use mcp_crm_records_query.', etag: 'h1' }],
    ...extra,
  }))

const rowsByName = async (s: Seed) => {
  const rows = await s.prisma.toolRegistryEntry.findMany({ where: { mcpInstanceId: s.ids.instance } })
  return new Map(rows.map((row) => [row.toolId.split(':').at(-1) ?? '', row]))
}

const grantsOn = (s: Seed, toolId: string) =>
  s.prisma.toolGrant.findMany({ where: { toolId, roleId: null }, orderBy: { agentId: 'asc' } })

const policyOf = async (s: Seed, agentId: string) =>
  (await s.prisma.agent.findUniqueOrThrow({ where: { id: agentId }, select: { toolPolicy: true } })).toolPolicy as
    Record<string, boolean> | null

withSeed('a first projection writes DeepCRM\'s rows, classes, the PA\'s grants and the sync state', async (s) => {
  const result = await project(s, V1, { syncIdentity: s.identity })
  assert.deepEqual(result.added, V1.map((descriptor) => descriptor.name))
  assert.deepEqual([result.changed, result.removed, result.reclassified, result.regranted], [[], [], [], []])
  assert.equal(result.toolCount, 6)
  assert.equal(result.explicitCount, 3)

  const rows = await rowsByName(s)
  assert.equal(rows.size, 6)
  for (const row of rows.values()) assert.equal(row.status, 'active', 'the CRM choice stands in for review')
  assert.deepEqual(rows.get('crm_record_get')?.metadata, {
    deepCrm: { group: RECORDS, access: 'standard' }, mcpToolDescriptorAnnotations: {},
  })
  assert.equal((rows.get('crm_record_delete')?.metadata as Record<string, unknown>).requiresExplicitGrant, true)

  // The PA holds every explicit row the moment the team is set up.
  const paGrants = await s.prisma.toolGrant.findMany({ where: { agentId: s.ids.pa, state: 'allowed' } })
  assert.deepEqual(
    new Set(paGrants.map((grant) => grant.toolId)),
    new Set(['crm_record_delete', 'crm_merge_records', 'crm_webhook_set'].map((name) => rows.get(name)?.id)),
  )

  const instance = await s.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: s.ids.instance } })
  assert.equal(instance.lifecycleState, 'active')
  assert.equal((instance.discoveredTools as unknown[]).length, 6)

  const enablement = await s.prisma.productTeamEnablement.findUniqueOrThrow({
    where: {
      organizationId_teamId_productSlug: { organizationId: s.ids.organization, teamId: s.ids.team, productSlug: 'deep-crm' },
    },
  })
  assert.equal(enablement.enabled, true)
  assert.equal(enablement.externalOrgId, 'uoa-org')
  assert.equal(enablement.externalTeamId, 'uoa-sales')
  const sync = DeepCrmSyncStateSchema.parse(enablement.metadata).sync
  assert.deepEqual(sync.identity, s.identity)
  // Records, Search, Files and Activities: four of DeepCRM's groups in this list.
  assert.deepEqual(sync.counts, { tools: 6, explicit: 3, groups: 4 })
  assert.equal(sync.health, 'ok')
  assert.equal(sync.toolListEtag, 'build-6')
  assert.deepEqual(sync.guides.map((guide) => guide.id), ['filtering'])
})

withSeed('a re-projection adds, changes, reclassifies both ways, removes, re-pins and prunes', async (s) => {
  await project(s, V1, { syncIdentity: s.identity })
  const before = await rowsByName(s)
  const id = (name: string) => before.get(name)?.id ?? ''
  await setAgentToolPoliciesForRegistryEntries(s.prisma, {
    agentId: s.ids.agentA,
    actorUserId: s.ids.person, actorTeamId: s.ids.team,
    organizationId: s.ids.organization,
    entries: ['crm_record_delete', 'crm_merge_records', 'crm_webhook_set']
      .map((name) => ({ toolRegistryEntryId: id(name), enabled: true })),
  })
  // A standard tool switched off by the generic agent update.
  await s.prisma.agent.update({ where: { id: s.ids.agentB }, data: { toolPolicy: { [id('crm_export')]: false } } })

  const result = await project(s, V2)
  assert.deepEqual(result.added, ['crm_list_create'])
  assert.deepEqual(result.changed, ['crm_record_get', 'crm_record_delete'])
  assert.deepEqual(result.reclassified, [
    { name: 'crm_merge_records', from: 'explicit', to: 'standard' },
    { name: 'crm_export', from: 'standard', to: 'explicit' },
  ])
  assert.deepEqual(result.removed, ['crm_webhook_set'])
  assert.deepEqual(result.regranted, [{ name: 'crm_record_delete', agentIds: [s.ids.agentA, s.ids.pa].sort() }])

  const after = await rowsByName(s)
  assert.equal(after.has('crm_webhook_set'), false, 'a retired tool leaves no row behind')
  assert.equal(after.get('crm_record_delete')?.id, id('crm_record_delete'), 'rows keep their ids')

  // D5: a changed explicit tool keeps its grants, re-pinned to the new descriptor.
  const deleteRow = after.get('crm_record_delete')
  assert.ok(deleteRow)
  const current = fingerprintMcpToolDescriptor({
    annotations: {}, description: 'crm_record_delete v2', inputSchema: deleteRow.inputSchema,
    name: 'crm_record_delete', outputSchema: deleteRow.outputSchema,
  })
  const deleteGrants = await grantsOn(s, deleteRow.id)
  assert.equal(deleteGrants.length, 2)
  for (const grant of deleteGrants) assert.ok(isCurrentAllowedMcpToolGrant(grant, current), grant.agentId ?? '')

  // A class change keeps no grant either way.
  assert.deepEqual(await grantsOn(s, id('crm_merge_records')), [])
  assert.deepEqual(await grantsOn(s, id('crm_export')), [])
  assert.equal((after.get('crm_merge_records')?.metadata as Record<string, unknown>).requiresExplicitGrant, undefined)
  assert.equal((after.get('crm_export')?.metadata as Record<string, unknown>).requiresExplicitGrant, true)

  // The retired row's key is gone from every agent; the rest of the policy stands.
  const policyA = await policyOf(s, s.ids.agentA)
  assert.equal(id('crm_webhook_set') in (policyA ?? {}), false)
  assert.equal(policyA?.[id('crm_record_delete')], true)
  assert.deepEqual(await policyOf(s, s.ids.agentB), { [id('crm_export')]: false }, 'toolPolicy is not a grant')

  // The PA is granted the new explicit tool.
  const listCreate = after.get('crm_list_create')
  assert.ok(listCreate)
  assert.equal((await grantsOn(s, listCreate.id))[0]?.agentId, s.ids.pa)

  const enablement = await s.prisma.productTeamEnablement.findFirstOrThrow({
    where: { organizationId: s.ids.organization, teamId: s.ids.team, productSlug: 'deep-crm' },
  })
  const sync = DeepCrmSyncStateSchema.parse(enablement.metadata).sync
  assert.deepEqual(sync.identity, s.identity, 'a Refresh keeps the stored sync identity')
  assert.deepEqual(sync.counts, { tools: 6, explicit: 3, groups: 5 })
  assert.equal(sync.healthRevision, 0)
})

withSeed('DeepCRM\'s tool titles become the rows\' labels, and every later sync keeps them', async (s) => {
  await project(s, V1, { syncIdentity: s.identity })
  const untitled = await rowsByName(s)
  const deleteId = untitled.get('crm_record_delete')?.id ?? ''
  assert.equal(untitled.get('crm_record_delete')?.label, 'crm_record_delete', 'no title: the name is the label')
  await setAgentToolPoliciesForRegistryEntries(s.prisma, {
    agentId: s.ids.agentA, actorUserId: s.ids.person, actorTeamId: s.ids.team, organizationId: s.ids.organization,
    entries: [{ toolRegistryEntryId: deleteId, enabled: true }],
  })

  // DeepCRM starts sending `Tool.title` ("Create record", …) on its next build.
  const titled = V1.map((descriptor) => ({ ...descriptor, title: `Title of ${descriptor.name}` }))
  const retitled = await project(s, titled)
  assert.deepEqual(retitled.changed, V1.map((descriptor) => descriptor.name), 'a new title is a changed descriptor')
  assert.deepEqual([retitled.added, retitled.removed, retitled.reclassified], [[], [], []])
  const rows = await rowsByName(s)
  for (const descriptor of V1) assert.equal(rows.get(descriptor.name)?.label, `Title of ${descriptor.name}`)

  // A title is not part of what a person grants: the grant stays current.
  const deleteRow = rows.get('crm_record_delete')
  assert.ok(deleteRow)
  const current = fingerprintMcpToolDescriptor({
    annotations: {}, description: 'crm_record_delete v1', inputSchema: deleteRow.inputSchema,
    name: 'crm_record_delete', outputSchema: deleteRow.outputSchema,
  })
  const grants = await grantsOn(s, deleteId)
  assert.ok(grants.some((grant) => grant.agentId === s.ids.agentA && isCurrentAllowedMcpToolGrant(grant, current)))

  const again = await project(s, titled)
  assert.deepEqual(again.changed, [], 'the same title again is no change')
  assert.equal((await rowsByName(s)).get('crm_record_delete')?.label, 'Title of crm_record_delete',
    'the next sync keeps DeepCRM\'s title as the label')
})

withSeed('a broken list or a name too long refuses without writing', async (s) => {
  await project(s, V1, { syncIdentity: s.identity })
  const snapshot = async () => ({
    rows: (await s.prisma.toolRegistryEntry.findMany({ where: { mcpInstanceId: s.ids.instance } }))
      .map((row) => [row.id, row.description]).sort(),
    tools: (await s.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: s.ids.instance } })).discoveredTools,
  })
  const kept = await snapshot()
  const refuses = async (descriptors: McpToolDescriptor[], code: string) => {
    await assert.rejects(project(s, descriptors), (error: unknown) =>
      error instanceof DeepCrmProjectionError && error.code === code)
    assert.deepEqual(await snapshot(), kept)
  }
  await refuses([], DEEP_CRM_PROJECTION_ERROR_CODES.TOOL_LIST_MALFORMED)
  await refuses([{ ...tool('crm_record_get', RECORDS, 'standard', 'v9'), inputSchema: [] as never }],
    DEEP_CRM_PROJECTION_ERROR_CODES.TOOL_LIST_MALFORMED)
  await refuses([tool('crm_record_get', RECORDS, 'standard', 'v9'), tool('crm_record_get', RECORDS, 'standard')],
    DEEP_CRM_PROJECTION_ERROR_CODES.TOOL_LIST_MALFORMED)
  await refuses([tool(`crm_${'x'.repeat(57)}`, RECORDS, 'standard')], DEEP_CRM_PROJECTION_ERROR_CODES.TOOL_NAME_TOO_LONG)
})

withSeed('a projection with no sync identity to sign as refuses', async (s) => {
  await assert.rejects(project(s, V1), (error: unknown) =>
    error instanceof DeepCrmProjectionError
    && error.code === DEEP_CRM_PROJECTION_ERROR_CODES.SYNC_IDENTITY_REQUIRED)
  assert.equal(await s.prisma.toolRegistryEntry.count({ where: { mcpInstanceId: s.ids.instance } }), 0)
})

const policyError = (code: string, toolRegistryEntryId?: string) => (error: unknown) =>
  error instanceof AgentToolPolicyError
  && error.code === code
  && (toolRegistryEntryId === undefined
    || (error.details as { toolRegistryEntryId?: string } | undefined)?.toolRegistryEntryId === toolRegistryEntryId)

withSeed('the batch writer is all or nothing and names the entry it refused', async (s) => {
  await project(s, V1, { syncIdentity: s.identity })
  const rows = await rowsByName(s)
  const id = (name: string) => rows.get(name)?.id ?? ''
  const batch = (entries: Array<{ toolRegistryEntryId: string; enabled: boolean }>) =>
    setAgentToolPoliciesForRegistryEntries(s.prisma, {
      agentId: s.ids.agentA, actorUserId: s.ids.person, actorTeamId: s.ids.team,
      organizationId: s.ids.organization, entries,
    })

  await assert.rejects(
    batch([{ toolRegistryEntryId: id('crm_record_delete'), enabled: true }, { toolRegistryEntryId: id('crm_record_get'), enabled: true }]),
    policyError(AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_EXPLICIT, id('crm_record_get')),
  )
  const missing = randomUUID()
  await assert.rejects(
    batch([{ toolRegistryEntryId: id('crm_record_delete'), enabled: true }, { toolRegistryEntryId: missing, enabled: true }]),
    policyError(AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_FOUND, missing),
  )
  await assert.rejects(
    batch([{ toolRegistryEntryId: id('crm_record_delete'), enabled: true }, { toolRegistryEntryId: id('crm_record_delete'), enabled: false }]),
    policyError(AGENT_TOOL_POLICY_ERROR_CODES.BATCH_INVALID),
  )
  await assert.rejects(batch([]), policyError(AGENT_TOOL_POLICY_ERROR_CODES.BATCH_INVALID))
  assert.equal(await policyOf(s, s.ids.agentA), null, 'nothing was written')
  assert.equal(await s.prisma.toolGrant.count({ where: { agentId: s.ids.agentA } }), 0)

  const target = await batch([
    { toolRegistryEntryId: id('crm_record_delete'), enabled: true },
    { toolRegistryEntryId: id('crm_merge_records'), enabled: true },
  ])
  assert.deepEqual(target.toolPolicy, { [id('crm_record_delete')]: true, [id('crm_merge_records')]: true })
  assert.equal(await s.prisma.toolGrant.count({ where: { agentId: s.ids.agentA, state: 'allowed' } }), 2)

  const revoked = await batch([{ toolRegistryEntryId: id('crm_merge_records'), enabled: false }])
  assert.deepEqual(revoked.toolPolicy, { [id('crm_record_delete')]: true })
})

withSeed('the batch writer takes the product lock before the agent lock', async (s) => {
  await project(s, V1, { syncIdentity: s.identity })
  const deleteRow = (await rowsByName(s)).get('crm_record_delete')
  assert.ok(deleteRow)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  let taken!: () => void
  const lockTaken = new Promise<void>((resolve) => { taken = resolve })
  const holder = s.prisma.$transaction(async (tx) => {
    await acquireProductTransitionLock(tx, { organizationId: s.ids.organization, teamId: s.ids.team, productSlug: 'deep-crm' })
    taken()
    await held
  }, { timeout: 20_000 })
  await lockTaken

  let finished = false
  const write = setAgentToolPoliciesForRegistryEntries(s.prisma, {
    agentId: s.ids.agentA, actorUserId: s.ids.person, actorTeamId: s.ids.team, organizationId: s.ids.organization,
    entries: [{ toolRegistryEntryId: deleteRow.id, enabled: true }],
  }).finally(() => { finished = true })
  await sleep(400)
  assert.equal(finished, false, 'the batch waits on the team\'s DeepCRM lock')
  // …without holding the agent's policy lock while it waits.
  const agentLockFree = await s.prisma.$transaction((tx) => tx.$queryRaw<Array<{ free: boolean }>>(Prisma.sql`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${`${s.ids.agentA}:tool_policy`}, 0)) AS "free"`))
  assert.equal(agentLockFree[0]?.free, true)
  release()
  await holder
  await write
  assert.equal((await policyOf(s, s.ids.agentA))?.[deleteRow.id], true)
})

withSeed('a DeepWater row in a batch keeps its guards, and the whole batch fails with it', async (s) => {
  await project(s, V1, { syncIdentity: s.identity })
  const deleteRow = (await rowsByName(s)).get('crm_record_delete')
  assert.ok(deleteRow)
  const deepWaterInstance = randomUUID()
  await s.prisma.$executeRawUnsafe(`
    INSERT INTO mcp_server_instances (id, catalog_entry_id, organization_id, scope_type, scope_id, installed_by,
      lifecycle_state, updated_at)
    SELECT $1::uuid, id, $2::uuid, 'team', $3::uuid, $4::uuid, 'active', now()
    FROM mcp_catalog_entries WHERE name = 'deep-water' AND organization_id IS NULL`,
  deepWaterInstance, s.ids.organization, s.ids.team, s.ids.person)
  await s.prisma.$transaction((tx) => projectMcpToolDescriptors(tx, {
    organizationId: s.ids.organization,
    instance: { id: deepWaterInstance, scopeType: 'team', scopeId: s.ids.team, requiresExplicitToolGrant: true },
    descriptors: [{ name: 'research_status', description: 'Status.', inputSchema: { type: 'object' } }],
  }))
  const deepWaterRow = await s.prisma.toolRegistryEntry.findFirstOrThrow({
    where: { mcpInstanceId: deepWaterInstance },
  })
  await setAgentToolPoliciesForRegistryEntries(s.prisma, {
    agentId: s.ids.agentA, actorUserId: s.ids.person, actorTeamId: s.ids.team, organizationId: s.ids.organization,
    entries: [{ toolRegistryEntryId: deepWaterRow.id, enabled: true }],
  })
  // An agent's brief not yet launched: only this agent can carry it on.
  await s.prisma.productIntegrationRun.create({
    data: {
      organizationId: s.ids.organization, teamId: s.ids.team, productSlug: 'deep-water', status: 'drafting',
      originKind: 'agent', originAgentId: s.ids.agentA, originToolCallId: 'call-brief-1',
    },
  })

  await assert.rejects(setAgentToolPoliciesForRegistryEntries(s.prisma, {
    agentId: s.ids.agentA, actorUserId: s.ids.person, actorTeamId: s.ids.team, organizationId: s.ids.organization,
    entries: [
      { toolRegistryEntryId: deleteRow.id, enabled: true },
      { toolRegistryEntryId: deepWaterRow.id, enabled: false },
    ],
  }), policyError(AGENT_TOOL_POLICY_ERROR_CODES.ACTIVE_RUNS, deepWaterRow.id))
  assert.deepEqual(await policyOf(s, s.ids.agentA), { [deepWaterRow.id]: true }, 'the DeepCRM grant rolled back too')
})

withSeed('DeepCRM\'s and DeepWater\'s transition locks are distinct, and each serialises itself', async (s) => {
  const team = { organizationId: s.ids.organization, teamId: s.ids.team }
  const order: string[] = []
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  let taken!: () => void
  const lockTaken = new Promise<void>((resolve) => { taken = resolve })
  const first = runWithProductTransitionLock(s.prisma, { ...team, productSlug: 'deep-crm' }, async () => {
    taken()
    await held
    order.push('first deep-crm')
  })
  await lockTaken
  const second = runWithProductTransitionLock(s.prisma, { ...team, productSlug: 'deep-crm' }, async () => {
    order.push('second deep-crm')
  })
  await runWithDeepWaterTransitionLock(s.prisma, team, async () => { order.push('deep-water') })
  await sleep(300)
  assert.deepEqual(order, ['deep-water'], 'DeepWater did not wait; the second DeepCRM transition did')
  release()
  await Promise.all([first, second])
  assert.deepEqual(order, ['deep-water', 'first deep-crm', 'second deep-crm'])

  // Inside a transaction the caller already holds, the lock joins it.
  await s.prisma.$transaction((tx) =>
    runWithProductTransitionLock(tx, { ...team, productSlug: 'deep-crm' }, async (inner) => {
      assert.equal(inner, tx)
    }))
})
