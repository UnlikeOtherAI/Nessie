import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { investigationFixture } from './investigation-publication.fixture.js'

type CheckpointRow = { id: string; generation: number; reason: string; note: string; runId: string
  sources: unknown; consumedByRunId: string | null }

/** Real chart resolution, room grant and dataset loader against local storage and in-memory Prisma rows. */
export const narrativeFixture = async (t: TestContext, ids?: Parameters<typeof investigationFixture>[0]) => {
  const h = investigationFixture(ids)
  const { context, deps, payload, source, first, followup } = h
  const root = await mkdtemp(join(tmpdir(), 'nessie-narrative-chart-'))
  const previous = process.env.NESSIE_STORAGE_LOCAL_PATH
  process.env.NESSIE_STORAGE_LOCAL_PATH = root
  t.after(async () => {
    if (previous === undefined) delete process.env.NESSIE_STORAGE_LOCAL_PATH
    else process.env.NESSIE_STORAGE_LOCAL_PATH = previous
    await rm(root, { recursive: true, force: true })
  })
  const { organizationId, teamId } = payload.actorContext.tenant
  const fetchedAt = '2026-11-01T12:00:00.000Z'
  const embedId = '77777777-0000-4000-8000-000000000001'
  const sourceId = '77777777-0000-4000-8000-000000000002'
  const dashboardId = '77777777-0000-4000-8000-000000000003'
  const widgetId = '77777777-0000-4000-8000-000000000004'
  const columns = [{ key: 'month', label: 'Month', type: 'string', nullable: false },
    { key: 'orders', label: 'Orders', type: 'number', nullable: false }]
  const setValue = (value: number) => writeFile(join(root, 'orders.json'), JSON.stringify({
    schemaVersion: 1, fetchedAt, columns, rows: [{ month: 'October', orders: value }] }))
  await setValue(623)
  Object.assign(first, { metadata: { authorship: 'person' } })
  Object.assign(followup, { metadata: { authorship: 'person', investigation: { selection: {
    kind: 'chart', messageId: source.id, embedId, period: 'October', fetchedAt,
  } } } })
  Object.assign(source, { metadata: { dashboardEmbeds: [{ embedId }] },
    thread: { channelId: context.channel.id, channel: source.thread.channel } })
  const chart = { audienceGrant: true }
  const dashboard = { id: dashboardId, projectId: 'finance', project: { archivedAt: null },
    presentation: { filters: [], insights: [], attributions: [], style: 'executive' }, organizationId }
  const widget = { id: widgetId, kind: 'timeseries', schemaVersion: 1, sourceId, dashboardId, dashboard,
    spec: { schemaVersion: 1, kind: 'timeseries', sourceId, presentation: { title: 'Order volume' },
      binding: { x: 'month', series: [{ key: 'orders', label: 'Orders' }] } },
    source: { kind: 'http', latestDatasetId: 'orders', outputColumns: columns,
      lastValidatedAt: new Date(fetchedAt), lastErrorCode: null, refreshMode: 'manual', intervalMinutes: null } }
  const checkpoints = new Map<string, CheckpointRow>()
  const parents = new Map<string, string>()
  Object.assign(deps.prisma, {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findFirst: async () => ({ role: 'admin' }) },
    project: { count: async () => 1, findUnique: async () => ({ teamId }) },
    team: { count: async () => 1 }, channelMember: { count: async () => 1 },
    channel: { findFirst: async () => ({ organizationId, projectId: 'other', members: [] }), findMany: async () => [] },
    dashboard: { findFirst: async () => dashboard },
    dashboardGrant: { findFirst: async () => chart.audienceGrant ? { id: 'room-grant' } : null },
    operationReceipt: {
      findUnique: async () => ({
        organizationId,
        status: 'live',
        payload: { id: 'embed-1', widgetId, mode: 'live', targetType: 'message', targetId: source.id, widgetSnapshotId: null },
      }),
      findFirst: async () => ({
        organizationId,
        status: 'live',
        payload: { id: 'embed-1', widgetId, mode: 'live', targetType: 'message', targetId: source.id, widgetSnapshotId: null },
      }),
    },
    dashboardWidget: { findFirst: async () => widget, findMany: async () => [{ sourceId }] },
    dashboardSourceMaterial: { findMany: async () => [] }, dashboardVersion: { findMany: async () => [] },
    dashboardDataSource: { findFirst: async () => widget.source },
    dashboardDataset: { findFirst: async () => ({ attachmentId: 'orders', fetchedAt: new Date(fetchedAt) }) },
    run: { ...deps.prisma.run, findFirst: async ({ where }: { where: { id: string } }) => ({
      id: where.id, continuationOfRunId: parents.get(where.id) ?? null, restartOfRunId: null,
      checkpoint: checkpoints.get(where.id),
    }) },
    runCheckpoint: {
      upsert: async ({ create }: { create: CheckpointRow }) => {
        const row = { ...create, id: create.runId, consumedByRunId: null }
        checkpoints.set(row.runId, row)
        return row
      },
      findFirst: async ({ where }: { where: { consumedByRunId: string } }) =>
        [...checkpoints.values()].find(row => row.consumedByRunId === where.consumedByRunId),
      findMany: async () => [],
      updateMany: async ({ where, data }: { where: { id: string }; data: { consumedByRunId: string } }) => {
        const row = checkpoints.get(where.id)
        if (!row || row.consumedByRunId) return { count: 0 }
        row.consumedByRunId = data.consumedByRunId
        parents.set(data.consumedByRunId, row.runId)
        return { count: 1 }
      },
    },
    runCheckpointDisclosureSource: { findMany: async () => [] },
  })
  Object.assign(deps.prisma.runBasisScope, { findMany: async () => [] })
  Object.assign(deps.prisma.toolCall, { findMany: async () => [] })
  Object.assign(deps.prisma.attachment, { findUnique: async () => ({ organizationId, storageKey: 'orders.json' }) })
  return { ...h, checkpoints, parents, chart, setValue }
}
