import assert from 'node:assert/strict'
import test from 'node:test'

import type { DashboardContext } from '../src/services/dashboards.js'
import { DashboardAccessError } from '../src/access.js'
import {
  applyDashboardDelta,
  DashboardRevisionConflictError,
} from '../src/services/dashboard-deltas.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const dashboardId = '00000000-0000-4000-8000-000000000003'
const projectId = '00000000-0000-4000-8000-000000000004'
const mutationId = '00000000-0000-4000-8000-000000000004'
const sourceId = '00000000-0000-4000-8000-000000000007'
const channelId = '00000000-0000-4000-8000-000000000008'

const createContext = (
  sourceBasis?: { scopeType: string; scopeId: string }[], integrated = false, projectArchived = false,
) => {
  let revision = 2
  let title = 'Untitled dashboard'
  let layout = { lg: [], md: [], sm: [] }
  let presentation = { attributions: [], filters: [], insights: [], style: 'standard' }
  let updateClaims = 0
  const mutations = new Map<string, {
    baseRevision: number
    operations: unknown
    revision: number
  }>()
  const persistedDeltas: { runId?: string | null }[] = []
  const persistedVersions: { runId?: string | null }[] = []
  const dashboard = {
    archivedAt: null,
    createdBy: userId,
    id: dashboardId,
    organizationId,
    projectId,
  }
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findFirst: async () => ({ role: 'member', deactivatedAt: null }) },
    dashboard: {
      findFirst: async (input: { include?: unknown; select?: unknown }) => input.include
        ? { ...dashboard, title, layout, presentation, revision, widgets: [] }
        : { ...dashboard, title, layout, presentation, revision },
      findUnique: async () => ({ revision }),
      update: async (input: { data: { title: string; layout: typeof layout; presentation: typeof presentation } }) => {
        title = input.data.title
        layout = input.data.layout
        presentation = input.data.presentation
        return { id: dashboardId, title, layout, presentation, revision }
      },
      updateMany: async (input: { where: { revision: number } }) => {
        if (input.where.revision !== revision) return { count: 0 }
        revision += 1
        updateClaims += 1
        return { count: 1 }
      },
    },
    dashboardDataSource: {
      findFirst: async () => ({
        kind: sourceBasis ? 'static' : 'http',
        material: sourceBasis ? { id: 'material' } : null,
        outputColumns: [{ key: 'value', label: 'Value', type: 'number', nullable: false }],
      }),
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.includes(sourceId) ? [{
          id: sourceId, kind: sourceBasis ? 'static' : 'http',
          material: sourceBasis ? { id: 'material', accessBasis: sourceBasis } : null,
        }] : [],
    },
    channel: {
      findMany: async () => integrated ? [{ id: channelId }] : [],
      updateMany: async () => ({ count: integrated ? 1 : 0 }),
    },
    thread: { updateMany: async () => ({ count: integrated ? 1 : 0 }) },
    project: {
      count: async () => 0,
      findUnique: async (input: { where: { id: string } }) => input.where.id === projectId
        ? { id: projectId, archivedAt: projectArchived ? new Date() : null }
        : null,
    },
    dashboardDelta: {
      create: async (input: { data: { mutationId: string; revision: number; runId?: string | null } }) => {
        mutations.set(input.data.mutationId, {
          baseRevision: (input.data as { baseRevision: number }).baseRevision,
          operations: (input.data as { operations: unknown }).operations,
          revision: input.data.revision,
        })
        persistedDeltas.push(input.data)
        return input.data
      },
      findUnique: async (input: { where: { dashboardId_mutationId: { mutationId: string } } }) =>
        mutations.get(input.where.dashboardId_mutationId.mutationId) ?? null,
    },
    dashboardGrant: { findMany: async () => [] },
    dashboardVersion: {
      findMany: async () => [],
      upsert: async () => ({}),
      create: async (input: { data: { runId?: string | null } }) => {
        persistedVersions.push(input.data)
        return {}
      },
    },
    dashboardWidget: {
      findMany: async () => [],
      create: async () => { throw new Error('not used') },
      delete: async () => { throw new Error('not used') },
      update: async () => { throw new Error('not used') },
    },
    $transaction: async <T>(callback: (tx: unknown) => Promise<T>) => callback(prisma),
  }
  const context = {
    actor: { organizationId, role: 'member' as const, userId },
    membership: {
      selectedTeamId: channelId,
      isProjectInSelectedTeam: async () => true,
      canReadKnowledgePageVersion: async () => false,
      canReadMessage: async () => false,
      isChannelMember: async () => false,
      // The dashboard's audience is its project's members, and this actor is one.
      isProjectMember: async () => true,
      isTeamMember: async () => false,
      subjectsForActor: async () => [],
    },
    prisma,
  } as unknown as DashboardContext
  return {
    context,
    persistedDeltas: () => persistedDeltas,
    persistedVersions: () => persistedVersions,
    updateClaims: () => updateClaims,
  }
}

const layoutDelta = (id: string, baseRevision = 2) => ({
  baseRevision,
  dashboardId,
  mutationId: id,
  operations: [{ layout: { lg: [], md: [], sm: [] }, type: 'set_layout' as const }],
  schemaVersion: 1 as const,
})

test('archived projects reject dashboard deltas before claiming a revision', async () => {
  const fake = createContext(undefined, false, true)
  await assert.rejects(
    () => applyDashboardDelta(fake.context, layoutDelta(mutationId)),
    (error: unknown) => error instanceof DashboardAccessError && error.decision.reason === 'denied',
  )
  assert.equal(fake.updateClaims(), 0)
  assert.deepEqual(fake.persistedDeltas(), [])
})

