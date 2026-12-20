import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { isValidElement } from 'react'

import { visibleSelectedCount } from '../src/components/features/knowledge/finder/finder-selection.js'
import { build, group, listed, named, page } from './support/documents-tree-model'

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')

test('Documents tree renders an inline RenameRow field when a page row is being renamed', () => {
  let submitted = ''
  const doc = page('p-notes', 'document', null, { title: 'Quarterly Notes' })
  const other = page('p-roadmap', 'document', null, { title: 'Roadmap' })
  const model = build({
    menus: {
      rowMenuButton: () => ({ label: 'Actions', onPress: () => {} }),
      rowProps: (input) => {
        const isNotes = 'id' in input && input.id === 'p-notes'
        return {
          gestures: {},
          ...(isNotes
            ? {
                rename: {
                  onCancel: () => {},
                  onSubmit: (next: string) => { submitted = next },
                  pending: false,
                },
              }
            : {}),
        }
      },
    },
    rowsIn: (parent) => (parent === null ? [doc, other] : []),
  })
  const mine = named(group(model, 'top'), 'space:mine')
  assert.ok(mine.children && 'status' in mine.children)
  const items = listed(mine.children)
  const renameField = items.find((item) => item.id === 'rename:p-notes')
  assert.ok(renameField && renameField.kind === 'field', 'renaming page must render as a sidebar field item')
  const element = renameField.render()
  assert.ok(isValidElement(element))
  const props = element.props as { as?: string; title?: string; onSubmit?: (title: string) => void }
  assert.equal(props.as, 'div')
  assert.equal(props.title, 'Quarterly Notes')
  props.onSubmit?.('Q4 Notes')
  assert.equal(submitted, 'Q4 Notes')
  // Sibling row stays a normal row.
  assert.ok(items.some((item) => item.id === 'page:p-roadmap' && item.kind === 'row'))
})

test('FinderContextMenus handles F2 on writable page rows via gestures.onKeyDown', () => {
  const menusSource = read('components/features/knowledge/finder/FinderContextMenus.tsx')
  assert.match(menusSource, /event\.key !== 'F2'/)
  assert.match(menusSource, /setRenamingId\(row\.page\.id\)/)
})

test('visibleSelectedCount never reports stale selections for empty or different views', () => {
  const staleSelection = { anchorId: 'doc-1', columnKey: 'virtual:latest', ids: ['doc-1'] }
  // Switching to an empty Shared with me view reports 0 selected.
  assert.equal(visibleSelectedCount(staleSelection, 'virtual:shared-with-me', []), 0)
  // Same column becoming empty after unsharing/refetching also reports 0 selected.
  assert.equal(
    visibleSelectedCount({ anchorId: 'doc-1', columnKey: 'virtual:shared-with-me', ids: ['doc-1'] }, 'virtual:shared-with-me', []),
    0,
  )
  // Intersects against currently displayed items.
  assert.equal(
    visibleSelectedCount(
      { anchorId: 'doc-1', columnKey: 'space:s1', ids: ['doc-1', 'doc-gone', 'doc-2'] },
      'space:s1',
      ['doc-1', 'doc-2', 'doc-3'],
    ),
    2,
  )
})

test('DocumentsFinder reconciles virtual lists and FinderStatusBar clamps selectedCount when itemCount is 0', () => {
  const finder = read('components/features/knowledge/finder/DocumentsFinder.tsx')
  const statusBar = read('components/features/knowledge/finder/FinderStatusBar.tsx')
  assert.match(finder, /selectedCount=\{visibleSelectedCount\(selection, statusColumnKey, statusDisplayedIds\)\}/)
  assert.match(finder, /if \(virtualColumnKey\) \{\s*if \(virtualQuery\.isLoading\) return/)
  assert.match(statusBar, /const clampedSelected = itemCount > 0 \? Math\.min\(selectedCount, itemCount\) : 0/)
})
