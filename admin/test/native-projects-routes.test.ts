import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { NATIVE_PROJECTS_SECTIONS } from '@nessie/screen-bar'
import { buildProjectsMenuModel } from '../src/layouts/admin-shell/projects-menu/buildProjectsMenuModel'
import {
  isNativeProjectsRoute,
  nativeProjectsSectionOf,
  replacesNativeProjectsLocation,
} from '../src/navigation/native-projects-routes'

test('native-projects-routes resolves Projects, Knowledge, Search, News, and Feedback routes', () => {
  assert.equal(nativeProjectsSectionOf('/projects', false), 'menu')
  assert.equal(nativeProjectsSectionOf('/projects', true), 'directory')
  assert.equal(nativeProjectsSectionOf('/projects/directory', false), 'directory')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/board?board=b1', false), 'board')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/backlog', false), 'backlog')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/insights', false), 'insights')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/docs', false), 'docs')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/docs/tables', false), 'tables')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/dashboards/d1', false), 'dashboard')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/architecture?show=ignored', false), 'architecture')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/architecture/findings/f1', false), 'architectureFinding')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/settings?section=people', false), 'settings')
  assert.equal(nativeProjectsSectionOf('/projects/proj-1/boards/b1/settings?tab=columns', false), 'boardSettings')
  assert.equal(nativeProjectsSectionOf('/knowledge-base/latest', false), 'knowledge')
  assert.equal(nativeProjectsSectionOf('/search?query=test&mode=semantic', false), 'search')
  assert.equal(nativeProjectsSectionOf('/news?tab=news', false), 'news')
  assert.equal(nativeProjectsSectionOf('/feedback', false), 'feedback')
})

test('native-projects-routes keeps Swift ProjectsSection in lockstep with NATIVE_PROJECTS_SECTIONS', () => {
  const swift = readFileSync(
    join(import.meta.dirname, '../../mobile/modules/nessie-chat/ios/Projects/ProjectsRoute.swift'),
    'utf8',
  )
  const body = swift.match(/enum ProjectsSection[^]*?\n}/)?.[0] ?? ''
  const cases = [...body.matchAll(/^\s*case (\w+)$/gm)].map((match) => match[1])
  assert.deepEqual(cases, [...NATIVE_PROJECTS_SECTIONS])
})

test('isNativeProjectsRoute gates by advertised sections and query params', () => {
  const allSections = new Set<string>(NATIVE_PROJECTS_SECTIONS)
  assert.equal(isNativeProjectsRoute('/projects/directory', new Set()), false)
  assert.equal(isNativeProjectsRoute('/projects/directory', new Set(['menu'])), false)
  assert.equal(isNativeProjectsRoute('/projects/directory', allSections), true)
  assert.equal(isNativeProjectsRoute('/projects/proj-1/board?view=invalid', allSections), false)
  assert.equal(isNativeProjectsRoute('/projects/proj-1/dashboards/d1/designer', allSections), true)
})

test('replacesNativeProjectsLocation replaces in-place within one project or query switch', () => {
  assert.equal(replacesNativeProjectsLocation('/projects/p1/board?board=a', '/projects/p1/board?board=b'), true)
  assert.equal(replacesNativeProjectsLocation('/projects/p1/board', '/projects/p1/backlog'), true)
  assert.equal(replacesNativeProjectsLocation('/projects/p1/dashboards', '/projects/p1/architecture'), true)
  assert.equal(replacesNativeProjectsLocation('/projects/p1/board', '/projects/p2/board'), false)
})

test('buildProjectsMenuModel assigns a folder icon to Browse all projects for column alignment', () => {
  const model = buildProjectsMenuModel({
    activeBoardParam: null,
    assignedWorkByProjectId: {},
    collapsedBoardProjectIds: new Set(),
    collapsedDashboardProjectIds: new Set(),
    collapsedDocsProjectIds: new Set(),
    currentProjectId: undefined,
    currentSectionId: 'projects',
    expandedProjectIds: new Set(),
    knowledgeByProjectId: {},
    onCreateBoard: () => {},
    onCreateProject: () => {},
    onOpenProjectSettings: () => {},
    onToggleStar: () => {},
    pathname: '/projects',
    picture: 20,
    projectPath: (id) => `/projects/${id}`,
    projects: [],
    projectsState: { status: 'ready' },
    showBoardSelection: false,
    starredProjectIds: new Set(),
    t: ((key: string) => key) as never,
    token: null,
  })
  const projectsGroup = model.groups.find((group) => group.id === 'projects')
  const dirRow = projectsGroup?.items.items.find((item) => item.id === 'directory')
  assert.deepEqual(dirRow && dirRow.kind === 'row' ? dirRow.leading : undefined, { icon: 'folder' })
})