test('agent dashboard deltas retain the run that made the auditable change', async () => {
  const fake = createContext()
  const runId = '00000000-0000-4000-8000-000000000006'

  await applyDashboardDelta(
    fake.context,
    layoutDelta(mutationId),
    { authorType: 'agent', runId },
  )

  assert.equal(fake.persistedDeltas()[0]?.runId, runId)
  assert.equal(fake.persistedVersions()[0]?.runId, runId)
})

test('dashboard deltas are atomic, replayable, and reject stale writers', async () => {
  const fake = createContext()
  const first = await applyDashboardDelta(fake.context, layoutDelta(mutationId))

  assert.deepEqual(first, {
    dashboard: {
      id: dashboardId,
      title: 'Untitled dashboard',
      layout: { lg: [], md: [], sm: [] },
      presentation: { attributions: [], filters: [], insights: [], style: 'standard' },
      revision: 3,
    },
    replayed: false,
  })
  assert.equal(fake.updateClaims(), 1)

  const replay = await applyDashboardDelta(fake.context, layoutDelta(mutationId))
  assert.equal(replay.replayed, true)
  assert.equal(replay.dashboard.revision, 3)
  assert.equal(fake.updateClaims(), 1)

  await assert.rejects(
    () => applyDashboardDelta(
      fake.context,
      layoutDelta('00000000-0000-4000-8000-000000000005'),
    ),
    (error: unknown) => error instanceof DashboardRevisionConflictError && error.currentRevision === 3,
  )
  assert.equal(fake.updateClaims(), 1)
})

test('dashboard delta replay rejects reused mutation ids with different edits', async () => {
  const fake = createContext()

  await applyDashboardDelta(fake.context, layoutDelta(mutationId))

  await assert.rejects(
    () => applyDashboardDelta(fake.context, {
      ...layoutDelta(mutationId),
      operations: [{
        presentation: { attributions: [], filters: [], insights: [], style: 'executive' as const },
        type: 'set_presentation' as const,
      }],
    }),
    /already used for a different edit/,
  )
  assert.equal(fake.updateClaims(), 1)
})

test('metadata names the current dashboard once, trims it, and refuses stale or different replays', async () => {
  const fake = createContext()
  const delta = { ...layoutDelta(mutationId), operations: [{ type: 'set_metadata', title: '  Přehled dodávek  ' }] }
  const applied = await applyDashboardDelta(fake.context, delta, { authorType: 'agent' })
  assert.equal(applied.dashboard.id, dashboardId)
  assert.equal(applied.dashboard.title, 'Přehled dodávek')
  assert.equal(applied.dashboard.revision, 3)
  const replay = await applyDashboardDelta(fake.context, delta, { authorType: 'agent' })
  assert.equal(replay.replayed, true)
  assert.equal(replay.dashboard.title, 'Přehled dodávek')
  assert.equal(fake.updateClaims(), 1)
  assert.equal(fake.persistedDeltas().length, 1)
  assert.equal(fake.persistedVersions().length, 1)
  await assert.rejects(() => applyDashboardDelta(fake.context, { ...delta,
    mutationId: '00000000-0000-4000-8000-000000000009',
    operations: [{ type: 'set_metadata', title: 'Stale title' }],
  }), DashboardRevisionConflictError)
  await assert.rejects(() => applyDashboardDelta(fake.context, { ...delta,
    operations: [{ type: 'set_metadata', title: 'Different replay' }],
  }), /already used for a different edit/)
  assert.equal(fake.updateClaims(), 1)
})

test('metadata refuses blank, oversized titles and unsupported fields before claiming a revision', async () => {
  const fake = createContext()
  for (const operation of [
    { type: 'set_metadata', title: '   ' },
    { type: 'set_metadata', title: 'x'.repeat(121) },
    { type: 'set_metadata', title: 'Valid', projectId },
  ]) {
    await assert.rejects(() => applyDashboardDelta(fake.context, {
      ...layoutDelta(mutationId), operations: [operation],
    }))
  }
  assert.equal(fake.updateClaims(), 0)
})

test('an agent cannot release a human widget lock through the delta path', async () => {
  const fake = createContext()
  await assert.rejects(() => applyDashboardDelta(fake.context, {
    ...layoutDelta(mutationId), operations: [{ type: 'set_widget_lock', widgetId: sourceId, locked: false }],
  }, { authorType: 'agent' }), /Only a person may change a widget lock/)
})

test('every source scope must cover the audience, including presentation-only sources', async () => {
  const withAttribution = {
    ...layoutDelta(mutationId), operations: [{ type: 'set_presentation' as const,
      presentation: { attributions: [{ sourceId, visible: true }], filters: [], insights: [], style: 'standard' as const },
    }],
  }
  const mixedPrivate = createContext([
    { scopeType: 'organization', scopeId: organizationId }, { scopeType: 'user', scopeId: userId },
  ])
  await assert.rejects(() => applyDashboardDelta(mixedPrivate.context, withAttribution), /cannot be shown/)
  await assert.rejects(() => applyDashboardDelta(createContext([]).context, withAttribution), /no verified audience/)
  const projectPublic = createContext([{ scopeType: 'project', scopeId: projectId }])
  await applyDashboardDelta(projectPublic.context, withAttribution)
  const sameDashboardChat = createContext([{ scopeType: 'channel', scopeId: channelId }], true)
  await applyDashboardDelta(sameDashboardChat.context, withAttribution)
  const otherChat = createContext([{ scopeType: 'channel', scopeId: channelId }])
  await assert.rejects(() => applyDashboardDelta(otherChat.context, withAttribution), /cannot be shown/)
})
