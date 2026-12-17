import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { McpAuthError } from '@nessie/mcp-client'
import { DEV_T3_CATALOG_ID, DevT3Error, readDevT3Connection } from '@nessie/mcp-manage'
import {
  createDefaultDevModelRows,
  DEV_MODEL_CATALOG_SETTING_KEY,
  StoredDevModelCatalogSchema,
  type DevModelDiscoverySource,
  type DevModelPreferencesResponse,
} from '@nessie/schemas/dev-model-preferences'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { registerDevModelPreferencesRoutes } from '../src/routes/dev-model-preferences.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  discoverTeamDevModels,
  sanitizeSourceModel,
  type DiscoverySnapshot,
} from '../src/services/dev-model-discovery.js'
import {
  decollideKeptCustomRows,
  mergeCatalogSources,
  readDevModelPreferences,
} from '../src/services/dev-model-preferences.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('R1/R5/R10/R11: UTF-16 sanitizeSourceModel, monotonic mergeCatalogSources, DB deadline & reset de-collision', async () => {
  // R1: 61-emoji slug (122 UTF-16 code units) dropped; 100-emoji displayName/where clamped to <=160 UTF-16 safely.
  assert.equal(
    sanitizeSourceModel({
      slug: '🚀'.repeat(61),
      displayName: 'Emoji Slug',
      vendor: 'other',
      kind: 'live',
      efforts: [],
    }),
    null,
  )
  const clamped = sanitizeSourceModel({
    slug: 'emoji-ok',
    displayName: '🚀'.repeat(100),
    vendor: 'local',
    kind: 'live',
    efforts: ['high', 'bad | effort\n# x', 'low'],
    where: '🏠'.repeat(100),
  })
  assert.ok(clamped)
  assert.ok(clamped.displayName.length <= 160 && clamped.displayName.isWellFormed())
  assert.ok(clamped.where && clamped.where.length <= 160 && clamped.where.isWellFormed())
  assert.deepEqual(clamped.efforts, ['low', 'high'])

  // R5: Monotonic per-source freshness — older observation never overwrites newer cached observation.
  const newerSource: DevModelDiscoverySource = {
    sourceId: 'exec-cli:e1:codex',
    sourceKind: 'executor_cli',
    computerId: 'exec:e1',
    checkedAt: '2026-12-16T12:05:00.000Z',
    models: {
      'sol-6.2': { slug: 'sol-6.2', displayName: 'Sol 6.2', vendor: 'openai', kind: 'live', efforts: ['low', 'xhigh'] },
    },
  }
  const olderSource: DevModelDiscoverySource = {
    ...newerSource,
    checkedAt: '2026-12-16T12:00:00.000Z',
    models: {
      'sol-6.2': { slug: 'sol-6.2', displayName: 'Sol 6.2', vendor: 'openai', kind: 'live', efforts: ['low'] },
    },
  }
  const staleDiscovery: DiscoverySnapshot = {
    startedAt: '2026-12-16T12:06:00.000Z',
    connectedComputers: 1,
    onlineComputers: 1,
    incomplete: false,
    observedSources: { [olderSource.sourceId]: olderSource },
    onlineSourceIds: new Set([olderSource.sourceId]),
    entitledSourceIds: new Set([olderSource.sourceId]),
    entitledExecutorIds: new Set(['e1']),
    freshCatalogExecutorIds: new Set(['e1']),
    unreachableSourceIds: new Set(),
    entitlementComplete: { executor_cli: true, t3_env: true, local_host: true },
  }
  const merged = mergeCatalogSources({ version: 1, sources: { [newerSource.sourceId]: newerSource } }, staleDiscovery)
  assert.deepEqual(merged.next.sources[newerSource.sourceId]?.models['sol-6.2']?.efforts, ['low', 'xhigh'])

  // Item 3b: Older discovery started BEFORE a newer refresh committed cannot re-insert pruned sources!
  const olderRefresh: DiscoverySnapshot = { ...staleDiscovery, startedAt: '2026-12-16T12:00:00.000Z' }
  const afterNewerPrune = { version: 1 as const, discoveredAt: '2026-12-16T12:05:00.000Z', sources: {} }
  const guarded = mergeCatalogSources(afterNewerPrune, olderRefresh)
  assert.equal(guarded.changed, false)
  assert.deepEqual(guarded.next.sources, {})

  // R10: Stalled DB query inside discovery is bounded by shared deadline and marks incomplete=true.
  const stalledPrisma = {
    executor: { findMany: () => new Promise(() => undefined) },
    project: { findMany: () => new Promise(() => undefined) },
    devEnvironment: { findMany: () => new Promise(() => undefined) },
    localInferenceHost: { findMany: () => new Promise(() => undefined) },
  } as unknown as PrismaClient
  const startedAt = Date.now()
  const timedOut = await discoverTeamDevModels(
    { prisma: stalledPrisma, encryptionKeyRing: 'test' },
    { tenant: { organizationId: randomUUID(), teamId: randomUUID() } } as never,
    randomUUID(),
    new Date(),
    { deadlineMs: 40 },
  )
  assert.equal(timedOut.incomplete, true)
  assert.ok(Date.now() - startedAt < 2_000, 'discovery should abort promptly on DB deadline')

  // R11: decollideKeptCustomRows guarantees unique non-reserved IDs even if legacy custom rows collided.
  const defaults = createDefaultDevModelRows()
  const collidingCustom = [
    { ...defaults[0]!, id: defaults[0]!.id, presetKey: null, presetVersion: null },
    { ...defaults[1]!, id: 'preset:future-key', presetKey: null, presetVersion: null },
  ]
  const safeCustom = decollideKeptCustomRows(defaults, collidingCustom)
  const allIds = [...defaults, ...safeCustom].map((r) => r.id)
  assert.equal(new Set(allIds).size, allIds.length)
  assert.equal(safeCustom.every((r) => !r.id.startsWith('preset:')), true)
})

