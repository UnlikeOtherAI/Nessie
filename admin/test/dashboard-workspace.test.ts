import assert from 'node:assert/strict'
import test from 'node:test'
import { DashboardPresentationSchema, WidgetDefinitionSchema } from '@nessie/schemas'
import { changedDashboardWidgets } from '../src/components/features/dashboards/useDashboardChanges'
import type { DashboardDetailRecord } from '../src/facades/dashboards/hooks'
import { channelConversationPath } from '../src/lib/channel-route'
import { surfaceParent, surfaceScreen } from '../src/navigation/surface-lookup'
import { layoutSignature } from '../src/components/features/dashboards/useDashboardLayoutAutosave'

const id = '33333333-3333-4333-8333-000000000001'
const spec = WidgetDefinitionSchema.parse({ schemaVersion: 1, kind: 'stat', sourceId: id,
  presentation: { title: 'Deliveries' }, binding: { value: 'count' } })
const dashboard: DashboardDetailRecord = {
  id, projectId: id, title: 'Delivery', description: null, revision: 1,
  createdBy: id, createdByType: 'user', updatedAt: '2026-10-02T00:00:00.000Z',
  presentation: DashboardPresentationSchema.parse({}), layout: { lg: [], md: [], sm: [] },
  widgets: [{ id, dashboardId: id, sourceId: id, kind: 'stat', schemaVersion: 1, spec, lockedAt: null }],
}

test('an arrangement is the same layout whatever order its rects and keys arrived in', () => {
  const rect = { widgetId: id, x: 0, y: 0, w: 4, h: 4 }
  const other = { widgetId: '33333333-3333-4333-8333-000000000002', x: 4, y: 0, w: 4, h: 4 }
  const stored = { lg: [rect, other], md: [], sm: [] }
  const dragged = { lg: [other, { h: 4, w: 4, y: 0, x: 0, widgetId: id }], md: [], sm: [] }
  assert.equal(layoutSignature(stored), layoutSignature(dragged), 'a grid echo of the stored layout saves nothing')
  assert.notEqual(layoutSignature(stored), layoutSignature({ ...stored, lg: [{ ...rect, y: 4 }, other] }))
})

test('live following ignores revision replay and another dashboard, then finds changed definitions and layout', () => {
  const changed = { ...dashboard, widgets: [{ ...dashboard.widgets[0]!, spec: { ...spec,
    presentation: { ...spec.presentation, title: 'Delivered this week' } } }] }
  assert.deepEqual(changedDashboardWidgets(dashboard, changed), [])
  assert.deepEqual(changedDashboardWidgets(dashboard, { ...changed, revision: 2, id: 'other' }), [])
  assert.deepEqual(changedDashboardWidgets(dashboard, { ...changed, revision: 2 }), [id])
  assert.deepEqual(changedDashboardWidgets(dashboard, { ...dashboard, revision: 2,
    layout: { ...dashboard.layout, sm: [{ widgetId: id, x: 0, y: 4, w: 4, h: 6 }] } }), [id])
  assert.deepEqual(changedDashboardWidgets(dashboard, { ...dashboard, revision: 2, widgets: [] }), [])
})

test('integrated conversation tools and replies keep one dashboard home across layout modes', () => {
  const channel = { id: 'channel', projectId: 'project', dashboardId: 'dashboard' }
  const home = channelConversationPath(channel)
  assert.equal(home, '/projects/project/dashboards/dashboard/designer')
  assert.equal(channelConversationPath({ ...channel, dashboardId: null }), '/channels/channel')
  for (const suffix of ['/tools/browser', '/replies/message']) {
    assert.equal(surfaceParent(`${home}${suffix}`)?.pathname, home)
    assert.equal(surfaceScreen(`${home}${suffix}`, 'single')?.depth, 4)
    assert.deepEqual(surfaceScreen(`${home}${suffix}`, 'split'), surfaceScreen(home, 'split'))
  }
})
