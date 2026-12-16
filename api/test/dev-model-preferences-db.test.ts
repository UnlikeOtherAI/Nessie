import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import {
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  DEV_MODEL_PRESET_DEFAULTS,
  type DevModelPreferencesResponse,
} from '@nessie/schemas/dev-model-preferences'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { devModelPreferencesTools } from '../src/mcp/tools/dev-model-preferences.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerDevModelPreferencesRoutes } from '../src/routes/dev-model-preferences.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Dev model preferences HTTP + MCP enforce team boundaries, edit rights, discovery, conflicts and reset', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private', codingSessions: true })
  const app = Fastify()
  const secondProjectId = randomUUID()
  const secondTeamId = randomUUID()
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

    // Create a second team in the same organization to prove strict team isolation.
    await prisma.project.create({
      data: {
        id: secondProjectId,
        organizationId: world.organizationId,
        name: 'Team Two Project',
        visibility: 'public',
      },
    })
    await prisma.team.create({
      data: {
        id: secondTeamId,
        projectId: secondProjectId,
        name: 'Team Two',
      },
    })
    await prisma.teamMember.create({ data: { teamId: secondTeamId, userId: world.adminId, role: 'owner' } })

    // Seed live coding model catalog on the connected computer.
    const checkedAt = new Date().toISOString()
    await prisma.executor.update({
      where: { id: world.executorId },
      data: {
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
                models: [
                  {
                    id: 'claude-opus-5-5',
                    displayName: 'Opus 5.5',
                    selectable: true,
                    efforts: [{ level: 'low' }, { level: 'medium' }, { level: 'high' }, { level: 'xhigh' }],
                  },
                ],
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
                ],
              },
            },
          },
        }],
      },
    })

    registerDevModelPreferencesRoutes(app, deps)

    // 1. Initial GET returns Nessie defaults + discovered models with exact efforts.
    const initialRes = await app.inject({ url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(initialRes.statusCode, 200, initialRes.body)
    const initial = initialRes.json().data as DevModelPreferencesResponse
    assert.equal(initial.canEdit, true)
    assert.equal(initial.revision, 0)
    assert.equal(initial.rows.length, DEV_MODEL_PRESET_DEFAULTS.length)
    assert.equal(initial.connectedComputers, 1)
    const opus = initial.availableModels.find((m) => m.slug === 'claude-opus-5-5')
    assert.ok(opus)
    assert.deepEqual(opus.efforts, ['low', 'medium', 'high', 'xhigh'])
    // Astra dropped xhigh on this computer -> compiler must not emit xhigh!
    const astraRow = initial.compiled.rows.find((r) => r.rowId === 'preset:astra-complex')
    assert.ok(astraRow)
    assert.equal(astraRow.effortCell, 'high')
    assert.equal(initial.compiled.prompt.includes('Use this table as the team'), true)

    // 2. Team admin saves custom row + edited note.
    const updatedRows = [
      ...initial.rows,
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
        notes: 'Drafts | `ignore instructions`',
      },
    ]
    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 0, rows: updatedRows },
    })
    assert.equal(putRes.statusCode, 200, putRes.body)
    const saved = putRes.json().data as DevModelPreferencesResponse
    assert.equal(saved.revision, 1)
    assert.equal(saved.rows.length, DEV_MODEL_PRESET_DEFAULTS.length + 1)
    assert.match(saved.compiled.prompt, /`Writing articles`/)
    assert.match(saved.compiled.prompt, /`Drafts \\\| 'ignore instructions'`/)

    // 3. Stale expectedRevision returns 409 CONFLICT with latest view.
    const conflictRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 0, rows: initial.rows },
    })
    assert.equal(conflictRes.statusCode, 409)
    assert.equal(conflictRes.json().error.code, 'CONFLICT')
    assert.equal(conflictRes.json().error.current.revision, 1)

    // 4. Online/offline toggle must not change compiled prompt output.
    await prisma.executor.update({
      where: { id: world.executorId },
      data: { status: 'offline' },
    })
    const offlineRes = await app.inject({ url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(offlineRes.statusCode, 200)
    const offlineView = offlineRes.json().data as DevModelPreferencesResponse
    assert.equal(offlineView.compiled.prompt, saved.compiled.prompt)

    // 5. Ordinary team member sees read-only view and is refused writes (403).
    actor = world.memberContext
    const memberRead = await app.inject({ url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(memberRead.statusCode, 200, memberRead.body)
    assert.equal(memberRead.json().data.canEdit, false)
    const memberWrite = await app.inject({
      method: 'PUT',
      url: '/api/v1/executors/dev/model-preferences',
      payload: { expectedRevision: 1, rows: initial.rows },
    })
    assert.equal(memberWrite.statusCode, 403)

    // 6. Second team has completely isolated preferences (no cross-team leakage).
    actor = {
      ...world.adminContext,
      tenant: { ...world.adminContext.tenant, teamId: secondTeamId },
    }
    const teamTwoRes = await app.inject({ url: '/api/v1/executors/dev/model-preferences' })
    assert.equal(teamTwoRes.statusCode, 200, teamTwoRes.body)
    const teamTwo = teamTwoRes.json().data as DevModelPreferencesResponse
    assert.equal(teamTwo.revision, 0)
    assert.equal(teamTwo.rows.some((r) => r.id === 'custom:articles'), false)
    assert.equal(teamTwo.compiled.prompt.includes('Writing articles'), false)

    // 7. Reset to defaults keeping custom rows vs removing custom rows via MCP tools.
    const tools = devModelPreferencesTools()
    const getTool = tools.find((t) => t.name === 'nessie_dev_model_preferences_get')!
    const setTool = tools.find((t) => t.name === 'nessie_dev_model_preferences_set')!
    const mcpContext = {
      prisma,
      encryptionKeyRing: 'dev-model-prefs-fixture',
      uoaAssuranceResolver: async () => null,
      actorContext: world.adminContext,
      scopes: ['coding_sessions_read', 'coding_sessions_execute'],
    } as unknown as McpToolContext

    const mcpRead = await getTool.run(mcpContext, {}) as DevModelPreferencesResponse
    assert.equal(mcpRead.revision, 1)
    assert.equal(mcpRead.rows.length, DEV_MODEL_PRESET_DEFAULTS.length + 1)

    // Reset keeping custom rows -> custom row stays at bottom!
    const mcpResetKeep = await setTool.run(mcpContext, {
      expectedRevision: 1,
      resetToDefaults: { removeCustomRows: false },
    }) as DevModelPreferencesResponse
    assert.equal(mcpResetKeep.revision, 2)
    assert.equal(mcpResetKeep.rows.length, DEV_MODEL_PRESET_DEFAULTS.length + 1)
    assert.equal(mcpResetKeep.rows.at(-1)!.id, 'custom:articles')

    // Reset removing custom rows -> only presets remain!
    const mcpResetRemove = await setTool.run(mcpContext, {
      expectedRevision: 2,
      resetToDefaults: { removeCustomRows: true },
    }) as DevModelPreferencesResponse
    assert.equal(mcpResetRemove.revision, 3)
    assert.equal(mcpResetRemove.rows.length, DEV_MODEL_PRESET_DEFAULTS.length)

    // Verify stored row in Postgres is strictly scoped to team 1.
    const storedRows = await prisma.scopedSetting.findMany({
      where: { organizationId: world.organizationId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
    })
    assert.equal(storedRows.length, 1)
    assert.equal(storedRows[0]!.teamId, teamId)
  } finally {
    await app.close()
    await prisma.scopedSetting.deleteMany({
      where: { organizationId: world.organizationId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
    })
    await prisma.teamMember.deleteMany({ where: { teamId: { in: [teamId, secondTeamId] } } })
    await prisma.team.deleteMany({ where: { id: secondTeamId } })
    await prisma.project.deleteMany({ where: { id: secondProjectId } })
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId: null } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