dbTest('R5/R6/R7/R11/R13: T3 team discovery (2 viewers), revoke-while-partial, monotonic DB cache & strict validation', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'organization', codingSessions: true })
  const app = Fastify()
  const secondProjectId = randomUUID()
  const secondTeamId = randomUUID()
  const secondExecutorId = randomUUID()
  const localHostId = randomUUID()
  const t3InstanceTeam1Id = randomUUID()
  const t3InstanceTeam2Id = randomUUID()
  const t3EnvTeam1Id = randomUUID()
  const t3EnvTeam2Id = randomUUID()
  let actor = world.adminContext
  const teamId = actor.tenant.teamId!

  const deps = {
    prisma,
    encryptionKeyRing: 'dev-model-prefs-r2-fixture',
    uoaAssuranceResolver: async () => null,
    requireActorContext: () => actor,
    requireUserActor: () => actor.actor.actorType === 'user',
  } as unknown as RouteDeps

  try {
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId, visibility: 'public' } })
    await prisma.teamMember.create({ data: { teamId, userId: world.adminId, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId, userId: world.memberId, role: 'member' } })

    await prisma.project.create({
      data: { id: secondProjectId, organizationId: world.organizationId, name: 'Team 2', visibility: 'public' },
    })
    await prisma.team.create({ data: { id: secondTeamId, projectId: secondProjectId, name: 'Team 2' } })
    await prisma.teamMember.create({ data: { teamId: secondTeamId, userId: world.adminId, role: 'owner' } })

    // Seed catalog entry + user-scoped T3 McpServerInstances + team-registered DevEnvironments (R7).
    await prisma.mcpCatalogEntry.upsert({
      where: { id: DEV_T3_CATALOG_ID },
      create: {
        id: DEV_T3_CATALOG_ID,
        name: `dev-t3-code-${randomUUID().slice(0, 8)}`,
        label: 'T3 Code',
        description: 'T3 Code test catalog entry',
        protocol: 'http',
        authMethod: 'oauth2',
        createdBy: world.adminId,
        defaultTransportConfig: {},
      },
      update: {},
    })
    await prisma.mcpServerInstance.create({
      data: {
        id: t3InstanceTeam1Id,
        organizationId: world.organizationId,
        catalogEntryId: DEV_T3_CATALOG_ID,
        scopeType: 'user',
        scopeId: world.adminId,
        installedBy: world.adminId,
        credentialRef: 'ref-t3-team1',
        transportConfig: { transport: 'http', url: 'https://t3-team1.example.test/mcp' },
        lifecycleState: 'active',
      },
    })
    await prisma.mcpServerInstance.create({
      data: {
        id: t3InstanceTeam2Id,
        organizationId: world.organizationId,
        catalogEntryId: DEV_T3_CATALOG_ID,
        scopeType: 'user',
        scopeId: world.adminId,
        installedBy: world.adminId,
        credentialRef: 'ref-t3-team1',
        transportConfig: { transport: 'http', url: 'https://t3-team1.example.test/mcp' },
        lifecycleState: 'active',
      },
    })
    await prisma.devEnvironment.create({
      data: { id: t3EnvTeam1Id, organizationId: world.organizationId, teamId, instanceId: t3InstanceTeam1Id },
    })
    await prisma.devEnvironment.create({
      data: {
        id: t3EnvTeam2Id,
        organizationId: world.organizationId,
        teamId: secondTeamId,
        instanceId: t3InstanceTeam2Id,
      },
    })

    // Seed two team-shared executors in Team 1.
    const checkedAt = '2026-12-16T12:00:00.000Z'
    const makeLocalMcp = (modelId: string, name: string, ts: string) => [{
      server: 'coding-sessions',
      available: true,
      observedAt: ts,
      codingModelCatalog: {
        configDigest: `sha256:${'c'.repeat(64)}`,
        checkedAt: ts,
        providers: {
          claude: {
            status: 'listed',
            models: [{ id: modelId, displayName: name, selectable: true, efforts: [{ level: 'medium' }] }],
          },
        },
      },
    }]
    await prisma.executor.update({
      where: { id: world.executorId },
      data: {
        scopeKind: 'organization',
        pairingTeamId: teamId,
        status: 'online',
        lastSeenAt: new Date(),
        localMcp: makeLocalMcp('exec-a-model', 'Exec A Model', checkedAt),
      },
    })
    await prisma.executor.create({
      data: {
        id: secondExecutorId,
        organizationId: world.organizationId,
        scopeKind: 'organization',
        pairingOwnerUserId: world.adminId,
        pairingTeamId: teamId,
        label: 'Team Shared Box B',
        status: 'online',
        lastSeenAt: new Date(),
        localMcp: makeLocalMcp('exec-b-model', 'Exec B Model', checkedAt),
      },
    })
    await prisma.localInferenceHost.create({
      data: {
        id: localHostId,
        organizationId: world.organizationId,
        executorId: world.executorId,
        custodianUserId: world.adminId,
        transport: 'executor',
        displayLabel: 'Team Local Host',
        lastSeenAt: new Date(),
        inventoryObservedAt: new Date(),
        inventory: [{
          name: 'local-strata-1',
          displayName: 'Local Strata 1',
          capabilities: ['text'],
          manifestDigest: 'd'.repeat(64),
          numCtxCap: 32768,
          remoteHost: null,
          remoteModel: null,
          reportedAt: checkedAt,
          sizeBytes: 1024,
        }],
      },
    })

    const fakeConnectT3 = (async (_p: unknown, _r: unknown, _org: string, instanceId: string) => {
      if (instanceId === t3InstanceTeam1Id) {
        return {
          capabilities: async () => ({
            providers: [{
              driverKind: 'google',
              constraints: [],
              models: [{
                id: 't3-team1-neon',
                displayName: 'Team 1 Neon',
                options: [{ id: 'effort', values: ['low', 'high'] }],
              }],
            }],
          }),
        }
      }
      return {
        capabilities: async () => ({
          providers: [{
            driverKind: 'xai',
            constraints: [],
            models: [{ id: 't3-team2-secret', displayName: 'Team 2 Secret', options: [] }],
          }],
        }),
      }
    }) as never

    // R7: Team 1's user-scoped T3 env contributes models identically for Viewer 1 (owner) & Viewer 2 (member),
    // and Team 2's T3 env NEVER leaks into Team 1.
    const discoverWithT3 = (d: typeof deps, a: typeof actor, t: string) =>
      discoverTeamDevModels(d, a, t, new Date('2026-12-16T12:05:00.000Z'), { connectT3: fakeConnectT3 })

    const viewer1View = await readDevModelPreferences(deps, world.adminContext, { discover: discoverWithT3 })
    const viewer2View = await readDevModelPreferences(deps, world.memberContext, { discover: discoverWithT3 })
    assert.ok(viewer1View.availableModels.some((m) => m.slug === 't3-team1-neon'))
    assert.equal(viewer1View.availableModels.some((m) => m.slug === 't3-team2-secret'), false)
    assert.deepEqual(
      viewer1View.availableModels.map((m) => ({ slug: m.slug, efforts: m.efforts })),
      viewer2View.availableModels.map((m) => ({ slug: m.slug, efforts: m.efforts })),
    )
    assert.equal(viewer1View.compiled.prompt, viewer2View.compiled.prompt)

    // R6 + Item 3a/3b/3c: Snapshot an older discovery (T1) BEFORE revoking Executor B and Local Host.
    const olderSnapshot = await discoverTeamDevModels(
      deps, world.adminContext, teamId, new Date('2026-12-16T12:04:00.000Z'), { connectT3: fakeConnectT3 },
    )
    assert.equal(`local-host:${localHostId}` in olderSnapshot.observedSources, true)

    // Revoke Executor B + Local Host while T3 RPC stalls past deadline (40ms): local host MUST still prune!
    await prisma.executor.update({ where: { id: secondExecutorId }, data: { status: 'revoked' } })
    await prisma.localInferenceHost.update({ where: { id: localHostId }, data: { revokedAt: new Date() } })
    const stallConnectT3 = (() => new Promise(() => undefined)) as never
    const discoverWithStall = (d: typeof deps, a: typeof actor, t: string) =>
      discoverTeamDevModels(d, a, t, new Date('2026-12-16T12:06:00.000Z'), {
        deadlineMs: 60, connectT3: stallConnectT3,
      })

    // Item 3c: MCP read (`persistCatalog: false`) compiles & returns pruned catalogModels without DB writes!
    const mcpReadPruned = await readDevModelPreferences(deps, world.adminContext, {
      discover: discoverWithStall, persistCatalog: false,
    })
    assert.equal(mcpReadPruned.discoveryIncomplete, true)
    assert.equal('local-strata-1' in mcpReadPruned.catalogModels, false)
    assert.equal('exec-b-model' in mcpReadPruned.catalogModels, false)
    assert.equal(mcpReadPruned.availableModels.some((m) => m.slug === 't3-team1-neon'), true)

    // Persisted refresh prunes Executor B + revoked Local Host even on T3 timeout; T3 env stays retained.
    const partialView = await readDevModelPreferences(deps, world.adminContext, { discover: discoverWithStall })
    assert.equal(partialView.discoveryIncomplete, true)
    assert.equal(partialView.availableModels.some((m) => m.slug === 'exec-a-model'), true)
    assert.equal(partialView.availableModels.some((m) => m.slug === 'exec-b-model'), false)
    assert.equal(partialView.availableModels.some((m) => m.slug === 'local-strata-1'), false)
    assert.equal(partialView.availableModels.some((m) => m.slug === 't3-team1-neon'), true)

    // Item 3b: Older discovery (T1) finishing AFTER newer refresh (T2) cannot re-insert pruned sources!
    await readDevModelPreferences(deps, world.adminContext, { discover: async () => olderSnapshot })
    const catalogRow = await prisma.scopedSetting.findFirst({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
    })
    const parsedCatalog = StoredDevModelCatalogSchema.parse(catalogRow?.value)
    assert.equal(`exec-cli:${secondExecutorId}:claude` in parsedCatalog.sources, false)
    assert.equal(`local-host:${localHostId}` in parsedCatalog.sources, false)
    assert.equal(`t3-env:${t3EnvTeam1Id}` in parsedCatalog.sources, true)

    // Item 5: readDevT3Connection with readOnly=true records ZERO McpCredentialFailure on 401; default records 1.
    const resolver = { resolve: async () => 'test-secret-token' }
    const call401 = async () => { throw new McpAuthError('HTTP 401 Unauthorized', { statusCode: 401 }) }
    const roClient = await readDevT3Connection(
      prisma, resolver, world.organizationId, t3InstanceTeam1Id, undefined, call401, { readOnly: true },
    )
    await assert.rejects(() => roClient.capabilities(), (err: unknown) =>
      err instanceof DevT3Error && err.state === 'signed_out')
    assert.equal(await prisma.mcpCredentialFailure.count({ where: { instanceId: t3InstanceTeam1Id } }), 0)

    const rwClient = await readDevT3Connection(
      prisma, resolver, world.organizationId, t3InstanceTeam1Id, undefined, call401,
    )
    await assert.rejects(() => rwClient.capabilities(), (err: unknown) =>
      err instanceof DevT3Error && err.state === 'signed_out')
    assert.equal(await prisma.mcpCredentialFailure.count({ where: { instanceId: t3InstanceTeam1Id } }), 1)

    // R11 + R13 + R15 on HTTP route: reserved preset:* id, invisible workType, inverted/unoffered effort -> 400.
    registerDevModelPreferencesRoutes(app, deps)
    await app.ready()
    const baseCustom = {
      presetKey: null, presetVersion: null, editedFromDefault: false,
      modelSlug: 'exec-a-model', workTypeKey: 'research', workTypeCustom: '',
      effort: 'medium', maxEffort: null, notes: '',
    }
    for (const badRow of [
      { ...baseCustom, id: 'preset:sol-tiny', workTypeKey: null, workTypeCustom: 'Docs' },
      { ...baseCustom, id: 'custom:invisible', workTypeKey: null, workTypeCustom: '\u200B\u200C\uFEFF' },
      { ...baseCustom, id: 'custom:inverted', effort: 'max', maxEffort: 'low' },
      { ...baseCustom, id: 'custom:unoffered', effort: 'xhigh', maxEffort: null },
    ]) {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/executors/dev/model-preferences',
        payload: { expectedRevision: 0, rows: [badRow] },
      })
      assert.equal(res.statusCode, 400, `expected 400 for ${badRow.id}`)
    }
    const validSingleEffortRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 0, rows: [{ ...baseCustom, id: 'custom:valid-effort' }] },
    })
    assert.equal(validSingleEffortRes.statusCode, 200)

    // Verify response includes catalogModels matching persisted catalog (R4).
    const healthyGet = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/model-preferences' })
    const healthyData = healthyGet.json().data as DevModelPreferencesResponse
    assert.ok(healthyData.catalogModels['exec-a-model'])
  } finally {
    await app.close()
    await prisma.scopedSetting.deleteMany({ where: { organizationId: world.organizationId } }).catch(() => undefined)
    await prisma.mcpCredentialFailure.deleteMany({ where: { instanceId: t3InstanceTeam1Id } }).catch(() => undefined)
    await prisma.localInferenceHost.deleteMany({ where: { id: localHostId } }).catch(() => undefined)
    await prisma.devEnvironment.deleteMany({
      where: { id: { in: [t3EnvTeam1Id, t3EnvTeam2Id] } },
    }).catch(() => undefined)
    await prisma.mcpServerInstance.deleteMany({
      where: { id: { in: [t3InstanceTeam1Id, t3InstanceTeam2Id] } },
    }).catch(() => undefined)
    await prisma.executor.deleteMany({ where: { id: secondExecutorId } }).catch(() => undefined)
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId: null } }).catch(() => undefined)
    await prisma.teamMember.deleteMany({ where: { teamId: { in: [teamId, secondTeamId] } } }).catch(() => undefined)
    await prisma.team.deleteMany({ where: { id: secondTeamId } }).catch(() => undefined)
    await prisma.project.deleteMany({ where: { id: secondProjectId } }).catch(() => undefined)
    await world.cleanup()
    await prisma.$disconnect()
  }
})
