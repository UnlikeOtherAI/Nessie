import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const source = (path: string): string => readFileSync(
  fileURLToPath(new URL(`../src/${path}`, import.meta.url)),
  'utf8',
)

test('project navigation reuses project avatars and exposes only edit/delete in its overflow', () => {
  // The project tile (avatar + name + "⋯" menu) lives in ProjectRow.tsx,
  // one row per project owning its own menu state; ProjectsSidebarNav.tsx is
  // the orchestrator that renders one per project (06-F5).
  const row = source('layouts/admin-shell/ProjectRow.tsx')

  assert.match(row, /import \{ ProjectAvatar \}/)
  assert.match(row, /<ProjectAvatar/)
  const menu = row.slice(row.indexOf('className="admin-sidebar-menu admin-sidebar-menu-project'))
  assert.match(menu, /t\('projects\.edit'\)/)
  assert.match(menu, /t\('projects\.delete'\)/)
  assert.doesNotMatch(menu, />\s*Members\s*</)
  assert.doesNotMatch(menu, />\s*Settings\s*</)
})

test('the Projects sidebar is built from the same rows as the Channels sidebar', () => {
  const projectsNav = source('layouts/admin-shell/ProjectsSidebarNav.tsx')
  const projectRow = source('layouts/admin-shell/ProjectRow.tsx')
  const projectSectionRows = source('layouts/admin-shell/ProjectSectionRows.tsx')
  const channelsProjects = source('layouts/admin-shell/SidebarProjectsSection.tsx')
  const channelsStarred = source('layouts/admin-shell/SidebarStarredSection.tsx')

  // One row component and one section header for both sidebars, so a project
  // row is the same size, weight and shape wherever it is drawn. The Projects
  // sidebar's own row markup is split across ProjectRow.tsx (the tile) and
  // ProjectSectionRows.tsx (its sections/boards), so both stand in for what
  // used to be one file (06-F5).
  assert.match(projectRow, /from '\.\.\/\.\.\/components\/primitives\/ProjectAvatar'/)
  assert.match(projectRow, /admin-sb-item sidebar-project-tile group/)
  assert.match(projectRow, /className="sidebar-project-link"/)
  assert.match(projectRow, /sidebar-row-star/)
  assert.match(projectSectionRows, /admin-sb-item sidebar-child group/)
  // The disclosure chevron is shared, not a per-sidebar glyph.
  assert.match(projectRow, /SidebarTreeChevron/)
  assert.match(projectSectionRows, /SidebarTreeChevron/)

  assert.match(channelsProjects, /from '\.\/SidebarMenuSection'/)
  assert.match(channelsProjects, /admin-sb-item sidebar-project-tile group/)
  assert.match(channelsProjects, /className="sidebar-project-link"/)
  assert.match(channelsProjects, /admin-sb-item sidebar-child group/)
  assert.match(channelsProjects, /sidebar-row-star/)
  assert.match(channelsProjects, /SidebarTreeChevron/)

  // Starred sits above the list it draws from, in both sidebars.
  for (const nav of [projectsNav, channelsStarred]) {
    assert.match(nav, /title=\{t\('sidebar\.starred'\)\}/)
    assert.match(nav, /<polygon points="12 2 15\.09 8\.26 22 9\.27/)
  }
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
    'overview', 'board', 'backlog', 'insights', 'docs', 'dashboards', 'executors', 'settings',
  ]) {
    assert.ok(sections.includes(`id: '${id}'`), `project-sections is missing ${id}`)
  }
  // ... and the router has to answer every path the list produces.
  // The board owns a viewport-filling surface because it has two native
  // scrollers; the remaining project tabs retain the document surface. Both
  // route entries still have to cover every sidebar doorway.
  assert.ok(surfaces.includes('(?:\\/board)?$'), 'project board route is missing')
  assert.match(surfaces, /backlog\|insights\|docs\|dashboards\|executors\|settings/)
  assert.match(projectSectionRows, /projectSections\(\{ assignedWorkCount, isScrum, knowledgeCount, projectId \}\)/)
})

test('the project header is shared by both project doorways and opens the shared members popup', () => {
  const header = source('components/features/projects/ProjectPageHeader.tsx')
  const projectView = source('pages/project/ProjectView.tsx')
  const channelOverview = source('pages/channels/ChannelProjectOverviewPage.tsx')

  assert.match(header, /label: t\('boardView\.members', \{ count: project\.memberCount \}\)/)
  assert.match(header, /<ProjectMembersDialog/)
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
  assert.match(channelOverview, /<ProjectPageHeader project=\{project\}/)
})

test('the project action menu stays above its portal dismiss layer', () => {
  const styles = source('styles.css')
  assert.match(styles, /\.admin-sidebar-menu\.fixed\s*\{\s*z-index:\s*61;/)
})
