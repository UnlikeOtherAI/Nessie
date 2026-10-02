import assert from 'node:assert/strict'
import test from 'node:test'
import { DashboardPresentationSchema, WidgetDefinitionSchema } from '@nessie/schemas'
import { changedDashboardWidgets } from '../src/components/features/dashboards/useDashboardChanges'
import type { DashboardDetailRecord } from '../src/facades/dashboards/hooks'
import { channelConversationPath } from '../src/lib/channel-route'
import { surfaceParent, surfaceScreen } from '../src/navigation/surface-lookup'
import { reviveDashboardLayoutDraft } from '../src/components/features/dashboards/dashboard-layout-draft'

const id = '33333333-3333-4333-8333-000000000001'
const spec = WidgetDefinitionSchema.parse({ schemaVersion: 1, kind: 'stat', sourceId: id,
  presentation: { title: 'Deliveries' }, binding: { value: 'count' } })
const dashboard: DashboardDetailRecord = {
  id, projectId: id, title: 'Delivery', description: null, revision: 1,
  createdBy: id, createdByType: 'user', updatedAt: '2026-10-02T00:00:00.000Z',
  presentation: DashboardPresentationSchema.parse({}), layout: { lg: [], md: [], sm: [] },
  widgets: [{ id, dashboardId: id, sourceId: id, kind: 'stat', schemaVersion: 1, spec, lockedAt: null }],
}

test('restored manual layouts preserve their original revision and never adopt a later agent edit', () => {
  const stored = { layout: dashboard.layout, revision: 7 }
  assert.deepEqual(reviveDashboardLayoutDraft(JSON.parse(JSON.stringify(stored))), stored)
  assert.deepEqual(reviveDashboardLayoutDraft(dashboard.layout), { layout: dashboard.layout, revision: 0 })
  assert.equal(reviveDashboardLayoutDraft({ layout: 'invalid', revision: 7 }), null)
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
