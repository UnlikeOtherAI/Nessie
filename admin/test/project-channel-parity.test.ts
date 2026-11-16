import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { surfaceScreen } from '../src/navigation/surface-lookup'
import { fileURLToPath } from 'node:url'

const source = (path: string): string => readFileSync(
  fileURLToPath(new URL(`../src/${path}`, import.meta.url)),
  'utf8',
)

test('project navigation reuses project avatars and its overflow opens the project’s Settings', () => {
  const menu = source('layouts/admin-shell/projects-menu/buildProjectsMenuModel.tsx')
  const nav = source('layouts/admin-shell/ProjectsSidebarNav.tsx')

  assert.match(menu, /import \{ ProjectAvatar \}/)
  assert.match(menu, /<ProjectAvatar/)
  // Editing a project and deleting it are Settings › General's now: the one
  // row opens Settings, and nothing destructive sits beside opening a project
  // (projects-menu-model.test.ts holds the menu to that one row).
  assert.match(menu, /label: t\('overhaul\.projectSettings'\)/)
  assert.match(nav, /navigate\(projectSettingsPath\(projectId\), \{ replace: inside \}\)/)
})

test('the Projects menu lists a project the way the Channels menu lists one', () => {
  const projectsMenu = source('layouts/admin-shell/projects-menu/buildProjectsMenuModel.tsx')
  const channelsMenu = [
    source('layouts/admin-shell/channels-menu/rows.tsx'),
    source('layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx'),
  ].join('\n')

  // A project is its picture, its name, a chevron, a star and a "⋯" in both,
  // and both say so as a model the one sidebar menu draws — so a project row
  // is the same size, weight and shape wherever it is listed.
  for (const menu of [projectsMenu, channelsMenu]) {
    assert.match(menu, /<ProjectAvatar/)
    assert.match(menu, /emphasis: 'strong'/)
    assert.match(menu, /mode: 'toggle'/)
    assert.match(menu, /\('projects\.actionsFor', \{ name: project\.name \}\)/)
    assert.match(menu, /'sidebar\.unstar' : 'sidebar\.star'/)
    // Starred sits above the list it draws from.
    // The Channels menu's header also says what is waiting under it when folded.
    assert.match(
      menu,
      /header: \{ icon: 'star' as const, label: t(\.shell)?\('sidebar\.starred'\)(, unread: waitingIn\(starred\))? \}/,
    )
    assert.ok(menu.indexOf("id: 'starred'") < menu.indexOf("id: 'projects'"), 'Starred is listed above Projects')
  }

  // Starring promotes a project out of the list below rather than copying it,
  // exactly as the Channels sidebar lifts a starred channel or project.
  assert.match(
    projectsMenu,
    /const unstarredProjects = activeProjects\.filter\(\(project\) => !starredProjectIds\.has\(project\.id\)\)/,
  )
  assert.match(projectsMenu, /unstarredProjects\.map\(\(project\) => projectRow\(project, 'projects'\)\)/)
  assert.match(
    source('layouts/admin-shell/useSidebarTree.ts'),
    /\.filter\(\(project\) => !starredProjectIds\.has\(project\.id\)\)/,
  )
})

test('every project section is reachable from the Projects sidebar', () => {
  const sections = source('navigation/project-sections.ts')
  // `projectSections(...)` is what the Projects menu builds a project's rows
  // from.
  const projectSectionRows = source('layouts/admin-shell/projects-menu/project-section-items.tsx')
  const surfaces = source('navigation/surfaces.ts')

  // The sidebar is now the only doorway to a project's sections, so the list it
  // renders has to name every routed section (AGENTS.md -> "Rule zero").
  for (const id of [
    'overview', 'board', 'docs', 'dashboards', 'settings',
  ]) {
    assert.ok(sections.includes(`id: '${id}'`), `project-sections is missing ${id}`)
  }
  // Computers is a section of Settings, not of the project.
  assert.ok(!sections.includes(`id: 'executors'`), 'project-sections still lists Computers')
  // ... and the router has to answer every path the list produces.
  // The board owns a viewport-filling surface because it has two native
  // scrollers; the remaining project tabs retain the document surface. Both
  // route entries still have to cover every sidebar doorway.
  assert.ok(surfaces.includes('(?:\\/board)?$'), 'project board route is missing')
  for (const section of ['backlog', 'insights', 'docs', 'dashboards', 'settings']) {
    assert.equal(surfaceScreen(`/projects/project-id/${section}`)?.section, 'projects')
  }
  assert.match(projectSectionRows, /projectSections\(\{ assignedWorkCount, knowledgeCount, projectId \}\)/)
})

test('the one project header opens Settings › People from its Members button', () => {
  const header = source('components/features/projects/ProjectPageHeader.tsx')
  const projectView = source('pages/project/ProjectView.tsx')

  assert.match(header, /label: t\('boardView\.members', \{ count: project\.memberCount \}\)/)
  // No members dialog: People is managed in one place.
  assert.doesNotMatch(header, /MembersDialog/)
  assert.match(header, /navigate\(projectSettingsPath\(projectId, 'people'\), \{ replace: onSettings \}\)/)
  // Props are asserted individually rather than as one line: the project view
  // also passes the board switcher into the header's `tabs` slot, so the call
  // spans several lines. What matters is that it is the shared header, driven
  // by the same actions and project.
  assert.match(projectView, /<ProjectPageHeader/)
  // The board spends no header slot on Members — it is a row in that screen's
  // own Configure menu — so it supplies its actions as a function and takes
  // the doorway the header hands it. Every other project section still gets
  // the header's own Members action.
  assert.match(projectView, /actions=\{onBoard \? openMembers => boardActions\(openMembers\)/)
  // A managed board creates tickets in its provider. It keeps Configure and
  // Members in this shared header without offering native ticket creation.
  assert.match(projectView, /\.filter\(action => action\.id !== 'new-task' \|\| !board\?\.managedSourceId\) : \[\]\}/)
  assert.match(projectView, /membersAction=\{!onBoard\}/)
  assert.match(header, /typeof actions === 'function' \? actions\(openMembers\) : actions/)
  assert.match(projectView, /label: t\('boardView\.members', \{ count: project\.memberCount \}\)/)
  assert.match(projectView, /project=\{project\}/)
})
