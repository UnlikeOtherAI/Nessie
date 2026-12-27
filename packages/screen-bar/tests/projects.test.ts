import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NATIVE_PROJECTS_SECTIONS,
  isComposePage,
  nativeProjectsQueryAllowed,
  projectsSectionForLayout,
} from '../src/index'

test('projectsSectionForLayout resolves every Projects route cleanly', () => {
  const pid = '11111111-1111-4111-8111-111111111111'
  const bid = '22222222-2222-4222-8222-222222222222'
  assert.equal(projectsSectionForLayout('/projects', false), 'menu')
  assert.equal(projectsSectionForLayout('/projects', true), 'directory')
  assert.equal(projectsSectionForLayout('/projects/directory', false), 'directory')
  assert.equal(projectsSectionForLayout(`/projects/shared-boards/${bid}`, false), 'sharedBoard')
  assert.equal(projectsSectionForLayout(`/projects/security/${pid}`, false), 'securityProject')
  assert.equal(projectsSectionForLayout(`/projects/security/${pid}/findings/${bid}`, false), 'securityFinding')
  assert.equal(projectsSectionForLayout(`/projects/${pid}`, false), 'overview')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/board`, false), 'board')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/backlog`, false), 'backlog')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/insights`, false), 'insights')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/docs`, false), 'docs')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/docs/spaces/${bid}`, false), 'docs')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/docs/spaces/${bid}/items/a/b`, false), 'docs')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/docs/tables`, false), 'tables')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/docs/tables/import`, false), 'tables')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/docs/tables/${bid}`, false), 'tables')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/docs/tables/${bid}/rows/row-1`, false), 'tables')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/dashboards`, false), 'dashboards')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/dashboards/${bid}`, false), 'dashboard')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/dashboards/${bid}/designer`, false), 'dashboard')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/architecture`, false), 'architecture')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/architecture/findings/${bid}`, false), 'architectureFinding')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/settings`, false), 'settings')
  assert.equal(projectsSectionForLayout(`/projects/${pid}/boards/${bid}/settings`, false), 'boardSettings')
  assert.equal(projectsSectionForLayout('/knowledge-base', false), 'knowledge')
  assert.equal(projectsSectionForLayout('/knowledge-base/latest', false), 'knowledge')
  assert.equal(projectsSectionForLayout('/knowledge-base/shared-with-me', false), 'knowledge')
  assert.equal(projectsSectionForLayout(`/knowledge-base/agents/${pid}`, false), 'knowledge')
  assert.equal(projectsSectionForLayout(`/knowledge-base/spaces/${bid}/items/a`, false), 'knowledge')
  assert.equal(projectsSectionForLayout('/knowledge-base/views/tables', false), 'knowledge')
  assert.equal(projectsSectionForLayout(`/knowledge-base/tables/${bid}`, false), 'knowledge')
  assert.equal(projectsSectionForLayout('/search', false), 'search')
  assert.equal(projectsSectionForLayout('/news', false), 'news')
  assert.equal(projectsSectionForLayout('/feedback', false), 'feedback')
  assert.equal(projectsSectionForLayout(`/browser-window/${bid}`, false), 'browserWindow')
  assert.equal(projectsSectionForLayout('/browser-window/session-1', false), null)
  assert.equal(projectsSectionForLayout('/channels', false), null)
})

test('nativeProjectsQueryAllowed validates section queries and isComposePage admits native Projects', () => {
  const pid = '11111111-1111-4111-8111-111111111111'
  const bid = '22222222-2222-4222-8222-222222222222'
  assert.equal(nativeProjectsQueryAllowed('board', 'board=1&view=list'), true)
  assert.equal(nativeProjectsQueryAllowed('board', 'view=invalid'), false)
  assert.equal(nativeProjectsQueryAllowed('architecture', 'tab=findings&show=undecided&by=rule&in=layers&severity=high'), true)
  assert.equal(nativeProjectsQueryAllowed('securityProject', `review=${bid}&track=architecture&q=login`), true)
  assert.equal(nativeProjectsQueryAllowed('architecture', 'section=people'), false)
  assert.equal(nativeProjectsQueryAllowed('settings', 'section=people'), true)
  assert.equal(nativeProjectsQueryAllowed('settings', 'section=unknown'), false)
  assert.equal(nativeProjectsQueryAllowed('boardSettings', 'tab=columns'), true)
  assert.equal(nativeProjectsQueryAllowed('boardSettings', 'tab=bogus'), false)
  assert.equal(nativeProjectsQueryAllowed('directory', 'cursor=abc&limit=20'), true)
  assert.equal(nativeProjectsQueryAllowed('directory', 'unknown=1'), false)
  assert.equal(isComposePage('/projects/directory'), true)
  assert.equal(isComposePage(`/projects/${pid}/board?board=${bid}&view=board`), true)
  assert.equal(isComposePage(`/projects/${pid}/settings?section=boards`), true)
  assert.equal(isComposePage('/knowledge-base/latest'), true)
  assert.equal(isComposePage('/search?query=hello&mode=semantic'), true)
  assert.equal(isComposePage('/news?tab=news'), true)
  assert.equal(isComposePage('/feedback'), true)
  assert.equal(isComposePage(`/projects/${pid}/dashboards/${bid}/designer`), true)
  assert.equal(NATIVE_PROJECTS_SECTIONS.length, 22)
})
