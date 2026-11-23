import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { catalogText } from './support/localization-assertions.js'
import type { ProjectRecord } from '../src/lib/api-client'
import {
  parseExpandedProjectIds,
  retainExpandedProjectIds,
  serializeExpandedProjectIds,
} from '../src/layouts/admin-shell/projects-nav-expansion'

const source = (path: string): string => readFileSync(
  fileURLToPath(new URL(`../src/${path}`, import.meta.url)),
  'utf8',
)

const projects = (ids: string[]): ProjectRecord[] => ids.map((id) => ({ id } as ProjectRecord))

const sidebar = source('layouts/admin-shell/ProjectsSidebarNav.tsx')
const expansion = source('layouts/admin-shell/projects-menu/useProjectsMenuExpansion.ts')
const sectionItems = source('layouts/admin-shell/projects-menu/project-section-items.tsx')

// What the menu holds for a given project and its boards — the rows, where
// each leads, which is current — is asserted on the model in
// projects-menu-model.test.ts. What is here is where it is remembered and how
// it is wired.

test('expanded project state accepts only serialized project ids', () => {
  assert.deepEqual([...parseExpandedProjectIds('["p-a", 7, "p-a", null]')], ['p-a'])
  assert.deepEqual([...parseExpandedProjectIds('not-json')], [])
  assert.deepEqual([...parseExpandedProjectIds('{"p-a":true}')], [])
  assert.deepEqual([...parseExpandedProjectIds(null)], [])
})

test('expanded project state removes deleted projects before persisting', () => {
  const retained = retainExpandedProjectIds(new Set(['p-a', 'gone', 'p-b']), projects(['p-a', 'p-b']))

  assert.deepEqual([...retained], ['p-a', 'p-b'])
  assert.equal(serializeExpandedProjectIds(retained), '["p-a","p-b"]')
})

test('every open/closed state of the Projects menu is written to a store that outlives the tab', () => {
  // Four id sets of its own — which projects have their sections open, and
  // which have the boards inside Board, dashboards or documents inside Docs, *closed*
  // — plus Starred's fold, which is the shell's starredCollapsed. The Projects
  // title does not fold.
  assert.match(expansion, /EXPANDED_PROJECT_IDS_COOKIE = 'projectsNavExpandedIds'/)
  assert.match(expansion, /COLLAPSED_BOARD_PROJECT_IDS_COOKIE = 'projectsNavCollapsedBoardIds'/)
  assert.match(expansion, /COLLAPSED_DOCS_PROJECT_IDS_COOKIE = 'projectsNavCollapsedDocsIds'/)
  assert.match(expansion, /if \(id === groupExpansionId\('starred'\)\) return !starredCollapsed/)
  assert.doesNotMatch(expansion, /projectsNavCollapsed-|groupExpansionId\('projects'\)/)
  for (const cookie of [
    'EXPANDED_PROJECT_IDS_COOKIE', 'COLLAPSED_BOARD_PROJECT_IDS_COOKIE', 'COLLAPSED_DOCS_PROJECT_IDS_COOKIE', 'COLLAPSED_DASHBOARD_PROJECT_IDS_COOKIE',
  ]) {
    assert.match(expansion, new RegExp(`getCookie\\(${cookie}\\)`), `${cookie} is read at mount`)
    assert.match(expansion, new RegExp(`setCookie\\(\\s*${cookie}`), `${cookie} is written on change`)
  }
  // Every set is pruned against the live project list, so no store grows
  // without bound as projects come and go.
  assert.equal((expansion.match(/retainExpandedProjectIds\(current, projects\)/g) ?? []).length, 4)
  // The menu asks the store; it keeps nothing of its own about what is open.
  assert.match(sidebar, /<SidebarMenu expansion=\{controller\} model=\{model\} \/>/)
})

