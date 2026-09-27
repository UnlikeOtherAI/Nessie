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
  const rows = source('layouts/admin-shell/ProjectSectionRows.tsx')
  const boardIcon = source('components/features/projects/kanban/BoardIcon.tsx')

  assert.match(sections, /from 'lucide-react'/)
  assert.match(rows, /h-4 w-4[^\n]*text-\[color:var\(--tx3\)\][^\n]*strokeWidth=\{1\.8\}/)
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
  const row = source('layouts/admin-shell/ProjectRow.tsx')
  const styles = source('styles.css')

  assert.match(row, /import \{ Settings \} from 'lucide-react'/)
  assert.match(row, /<Settings[^>]*text-\[color:var\(--tx3\)\][^>]*strokeWidth=\{1\.8\}/)
  assert.match(
    styles,
    new RegExp(
      String.raw`\.admin-sidebar-menu\.admin-sidebar-menu-project button \{`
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
