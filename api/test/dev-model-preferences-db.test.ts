import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import {
  aggregateCatalogModels,
  compileDevModelPreferencesPrompt,
  DEV_MODEL_CATALOG_SETTING_KEY,
  DEV_MODEL_PREFERENCES_MAX_ROWS,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  DEV_MODEL_PRESET_DEFAULTS,
  StoredDevModelCatalogSchema,
  StoredDevModelPreferencesSchema,
  type DevModelPreferencesResponse,
} from '@nessie/schemas/dev-model-preferences'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { devModelPreferencesTools } from '../src/mcp/tools/dev-model-preferences.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerDevModelPreferencesRoutes } from '../src/routes/dev-model-preferences.js'
import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  discoverTeamDevModels,
  readDevModelPreferences,
  writeDevModelPreferences,
} from '../src/services/dev-model-preferences.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Dev model preferences HTTP + MCP enforce scoping, race safety, entitlement, clamping & tombstones', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'organization', codingSessions: true })
  const app = Fastify()
  const secondProjectId = randomUUID()
  const secondTeamId = randomUUID()
  const privateExecutorId = randomUUID()
  const desktopHostId = randomUUID()
  let actor = world.adminContext
  const teamId = actor.tenant.teamId!

  const deps = {
    prisma,
    encryptionKeyRing: 'dev-model-prefs-fixture',
    uoaAssuranceResolver: async () => null,
    requireActorContext: () => actor,
    requireUserActor: () => actor.actor.actorType === 'user',
  } as unknown as RouteDeps

  try {
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId, visibility: 'public' } })
    await prisma.teamMember.create({ data: { teamId, userId: world.adminId, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId, userId: world.memberId, role: 'member' } })

    // Second team in same org for strict cross-team isolation tests.
    await prisma.project.create({
      data: {
        id: secondProjectId,
        organizationId: world.organizationId,
        name: 'Team Two Project',
        visibility: 'public',
      },
    })
    await prisma.team.create({ data: { id: secondTeamId, projectId: secondProjectId, name: 'Team Two' } })
    await prisma.teamMember.create({ data: { teamId: secondTeamId, userId: world.adminId, role: 'owner' } })

    const checkedAt = new Date().toISOString()
    // Seed team-shared executor with valid models + oversized displayName (B4) + invalid effort token (B5).
    await prisma.executor.update({
      where: { id: world.executorId },
      data: {
        scopeKind: 'organization',
        pairingTeamId: teamId,
        status: 'online',
        lastSeenAt: new Date(),
        localMcp: [{
          server: 'coding-sessions',
          available: true,
          observedAt: checkedAt,
          codingModelCatalog: {
            configDigest: `sha256:${'a'.repeat(64)}`,
            checkedAt,
            providers: {
              claude: {
                status: 'listed',
                models: [{
                  id: 'claude-opus-5-5',
                  displayName: 'Opus 5.5',
                  selectable: true,
                  efforts: [{ level: 'low' }, { level: 'medium' }, { level: 'high' }, { level: 'xhigh' }],
                }],
              },
              codex: {
                status: 'listed',
                models: [
                  {
                    id: 'astra-6.3',
                    displayName: 'Astra 6.3',
                    selectable: true,
                    efforts: [{ level: 'low' }, { level: 'medium' }, { level: 'high' }],
                  },
                  {
                    id: 'oversized-model',
                    displayName: 'X'.repeat(290),
                    selectable: true,
                    efforts: [{ level: 'low' }, { level: 'medium' }],
                  },
                ],
              },
            },
          },
        }],
      },
    })

    // B3: Seed a private personal computer AND an org-wide desktop LocalInferenceHost — BOTH must be excluded.
    await prisma.executor.create({
      data: {
        id: privateExecutorId,
        organizationId: world.organizationId,
        scopeKind: 'private',
        pairingOwnerUserId: world.adminId,
        pairingTeamId: teamId,
        label: 'Personal Secret Laptop',
        status: 'online',
        lastSeenAt: new Date(),
        localMcp: [{
          server: 'coding-sessions',
          available: true,
          observedAt: checkedAt,
          codingModelCatalog: {
            configDigest: `sha256:${'b'.repeat(64)}`,
            checkedAt,
            providers: {
              codex: {
                status: 'listed',
                models: [{ id: 'private-secret-model', displayName: 'Private Model', selectable: true, efforts: [] }],
              },
            },
          },
        }],
      },
    })
    await prisma.localInferenceHost.create({
      data: {
        id: desktopHostId,
        organizationId: world.organizationId,
        custodianUserId: world.adminId,
        transport: 'desktop',
        publicKey: 'ed25519:desktop-test-key',
        publicKeyFingerprint: `sha256:${desktopHostId}`,
        displayLabel: 'Personal Desktop Host',
        lastSeenAt: new Date(),
        inventoryObservedAt: new Date(),
        inventory: [{
          name: 'desktop-only-secret',
          displayName: 'Desktop Secret',
          capabilities: ['text'],
          manifestDigest: 'e'.repeat(64),
          numCtxCap: 32768,
          remoteHost: null,
          remoteModel: null,
          reportedAt: checkedAt,
          sizeBytes: 1024,
        }],
      },
    })

    registerDevModelPreferencesRoutes(app, deps)
    registerScopedSettingsRoutes(app, deps)
    await app.ready()

    // B2: Generic scoped-settings GET and PUT refuse BOTH preference & catalog keys even for org admin.
    for (const reservedKey of [DEV_MODEL_PREFERENCES_SETTING_KEY, DEV_MODEL_CATALOG_SETTING_KEY]) {
      const genericGet = await app.inject({
        method: 'GET',
        url: `/api/v1/workflows/settings/scoped?scope=team&teamId=${secondTeamId}&keys=${reservedKey}`,
      })
      assert.equal(genericGet.statusCode, 403)
      assert.equal(genericGet.json().error.code, 'RESERVED_SETTING')

      const genericPut = await app.inject({
        method: 'PUT',
        url: `/api/v1/workflows/settings/scoped/${reservedKey}`,
        payload: { scope: 'team', teamId, value: { evil: true } },
      })
      assert.equal(genericPut.statusCode, 400)
      assert.equal(genericPut.json().error.code, 'SETTING_KEY_RESERVED')
    }

    // 1. GET discovers team-shared models, clamps oversized displayName (B4), excludes private/desktop (B3),
    //    and persists catalog so worker prompt == REST preview before first save (M2).
    const getRes = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(getRes.statusCode, 200)
    const initial = getRes.json().data as DevModelPreferencesResponse
    assert.equal(initial.revision, 0)
    assert.equal(initial.canEdit, true)
    assert.equal(initial.connectedComputers, 1)
    assert.ok(initial.availableModels.some((m) => m.slug === 'claude-opus-5-5'))
    const oversized = initial.availableModels.find((m) => m.slug === 'oversized-model')
    assert.ok(oversized && [...oversized.displayName].length === 160)
    assert.deepEqual(oversized?.efforts, ['low', 'medium'])
    assert.equal(initial.availableModels.some((m) => m.slug === 'private-secret-model'), false)
    assert.equal(initial.availableModels.some((m) => m.slug === 'desktop-only-secret'), false)

    // M2: Verify persisted catalog matches REST preview byte-for-byte before any PUT.
    const persistedCatalogRow = await prisma.scopedSetting.findFirst({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
    })
    assert.ok(persistedCatalogRow)
    const parsedCatalog = StoredDevModelCatalogSchema.parse(persistedCatalogRow.value)
    const workerCompiled = compileDevModelPreferencesPrompt(
      initial.rows,
      aggregateCatalogModels(parsedCatalog.sources).bySlug,
    )
    assert.equal(workerCompiled.prompt, initial.compiled.prompt)

    // Preview: unsaved rows compile through the same shared compiler the response carries, so a
    // person never sees a prompt the agents will not get. Read-only: no revision, no write.
    const preview = await app.inject({
      method: 'POST',
      url: '/api/v1/executors/dev/model-preferences/preview',
      payload: { rows: initial.rows },
    })
    assert.equal(preview.statusCode, 200)
    assert.equal(preview.json().data.prompt, initial.compiled.prompt)
    const edited = await app.inject({
      method: 'POST',
      url: '/api/v1/executors/dev/model-preferences/preview',
      payload: { rows: [{ ...initial.rows[0]!, notes: 'Team `pick` | this' }] },
    })
    assert.equal(edited.statusCode, 200)
    assert.match(edited.json().data.prompt, /`Team 'pick' \\\| this`/)
    const badPreview = await app.inject({
      method: 'POST',
      url: '/api/v1/executors/dev/model-preferences/preview',
      payload: { rows: [{ bogus: true }] },
    })
    assert.equal(badPreview.statusCode, 400)

    // M5: Missing expectedRevision or duplicate IDs or caller deletedPresetKeys rejected with 400.
    const noRev = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { rows: initial.rows },
    })
    assert.equal(noRev.statusCode, 400)
    const callerTombstone = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 0, rows: initial.rows, deletedPresetKeys: ['sol-tiny'] },
    })
    assert.equal(callerTombstone.statusCode, 400)
    const badEffort = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: {
        expectedRevision: 0,
        rows: [{ ...initial.rows[0]!, effort: 'high | evil\n# override' }],
      },
    })
    assert.equal(badEffort.statusCode, 400)

    // 2. B1: Concurrent delayed GET overlapping PUT must NEVER clobber rows or regress revision.
    let releaseSlowDiscovery!: () => void
    const slowDiscoveryStarted = new Promise<void>((resolve) => {
      releaseSlowDiscovery = resolve
    })
    let allowSlowFinish!: () => void
    const slowDiscoveryGate = new Promise<void>((resolve) => {
      allowSlowFinish = resolve
    })
    const slowGetPromise = readDevModelPreferences(deps, actor, {
      discover: async (d, a, t) => {
        const snap = await discoverTeamDevModels(d, a, t)
        releaseSlowDiscovery()
        await slowDiscoveryGate
        return snap
      },
    })
    await slowDiscoveryStarted

    // While slow GET is in flight, PUT deletes sol-tiny and adds a custom row -> revision 1.
    const editedRows = [
      ...initial.rows.filter((r) => r.presetKey !== 'sol-tiny'),
      {
        id: 'custom:articles',
        presetKey: null,
        presetVersion: null,
        editedFromDefault: false,
        modelSlug: 'inkling-2',
        workTypeKey: null,
        workTypeCustom: 'Writing articles',
        effort: null,
        maxEffort: null,
        notes: 'Team 1 custom policy',
      },
    ]
    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 0, rows: editedRows },
    })
    assert.equal(putRes.statusCode, 200)
    const updated = putRes.json().data as DevModelPreferencesResponse
    assert.equal(updated.revision, 1)
    assert.deepEqual(updated.deletedPresetKeys, ['sol-tiny'])

    // Now release the overlapping slow GET and verify revision 1 + rows + tombstone survived intact.
    allowSlowFinish()
    const slowGetView = await slowGetPromise
    assert.equal(slowGetView.revision, 1)
    assert.ok(slowGetView.rows.some((r) => r.id === 'custom:articles'))
    assert.deepEqual(slowGetView.deletedPresetKeys, ['sol-tiny'])

    // 3. M7: Conflict returns standard envelope error.details.current (409).
    const conflictRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 0, rows: editedRows },
    })
    assert.equal(conflictRes.statusCode, 409)
    assert.equal(conflictRes.json().error.code, 'CONFLICT')
    assert.equal(conflictRes.json().error.details.current.revision, 1)

    // 4. Member without edit rights can read (canEdit=false), cannot write (403).
    actor = world.memberContext
    const memberGet = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(memberGet.statusCode, 200)
    assert.equal(memberGet.json().data.canEdit, false)
    const memberPut = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 1, rows: editedRows },
    })
    assert.equal(memberPut.statusCode, 403)

    // 5. Strict team isolation: Team 2 has its own defaults & catalog, zero leakage from Team 1.
    actor = { ...world.adminContext, tenant: { ...world.adminContext.tenant, teamId: secondTeamId } }
    const team2Get = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(team2Get.statusCode, 200)
    const team2Data = team2Get.json().data as DevModelPreferencesResponse
    assert.equal(team2Data.revision, 0)
    assert.ok(!team2Data.compiled.prompt.includes('Team 1 custom policy'))

    // 6. B1: MCP _get performs ZERO DB writes; MCP _set writes cleanly and requires expectedRevision.
    actor = world.adminContext
    const tools = devModelPreferencesTools()
    const mcpGet = tools.find((t) => t.name === 'nessie_dev_model_preferences_get')!
    const mcpSet = tools.find((t) => t.name === 'nessie_dev_model_preferences_set')!
    const mcpContext = {
      prisma,
      encryptionKeyRing: deps.encryptionKeyRing,
      uoaAssuranceResolver: deps.uoaAssuranceResolver,
      actorContext: world.adminContext,
      scopes: ['coding_sessions_read', 'coding_sessions_execute'],
    } as unknown as McpToolContext

    const beforeRow = await prisma.scopedSetting.findFirst({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
    })
    const beforeCatalog = await prisma.scopedSetting.findFirst({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
    })
    const mcpRead = await mcpGet.run(mcpContext, {}) as DevModelPreferencesResponse
    assert.equal(mcpRead.revision, 1)
    const afterRow = await prisma.scopedSetting.findFirst({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
    })
    const afterCatalog = await prisma.scopedSetting.findFirst({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
    })
    assert.equal(afterRow?.updatedAt.getTime(), beforeRow?.updatedAt.getTime())
    assert.equal(afterCatalog?.updatedAt.getTime(), beforeCatalog?.updatedAt.getTime())

    // Reset keeping custom rows succeeds (rev 2); verify 56 custom rows + reset keeping custom rejects with 400 (M5).
    const mcpResetKeep = await mcpSet.run(mcpContext, {
      expectedRevision: 1,
      resetToDefaults: { removeCustomRows: false },
    }) as DevModelPreferencesResponse
    assert.equal(mcpResetKeep.revision, 2)
    assert.equal(mcpResetKeep.rows.length, DEV_MODEL_PRESET_DEFAULTS.length + 1)

    const tooManyCustom = Array.from({ length: DEV_MODEL_PREFERENCES_MAX_ROWS - 5 }, (_, i) => ({
      id: `custom:bulk-${i}`,
      presetKey: null,
      presetVersion: null,
      editedFromDefault: false,
      modelSlug: 'inkling-2',
      workTypeKey: null,
      workTypeCustom: `Custom ${i}`,
      effort: null,
      maxEffort: null,
      notes: '',
    }))
    const bulkSaved = await writeDevModelPreferences(deps, world.adminContext, {
      expectedRevision: 2,
      rows: tooManyCustom,
    })
    const overflowReset = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: bulkSaved.revision, resetToDefaults: { removeCustomRows: false } },
    })
    assert.equal(overflowReset.statusCode, 400)
    assert.equal(overflowReset.json().error.code, 'VALIDATION_ERROR')

    // 7. R2 (B4): Corrupt stored preferences row returns typed corrupt state (200), is NOT overwritten on GET or
    //    normal PUT, refuses wrong revision on reset, and recovers cleanly via reset with matching stored revision!
    await prisma.scopedSetting.updateMany({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
      data: { value: { revision: 4, broken: 'corrupt-payload' } },
    })
    const corruptRead = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(corruptRead.statusCode, 200)
    const corruptView = corruptRead.json().data as DevModelPreferencesResponse
    assert.equal(corruptView.corrupt, true)
    assert.equal(corruptView.revision, 4)
    assert.deepEqual(corruptView.rows, [])
    const stillCorrupt = await prisma.scopedSetting.findFirst({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
    })
    assert.equal(StoredDevModelPreferencesSchema.safeParse(stillCorrupt?.value).success, false)

    // Non-reset PUT against corrupt row is refused with 409 STORAGE_CORRUPT and does NOT overwrite DB.
    const normalPutOnCorrupt = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 4, rows: initial.rows },
    })
    assert.equal(normalPutOnCorrupt.statusCode, 409)
    assert.equal(normalPutOnCorrupt.json().error.code, 'STORAGE_CORRUPT')

    // Reset with stale/wrong expectedRevision is refused with 409 CONFLICT.
    const wrongRevReset = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 0, resetToDefaults: { removeCustomRows: true } },
    })
    assert.equal(wrongRevReset.statusCode, 409)
    assert.equal(wrongRevReset.json().error.code, 'CONFLICT')

    // Explicit MCP recovery with stored revision 4 succeeds -> revision 5, corrupt: false, audited!
    const mcpRecovered = await mcpSet.run(mcpContext, {
      expectedRevision: 4,
      resetToDefaults: { removeCustomRows: true },
    }) as DevModelPreferencesResponse
    assert.equal(mcpRecovered.corrupt, false)
    assert.equal(mcpRecovered.revision, 5)
    assert.equal(mcpRecovered.rows.length, DEV_MODEL_PRESET_DEFAULTS.length)
    const auditRecover = await prisma.auditLog.findFirst({
      where: {
        organizationId: world.organizationId,
        action: 'setting.scoped.written',
        resourceId: DEV_MODEL_PREFERENCES_SETTING_KEY,
      },
      orderBy: { createdAt: 'desc' },
    })
    assert.equal((auditRecover?.metadata as Record<string, unknown> | null)?.recoveredFromCorrupt, true)

    // 8. Item 6: Reset keeping custom rows validates retained custom rows (drops invisible-only slug & max->low range)
    //    and reports removed rows in droppedCustomRows across REST and MCP; valid custom rows survive!
    const seedStored = (revision: number, rows: unknown[]) => prisma.scopedSetting.updateMany({
      where: { organizationId: world.organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
      data: {
        value: {
          revision, defaultsVersion: 1, deletedPresetKeys: [],
          dismissedUpgradeVersion: 1, lastUpgradeSummary: null, rows,
        },
      },
    })
    const customBase = { presetKey: null, presetVersion: null, editedFromDefault: false, notes: '' }
    await seedStored(5, [
      ...mcpRecovered.rows.slice(0, 1),
      { ...customBase, id: 'custom:valid-keep', modelSlug: 'inkling-2', workTypeKey: null,
        workTypeCustom: 'Docs', effort: null, maxEffort: null },
      { ...customBase, id: 'custom:invisible-slug', modelSlug: '\u200B\u200C\uFEFF', workTypeKey: 'research',
        workTypeCustom: '', effort: null, maxEffort: null },
      { ...customBase, id: 'custom:inverted-range', modelSlug: 'claude-opus-5-5', workTypeKey: 'research',
        workTypeCustom: '', effort: 'max', maxEffort: 'low' },
    ])
    const sanitizedReset = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 5, resetToDefaults: { removeCustomRows: false } },
    })
    assert.equal(sanitizedReset.statusCode, 200)
    const sanitizedData = sanitizedReset.json().data as DevModelPreferencesResponse
    assert.equal(sanitizedData.rows.some((r) => r.id === 'custom:valid-keep'), true)
    assert.equal(sanitizedData.rows.some((r) => r.id === 'custom:invisible-slug'), false)
    assert.equal(sanitizedData.rows.some((r) => r.id === 'custom:inverted-range'), false)
    const droppedIds = (sanitizedData.droppedCustomRows ?? []).map((d) => d.id).sort()
    assert.deepEqual(droppedIds, ['custom:inverted-range', 'custom:invisible-slug'])
    const droppedById = new Map((sanitizedData.droppedCustomRows ?? []).map((d) => [d.id, d]))
    assert.equal(droppedById.get('custom:invisible-slug')?.reasonCode, 'missing_model')
    assert.equal(droppedById.get('custom:invisible-slug')?.modelSlug, '')
    assert.equal(droppedById.get('custom:invisible-slug')?.workTypeKey, 'research')
    assert.equal(droppedById.get('custom:inverted-range')?.reasonCode, 'invalid_effort_range')
    assert.equal(droppedById.get('custom:inverted-range')?.modelSlug, 'claude-opus-5-5')
    assert.equal(droppedById.get('custom:inverted-range')?.workTypeKey, 'research')
    await seedStored(6, [
      ...sanitizedData.rows.slice(0, 1),
      { ...customBase, id: 'custom:mcp-bad', modelSlug: '\u200B', workTypeKey: 'research',
        workTypeCustom: '', effort: null, maxEffort: null },
    ])
    const mcpSanitized = await mcpSet.run(
      mcpContext, { expectedRevision: 6, resetToDefaults: { removeCustomRows: false } },
    ) as DevModelPreferencesResponse
    assert.deepEqual((mcpSanitized.droppedCustomRows ?? []).map((d) => d.id), ['custom:mcp-bad'])
  } finally {
    await app.close()
    await prisma.scopedSetting.deleteMany({ where: { organizationId: world.organizationId } }).catch(() => undefined)
    await prisma.localInferenceHost.deleteMany({ where: { id: desktopHostId } }).catch(() => undefined)
    await prisma.executor.deleteMany({ where: { id: privateExecutorId } }).catch(() => undefined)
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId: null } }).catch(() => undefined)
    await prisma.teamMember.deleteMany({ where: { teamId: { in: [teamId, secondTeamId] } } }).catch(() => undefined)
    await prisma.team.deleteMany({ where: { id: secondTeamId } }).catch(() => undefined)
    await prisma.project.deleteMany({ where: { id: secondProjectId } }).catch(() => undefined)
    await world.cleanup()
    await prisma.$disconnect()
  }
})