// On every layout that pins this sidebar the project header carries no board
// strip, so this list is the only doorway to a board that is not the project's
// default: it has to be open unless the reader closed it (AGENTS.md → "Rule
// zero"). The single column, which has no pinned sidebar, keeps the strip.
test('the boards under Board are open until the reader closes them', () => {
  assert.match(
    expansion,
    /if \(id\.startsWith\(BOARDS\)\) return !collapsedBoardProjectIds\.has\(id\.slice\(BOARDS\.length\)\)/,
  )
  assert.match(sectionItems, /id: boardsExpansionId\(projectId\),[\s\S]{0,260}startsExpanded: true/)
})

test('expanded project sections and boards share the theme-aware tree guide', () => {
  const styles = source('styles.css')

  // Every list under a row is drawn by the one sidebar menu, behind the one
  // guide line, in the separator colour of whichever theme is on.
  assert.match(
    source('components/shared/sidebar-menu/SidebarMenuList.tsx'),
    /<div className="sidebar-menu-children" data-parent-slot=/,
  )
  const guide = styles.slice(styles.indexOf('\n.sidebar-menu-children {'))
  assert.ok(guide.slice(0, guide.indexOf('}')).includes('border-left: 1px solid var(--sep);'))
  assert.ok(guide.slice(0, guide.indexOf('}')).includes('padding-left: 7px;'))
})

