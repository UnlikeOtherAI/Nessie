import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readAdminSource = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), 'utf8')

test('dashboard screens expose an inline ScreenHeader rename doorway backed by set_metadata delta', () => {
  const page = readAdminSource('pages/project/ProjectDashboardPage.tsx')
  const workspace = readAdminSource('components/features/dashboards/DashboardWorkspacePanel.tsx')
  const hooks = readAdminSource('facades/dashboards/hooks.ts')

  assert.match(hooks, /export const useRenameDashboard =/)
  assert.match(hooks, /\/api\/v1\/integrations\/dashboards\/\$\{dashboardId\}\/deltas/)
  assert.match(hooks, /type: 'set_metadata', title/)

  assert.match(page, /useRenameDashboard\(/)
  assert.match(page, /rename=\{canEdit \? \{/)
  assert.match(page, /onOpenDesigner=\{!archived \?/)

  assert.match(workspace, /useRenameDashboard\(/)
  assert.match(workspace, /rename=\{dashboardData && canEdit \? \{/)
})

test('AddWidgetPanel surfaces a doorway to Apps & connections via useOpenRoute when no sources exist', () => {
  const panel = readAdminSource('components/features/dashboards/AddWidgetPanel.tsx')

  assert.match(panel, /useOpenRoute/)
  assert.match(panel, /data-testid="add-widget-no-sources"/)
  assert.match(panel, /navigate\('\/admin\/apps'\)/)
  assert.match(panel, /disabled=\{hasNoSources\}/)
})
