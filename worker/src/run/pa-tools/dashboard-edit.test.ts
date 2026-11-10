import assert from 'node:assert/strict'
import test from 'node:test'
import { DashboardRevisionConflictError, DashboardServiceError } from '@nessie/dashboard'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { DashboardToolServices } from './dashboard-context.js'
import {
  applyAgentDelta, idForToolMutation, renderDashboardAuthoringState, runDashboardDeltaTool,
  runDashboardWidgetMoveTool,
} from './dashboard-edit.js'

const dashboardId = '00000000-0000-4000-8000-000000000001'
const context = (): BuiltinToolRuntimeContext => ({
  channel: { dashboardId }, run: { id: 'run-1' }, toolCallId: 'call-1',
} as BuiltinToolRuntimeContext)

/** A run with a local acting member, so the tool reaches the dashboard service. */
const toolContext = (): BuiltinToolRuntimeContext => ({
  ...context(),
  actorContext: { tenant: { organizationId: 'org', teamId: 'team' },
    actor: { actorType: 'user', actorId: 'user' }, actionContext: {} },
  realtimeTransport: { publishWs: async () => undefined },
} as unknown as BuiltinToolRuntimeContext)

const actorPrisma = {
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  user: { findUnique: async () => ({ uoaSub: null }) },
  organizationMember: { findFirst: async () => ({ role: 'member' }) },
}

const sourceId = '00000000-0000-4000-8000-0000000000aa'
const widgetId = (index: number): string => `00000000-0000-4000-8000-00000000010${index}`
const storedWidget = (index: number, kind: 'stat' | 'table', title: string) => ({
  id: widgetId(index), kind, sourceId, lockedAt: null,
  spec: { schemaVersion: 1, sourceId, kind, presentation: { title },
    binding: kind === 'stat' ? { value: 'revenue' } : { columns: [{ key: 'quarter', label: 'Quarter' }] } },
})

/** The service's two calls a move makes, over one in-memory dashboard. */
const dashboardServices = (widgets: unknown[]) => {
  const state = { layout: { lg: [], md: [], sm: [] } as unknown, revision: 3, writes: [] as unknown[] }
  const services = {
    prisma: actorPrisma,
    getDashboardWithWidgets: async () => ({ id: dashboardId, revision: state.revision, layout: state.layout, widgets }),
    applyDelta: async (_context: unknown, input: { operations: { type: string; layout?: unknown }[] }) => {
      state.writes.push(input)
      for (const operation of input.operations) {
        if (operation.type === 'set_layout') state.layout = operation.layout
      }
      state.revision += 1
      return { replayed: false, dashboard: { revision: state.revision } }
    },
  } as unknown as DashboardToolServices
  return { services, state }
}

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

test('a rows move saves one set_layout for all three breakpoints and ends with the design check', async () => {
  const { services, state } = dashboardServices(
    [storedWidget(1, 'stat', 'Revenue'), storedWidget(2, 'stat', 'Orders'), storedWidget(3, 'table', 'Accounts')])
  const ctx = toolContext()
  const result = await runDashboardWidgetMoveTool(ctx, { dashboardId, rows: [
    { widgetIds: [widgetId(1), widgetId(2)] },
    { widgetIds: [widgetId(3)], height: 12 },
  ] }, services)

  assert.equal(result.outputPreview, 'Arranged 3 widgets in 2 rows.\nDesign check: no findings.')
  assert.deepEqual(state.writes, [{
    dashboardId, baseRevision: 3, mutationId: idForToolMutation(ctx, 'mutation'), runId: 'run-1',
    operations: [{ type: 'set_layout', layout: {
      lg: [
        { widgetId: widgetId(1), x: 0, y: 0, w: 6, h: 4 },
        { widgetId: widgetId(2), x: 6, y: 0, w: 6, h: 4 },
        { widgetId: widgetId(3), x: 0, y: 4, w: 12, h: 12 },
      ],
      md: [
        { widgetId: widgetId(1), x: 0, y: 0, w: 4, h: 4 },
        { widgetId: widgetId(2), x: 4, y: 0, w: 4, h: 4 },
        { widgetId: widgetId(3), x: 0, y: 4, w: 8, h: 12 },
      ],
      sm: [
        { widgetId: widgetId(1), x: 0, y: 0, w: 4, h: 4 },
        { widgetId: widgetId(2), x: 0, y: 4, w: 4, h: 4 },
        { widgetId: widgetId(3), x: 0, y: 8, w: 4, h: 12 },
      ],
    } }],
  }])
})

