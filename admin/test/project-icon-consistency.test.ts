import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const source = (path: string): string => readFileSync(
  fileURLToPath(new URL(`../src/${path}`, import.meta.url)),
  'utf8',
)

test('project sidebar section glyphs use the shared muted outline scale', () => {
  const sections = source('navigation/project-sections.ts')
  const rows = source('layouts/admin-shell/projects-menu/project-section-items.tsx')
  const icon = source('components/primitives/icons/Icon.tsx')
  const styles = source('styles.css')
  const boardIcon = source('components/features/projects/kanban/BoardIcon.tsx')

  assert.match(sections, /from 'lucide-react'/)
  // A section names its mark and the library draws it: 16px, with the 1.2px
  // line that is the 1.8 stroke at that size, in the muted colour the menu
  // gives whatever stands before a label.
  assert.match(rows, /leading: \{ icon: PROJECT_SECTION_ICONS\[section\.id\] \}/)
  assert.match(icon, /ICON_LINE_PX = 1\.2/)
  assert.match(styles, /\.sidebar-menu-lead \{[^}]*color: var\(--tx3\);/)
  assert.match(boardIcon, /iconEmoji \?\? <BOARD_ICON[^>]*strokeWidth=\{1\.8\}/)
  const tiles = source('components/features/projects/project-navigation-tiles.ts')
  const tileRenderer = source('components/features/projects/ProjectNavigationTiles.tsx')
  assert.match(tiles, /icon: LucideIcon/)
  assert.match(tileRenderer, /<Icon className="h-6 w-6" strokeWidth=\{1\.8\} \/>/)
})

test('project board Configure menu keeps its sections and uses outline icons', () => {
  const view = source('pages/project/ProjectView.tsx')
  const menu = source('components/shared/PageHeaderMenu.tsx')

  for (const icon of ['LayoutGrid', 'List', 'Archive', 'UsersRound', 'Settings', 'Plus']) {
    assert.match(view, new RegExp(`outlineIcon: ${icon}`))
  }
  for (const separator of ['sync-separator', 'view-separator', 'board-admin-separator']) {
    assert.match(view, new RegExp(`id: '${separator}'`))
  }
  assert.match(
    menu,
    /OutlineIcon aria-hidden="true" className="h-4 w-4 text-\[color:var\(--tx3\)\]" strokeWidth=\{1\.8\}/,
  )
})

test('project actions popup gives Settings the same muted outline mark', () => {
  const menu = source('layouts/admin-shell/projects-menu/buildProjectsMenuModel.tsx')
  const rowMenu = source('components/shared/sidebar-menu/SidebarRowMenu.tsx')
  const styles = source('styles.css')

  assert.match(menu, /icon: 'settings',\s*id: 'settings',\s*label: t\('overhaul\.projectSettings'\)/)
  assert.match(rowMenu, /<Icon name=\{item\.icon\} \/>/)
  assert.match(
    styles,
    new RegExp(
      String.raw`\.sidebar-menu-popover-item \{`
        + String.raw`[^}]*display: flex;[^}]*align-items: center;[^}]*gap: 10px;`,
    ),
  )
})

test('assignee popup uses outline filter marks and retains its group divider', () => {
  const filter = source('components/features/projects/kanban/BoardAssigneeFilter.tsx')

  assert.match(filter, /from 'lucide-react'/)
  assert.match(filter, /h-4 w-4 shrink-0 text-\[color:var\(--tx3\)\].*strokeWidth=\{1\.8\}/)
  assert.match(filter, /className="border-t border-\[color:var\(--sep\)\] pt-1" role="group"/)
  assert.match(filter, /People/)
})
