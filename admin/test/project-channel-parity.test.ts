import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const source = (path: string): string => readFileSync(
  fileURLToPath(new URL(`../src/${path}`, import.meta.url)),
  'utf8',
)

test('project navigation reuses project avatars and its overflow opens the project’s Settings', () => {
  // The project tile (avatar + name + "⋯" menu) lives in ProjectRow.tsx,
  // one row per project owning its own menu state; ProjectsSidebarNav.tsx is
  // the orchestrator that renders one per project (06-F5).
  const row = source('layouts/admin-shell/ProjectRow.tsx')

  assert.match(row, /import \{ ProjectAvatar \}/)
  assert.match(row, /<ProjectAvatar/)
  const menu = row.slice(row.indexOf('className="admin-sidebar-menu admin-sidebar-menu-project'))
  // Editing a project and deleting it are Settings › General's now: the one
  // row opens Settings, and nothing destructive sits beside opening a project.
  assert.match(menu, /t\('overhaul\.projectSettings', \{ ns: 'shell' \}\)/)
  assert.doesNotMatch(menu, />\s*Edit\s*</)
  assert.doesNotMatch(menu, />\s*Delete\s*</)
  assert.doesNotMatch(menu, />\s*Members\s*</)
  assert.match(row, /navigate\(projectSettingsPath\(project\.id\), \{ replace: isActive \}\)/)
})

test('the Projects sidebar draws a project the way the Channels menu lists one', () => {
  const projectsNav = source('layouts/admin-shell/ProjectsSidebarNav.tsx')
  const projectRow = source('layouts/admin-shell/ProjectRow.tsx')
  const projectSectionRows = source('layouts/admin-shell/ProjectSectionRows.tsx')
  const channelsMenu = [
    source('layouts/admin-shell/channels-menu/rows.tsx'),
    source('layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx'),
  ].join('\n')

  // A project is its picture, its name, a chevron, a star and a "⋯" in both.
  // The Channels menu says so as a model the one sidebar menu draws
  // (channels-menu-model.test.ts); the Projects sidebar's own row markup is
  // split across ProjectRow.tsx (the tile) and ProjectSectionRows.tsx (its
  // sections/boards) (06-F5).
  assert.match(projectRow, /from '\.\.\/\.\.\/components\/primitives\/ProjectAvatar'/)
  assert.match(projectRow, /admin-sb-item sidebar-project-tile group/)
  assert.match(projectRow, /className="sidebar-project-link"/)
  assert.match(projectRow, /sidebar-row-star/)
  assert.match(projectSectionRows, /admin-sb-item sidebar-child group/)
  // The disclosure chevron is shared, not a per-sidebar glyph.
  assert.match(projectRow, /SidebarTreeChevron/)
  assert.match(projectSectionRows, /SidebarTreeChevron/)

  assert.match(channelsMenu, /<ProjectAvatar/)
  assert.match(channelsMenu, /star: star\('project', project\.id, project\.name,/)
  assert.match(channelsMenu, /label: t\.shell\('projects\.actionsFor', \{ name: project\.name \}\)/)

  // Starred sits above the list it draws from, in both.
  assert.match(projectsNav, /title=\{t\('sidebar\.starred'\)\}/)
  assert.match(projectsNav, /<polygon points="12 2 15\.09 8\.26 22 9\.27/)
  assert.match(channelsMenu, /header: \{ icon: 'star' as const, label: t\.shell\('sidebar\.starred'\) \}/)
  assert.ok(
    channelsMenu.indexOf("id: 'starred'") < channelsMenu.indexOf("id: 'projects'"),
    'Starred is listed above Projects',
  )
  assert.ok(
    projectsNav.indexOf("title={t('sidebar.starred')}") < projectsNav.indexOf("title={t('navigation.projects')}"),
    'Starred is drawn above Projects',
  )

  // Starring promotes a project out of the list below rather than copying it,
  // exactly as the Channels sidebar lifts a starred channel or project.
  assert.match(
    projectsNav,
    /const unstarredProjects = projects\.filter\(\(project\) => !starredProjectIds\.has\(project\.id\)\)/,
  )
  assert.match(projectsNav, /unstarredProjects\.map\(\(project\) => renderProjectRow\(project, 'projects'\)\)/)
  assert.match(
    source('layouts/admin-shell/useSidebarTree.ts'),
    /\.filter\(\(project\) => !starredProjectIds\.has\(project\.id\)\)/,
  )
})

test('every project section is reachable from the Projects sidebar', () => {
  const sections = source('navigation/project-sections.ts')
  // `projectSections(...)` is called from ProjectSectionRows.tsx, the
  // Projects sidebar's per-project section list (06-F5).
  const projectSectionRows = source('layouts/admin-shell/ProjectSectionRows.tsx')
  const surfaces = source('navigation/surfaces.ts')

  // The sidebar is now the only doorway to a project's sections, so the list it
  // renders has to name every routed section (AGENTS.md -> "Rule zero").
  for (const id of [
    'overview', 'board', 'backlog', 'insights', 'docs', 'dashboards', 'settings',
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
  assert.match(surfaces, /backlog\|insights\|docs\|dashboards\|settings\)/)
  assert.match(projectSectionRows, /projectSections\(\{ assignedWorkCount, isScrum, knowledgeCount, projectId \}\)/)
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
  assert.match(projectView, /actions=\{onBoard \? boardActions : \[\]\}/)
  assert.match(projectView, /membersAction=\{!onBoard\}/)
  assert.match(header, /typeof actions === 'function' \? actions\(openMembers\) : actions/)
  assert.match(projectView, /label: t\('boardView\.members', \{ count: project\.memberCount \}\)/)
  assert.match(projectView, /project=\{project\}/)
})

test('the project action menu stays above its portal dismiss layer', () => {
  const styles = source('styles.css')
  assert.match(styles, /\.admin-sidebar-menu\.fixed\s*\{\s*z-index:\s*61;/)
})