test('rows that cannot be laid out are refused in words and write nothing', async () => {
  const widgets = [storedWidget(1, 'stat', 'Revenue'), storedWidget(3, 'table', 'Accounts')]
  const { services, state } = dashboardServices(widgets)
  const move = (args: Record<string, unknown>) =>
    runDashboardWidgetMoveTool(toolContext(), { dashboardId, ...args }, services)

  assert.equal((await move({ rows: [{ widgetIds: [widgetId(1)] }] })).outputPreview,
    `Rows must place every widget, and "Accounts" (${widgetId(3)}) is in none. Add it to a row.`)
  assert.match((await move({ rows: [{ widgetIds: [widgetId(1), widgetId(3)], height: 3 }] })).outputPreview,
    /^Row 1 height 3 does not fit "Accounts": a table widget is 5 to 30 grid rows tall\./)
  assert.match((await move({ rows: [{ widgets: [widgetId(1), widgetId(3)] }] })).outputPreview,
    /^rows must be \[\{ widgetIds: \[widgetId, \.\.\.\], widths\?, height\? \}\], top to bottom: /)

  const one = /^Send exactly one of rows or rects/
  assert.match((await move({})).outputPreview, one)
  assert.match((await move({ rows: [{ widgetIds: [widgetId(1), widgetId(3)] }], rects: [] })).outputPreview, one)
  assert.deepEqual(state.writes, [])
})

test('a rects move keeps its exact placement and derived breakpoints, and reports what it looks like', async () => {
  const { services, state } = dashboardServices(
    [storedWidget(1, 'stat', 'Revenue'), storedWidget(3, 'table', 'Accounts')])
  const rects = [
    { widgetId: widgetId(1), x: 0, y: 0, w: 12, h: 4 },
    { widgetId: widgetId(3), x: 2, y: 4, w: 10, h: 5 },
  ]
  const result = await runDashboardWidgetMoveTool(toolContext(), { dashboardId, rects }, services)

  assert.deepEqual((state.writes[0] as { operations: unknown[] }).operations, [{ type: 'set_layout', layout: {
    lg: rects,
    md: [{ widgetId: widgetId(1), x: 0, y: 0, w: 8, h: 4 }, { widgetId: widgetId(3), x: 0, y: 4, w: 8, h: 5 }],
    sm: [{ widgetId: widgetId(1), x: 0, y: 0, w: 4, h: 4 }, { widgetId: widgetId(3), x: 0, y: 4, w: 4, h: 5 }],
  } }])
  assert.equal(result.outputPreview, [
    'Rearranged 2 widgets.',
    'Design check: 3 findings',
    '- row_not_filled: Grid rows y=4-8 leave columns x=0-1 empty beside "Accounts". Fill the width: widen a '
      + 'widget there or add one, as dashboard_widget_move rows does.',
    '- table_too_short: "Accounts" is 5 grid rows (208 px) tall. Make the table at least 6 rows.',
    '- stat_too_wide: "Revenue" is 12 columns wide. Put two to four number cards side by side.',
  ].join('\n'))
})

test('a delta result ends with the design check of the dashboard after the change', async () => {
  const { services } = dashboardServices([storedWidget(1, 'stat', 'Revenue')])
  const change = { dashboardId, baseRevision: 3, operations: [{ type: 'set_metadata', title: 'Overview' }] }
  assert.equal((await runDashboardDeltaTool(toolContext(), change, services)).outputPreview, [
    `Dashboard ${dashboardId} is at revision 4. The change is visible live.`,
    'Design check: 1 finding',
    '- unplaced_widget: "Revenue" is not on the large layout. Place it with dashboard_widget_move rows.',
  ].join('\n'))

  // The change is committed; a failed re-read must not read as a failed change.
  const unreadable = { ...services, getDashboardWithWidgets: async () => { throw new Error('gone') } } as
    unknown as DashboardToolServices
  assert.equal((await runDashboardDeltaTool(toolContext(), change, unreadable)).outputPreview,
    `Dashboard ${dashboardId} is at revision 5. The change is visible live.\n`
    + 'Design check unavailable; dashboard_read gives it.')
})

test('authoring inspection exposes exact widget IDs and revision for later delta edits', () => {
  const state = renderDashboardAuthoringState({ id: dashboardId, title: 'Overview', projectId: 'project', revision: 7,
    layout: { lg: [] }, presentation: { style: 'executive' }, widgets: [{ id: 'widget-1',
      sourceId: 'source-1', lockedAt: new Date(), spec: { kind: 'table' } }] } as never)
  assert.deepEqual(JSON.parse(state), { dashboardId, title: 'Overview', projectId: 'project', revision: 7,
    layout: { lg: [] }, presentation: { style: 'executive' }, widgets: [{ widgetId: 'widget-1',
      sourceId: 'source-1', locked: true, definition: { kind: 'table' } }] })
})