test('the header board strip is the single column’s doorway and nowhere else', () => {
  const view = source('pages/project/ProjectView.tsx')
  assert.match(view, /const singleColumn = usePhoneLayout\(\)/)
  assert.match(view, /onBoard && singleColumn \? \(\s*<BoardSwitcher/)
  assert.match(view, /title=\{onBoard && board \? projectBoardName\(board, t\) : undefined\}/)
})

test('the Board section lists the project boards and creates one through a dialog', () => {
  const branch = source('layouts/admin-shell/projects-menu/ProjectSectionsBranch.tsx')
  const dialogs = source('layouts/admin-shell/ProjectsNavDialogs.tsx')

  // Board management owns the parent Boards row, while a child board row opens
  // actual work. The default drops `?board=`, as `useTabParam` does.
  assert.match(sectionItems, /const workingBoardPath = `\/projects\/\$\{projectId\}\/board`/)
  assert.match(sectionItems, /board\.isDefault\s*\?\s*workingBoardPath/)
  assert.match(sectionItems, /\$\{workingBoardPath\}\?board=\$\{encodeURIComponent\(board\.id\)\}/)

  // Its own disclosure, remembered separately from the project's sections.
  assert.match(sectionItems, /collapse: t\.shell\('projectSections\.collapseBoards'\)/)
  assert.match(sectionItems, /expand: t\.shell\('projectSections\.expandBoards'\)/)
  assert.match(sectionItems, /showBoardSelection/, 'settings paths do not highlight a working board')

  // The "+" is a pop-up, not a trip to Settings, and it is offered only to
  // somebody whose click the server would not refuse.
  assert.match(sectionItems, /label: t\.shell\('projectSections\.newBoard'\)/)
  assert.match(sectionItems, /actions: canModifyProject/)
  assert.match(branch, /useCanModifyProject\(params\.projectId\)/)
  // The boards are read for an open project and no other.
  assert.match(branch, /useProjectBoards\(params\.projectId\)/)
  assert.match(dialogs, /<BoardCreateDialog/)
})

test('sidebar creation opens the board list and lands on the new board itself', () => {
  // A person makes a board to put work on it, so creating one opens the board,
  // not its settings; the Configure menu on that board is the management
  // doorway. Settings › Boards does the same (`ProjectBoardsSection`).
  const created = sidebar.slice(sidebar.indexOf('const handleBoardCreated = (board: BoardRecord)'))
  assert.match(created, /expandBoards\(boardCreateProjectId\)/)
  assert.match(created, /\/projects\/\$\{boardCreateProjectId\}\/board\$\{boardQuery\}/)
  assert.doesNotMatch(created, /boards\/\$\{board\.id\}\/settings/)
  assert.match(
    source('pages/project/settings/ProjectBoardsSection.tsx'),
    /onCreated=\{\(board\) => void navigate\(boardPath\(projectId, board\)\)\}/,
  )
  assert.ok(
    created.indexOf('expandBoards(') < created.indexOf('navigate('),
    'the list is opened before the navigation that lands in it',
  )
  assert.match(
    source('layouts/admin-shell/ProjectsNavDialogs.tsx'),
    /onCreated=\{onBoardCreated\}/,
  )
})

test('a project with no boards says so the way every other empty section does', () => {
  // One kind of item for every empty list, so the sentence lands where the
  // board rows it stands in for would be.
  assert.match(
    sectionItems,
    /\{ id: 'empty', kind: 'note', text: t\.shell\('projectSections\.emptyBoards'\), tone: 'quiet' \}/,
  )
  assert.equal(catalogText('shell', 'projectSections.emptyBoards'), 'There are no boards yet.')
})

test('every project section row carries a glyph, and Board is plural', () => {
  const sections = source('navigation/project-sections.ts')

  // A list where only some rows have an icon is a list whose labels do not
  // line up, so the icon is part of the section rather than of the row.
  assert.match(sections, /icon: LucideIcon/)
  for (const id of ['overview', 'board', 'docs', 'dashboards', 'settings']) {
    assert.ok(sections.includes(`id: '${id}'`), `${id} is not a section`)
    const entry = sections.slice(sections.indexOf(`id: '${id}'`) - 200, sections.indexOf(`id: '${id}'`))
    assert.match(entry, /icon: ([A-Z][A-Za-z]+|BOARD_ICON)/, `${id} has no icon`)
  }
  assert.match(sections, /withCount\('Boards', assignedWorkCount\)/)
  assert.doesNotMatch(sections, /withCount\('Board', /)
  // The menu names each section's mark from the one icon library, and has a
  // name for every section there is.
  for (const id of ['overview', 'board', 'docs', 'dashboards', 'settings']) {
    assert.match(sectionItems, new RegExp(`\\n  ${id}: '[a-zA-Z]+',`), `${id} has no mark in the menu`)
  }
  // A board carries its own glyph rather than the section's, because a board
  // can be given an emoji; `BOARD_ICON` is what it falls back to.
  assert.match(sectionItems, /<BoardIcon/)
  assert.match(
    source('components/shared/BoardIcon.tsx'),
    /<BOARD_ICON[^>]*strokeWidth=\{1\.8\}/,
  )
})

test('a board wears its own icon everywhere it is listed, and is given one where it is made', () => {
  // One component decides the glyph, so the sidebar row, the settings list and
  // the dialog that made the board cannot disagree about what it looks like.
  assert.match(sectionItems, /<BoardIcon iconEmoji=\{board\.iconEmoji\} \/>/)
  assert.match(
    source('pages/project/BoardSettingsPage.tsx'),
    /<BoardIconField[\s\S]{0,200}iconEmoji=\{board\.iconEmoji\}/,
  )
  assert.match(
    source('components/features/projects/kanban/BoardCreateDialog.tsx'),
    /<BoardIconField/,
  )
  // The header strip takes a plain string, so the emoji rides in front of the
  // viewer-locale name rather than being dropped there.
  assert.match(
    source('components/features/projects/kanban/BoardSwitcher.tsx'),
    /board\.iconEmoji \? `\$\{board\.iconEmoji\} \$\{projectBoardName\(board, t\)\}` : projectBoardName\(board, t\)/,
  )
  // Setting one is an administrative change to the project's shape, gated the
  // way every other board edit in that section is.
  assert.match(
    source('pages/project/BoardSettingsPage.tsx'),
    /canAdminister && tab === 'general'/,
  )
})

test('one board-create dialog serves the sidebar and Settings › Boards', () => {
  // The sidebar is in the first download, so it loads the dialog on demand.
  assert.match(
    source('layouts/admin-shell/ProjectsNavDialogs.tsx'),
    /import\('\.\.\/\.\.\/components\/features\/projects\/kanban\/BoardCreateDialog'\)/,
  )
  assert.match(
    source('pages/project/settings/ProjectBoardsSection.tsx'),
    /from '\.\.\/\.\.\/\.\.\/components\/features\/projects\/kanban\/BoardCreateDialog'/,
  )
})
