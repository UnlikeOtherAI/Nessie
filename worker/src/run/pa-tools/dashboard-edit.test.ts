import assert from 'node:assert/strict'
import test from 'node:test'
import { DashboardRevisionConflictError, DashboardServiceError } from '@nessie/dashboard'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { DashboardToolServices } from './dashboard-context.js'
import { applyAgentDelta, idForToolMutation, renderDashboardAuthoringState, runDashboardDeltaTool } from './dashboard-edit.js'

const dashboardId = '00000000-0000-4000-8000-000000000001'
const context = (): BuiltinToolRuntimeContext => ({
  channel: { dashboardId }, run: { id: 'run-1' }, toolCallId: 'call-1',
} as BuiltinToolRuntimeContext)

test('one dashboard delta retry keeps its mutation identity; separate calls stay distinct', () => {
  assert.equal(idForToolMutation(context(), 'mutation'), idForToolMutation(context(), 'mutation'))
  assert.notEqual(idForToolMutation(context(), 'widget'), idForToolMutation(context(), 'mutation'))
  assert.notEqual(idForToolMutation({ ...context(), toolCallId: 'call-2' }, 'mutation'),
    idForToolMutation(context(), 'mutation'))
})

test('a coherent delta preserves the read revision and run attribution and publishes once', async () => {
  const writes: unknown[] = []
  const events: unknown[] = []
  const ctx = { ...context(), realtimeTransport: { publishWs: async (...args: unknown[]) => events.push(args) } } as
    unknown as BuiltinToolRuntimeContext
  let replayed = false
  const services = { applyDelta: async (_context: unknown, input: unknown) => {
    writes.push(input)
    return { replayed, dashboard: { revision: 8 } }
  } } as unknown as DashboardToolServices
  const input = { dashboardId, baseRevision: 7, operations: [{ type: 'set_presentation',
    presentation: { filters: [], insights: [], attributions: [], style: 'executive' } }], runId: 'untrusted-run' } as const
  await applyAgentDelta(ctx, {} as never, services, input as never)
  replayed = true
  await applyAgentDelta(ctx, {} as never, services, input as never)
  assert.equal(events.length, 1)
  assert.deepEqual(writes[0], { ...input, mutationId: idForToolMutation(ctx, 'mutation'), runId: 'run-1' })
  assert.deepEqual(events[0], [[{ kind: 'dashboard', dashboardId }],
    { event: 'dashboard.updated', data: { dashboardId, revision: 8 } }])
})

test('a dashboard conversation cannot send edits to another dashboard', async () => {
  await assert.rejects(() => applyAgentDelta(context(), {} as never, {} as DashboardToolServices,
    { dashboardId: 'another', baseRevision: 1, operations: [], runId: 'run-1' }), /own dashboard/)
})

test('an agent delta cannot unlock a person-locked widget before reaching any service', async () => {
  const result = await runDashboardDeltaTool(context(), { dashboardId, baseRevision: 1,
    operations: [{ type: 'set_widget_lock', widgetId: dashboardId, locked: false }] }, {} as DashboardToolServices)
  assert.match(result.outputPreview, /Only a person can lock or unlock/)
  assert.doesNotMatch(result.outputPreview, /revision conflict|Read dashboard_read/)
})

test('permission refusals preserve their explanation; only stale revisions recommend rereading', async () => {
  const ctx = { ...context(), actorContext: { tenant: { organizationId: 'org', teamId: 'team' },
    actor: { actorType: 'user', actorId: 'user' }, actionContext: {} } } as unknown as BuiltinToolRuntimeContext
  for (const error of [new DashboardServiceError(403, 'DASHBOARD_FORBIDDEN', 'You cannot edit this dashboard.'),
    new DashboardRevisionConflictError(2)]) {
    const services = {
      prisma: {
        organization: { findUnique: async () => ({ externalOrgId: null }) },
        user: { findUnique: async () => ({ uoaSub: null }) },
        organizationMember: { findFirst: async () => ({ role: 'member' }) },
      },
      applyDelta: async () => { throw error },
    } as unknown as DashboardToolServices
    const result = await runDashboardDeltaTool(ctx, { dashboardId, baseRevision: 1,
      operations: [{ type: 'set_metadata', title: 'Overview' }] }, services)
    if (error instanceof DashboardRevisionConflictError) {
      assert.match(result.outputPreview, /Read dashboard_read again before reconciling a revision conflict/)
    } else {
      assert.equal(result.outputPreview, error.message)
    }
  }
})

test('authoring inspection exposes exact widget IDs and revision for later delta edits', () => {
  const state = renderDashboardAuthoringState({ id: dashboardId, title: 'Overview', projectId: 'project', revision: 7,
    layout: { lg: [] }, presentation: { style: 'executive' }, widgets: [{ id: 'widget-1',
      sourceId: 'source-1', lockedAt: new Date(), spec: { kind: 'table' } }] } as never)
  assert.deepEqual(JSON.parse(state), { dashboardId, title: 'Overview', projectId: 'project', revision: 7,
    layout: { lg: [] }, presentation: { style: 'executive' }, widgets: [{ widgetId: 'widget-1',
      sourceId: 'source-1', locked: true, definition: { kind: 'table' } }] })
})
