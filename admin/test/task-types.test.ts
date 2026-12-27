import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { TASK_TYPE_ICONS, type TaskTypeRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import {
  ALL_TYPES,
  boardFilterEmptyKey,
  matchesTypeFilter,
  NO_TYPE,
  parseTypeFilter,
} from '../src/components/features/projects/kanban/board-type-filter.js'
import { ICONS } from '../src/components/primitives/icons/registry.js'
import { TASK_TYPE_ICON_MARKS } from '../src/components/shared/task-type-icon-marks.js'
import { TaskTypeMark } from '../src/components/shared/TaskTypeMark.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { TaskTypeRow } from '../src/pages/project/settings/TaskTypeRow.js'

await initializeLocalization()
await i18n.changeLanguage('en-GB')

/**
 * A board's ticket types in the admin (docs/standards/ticket-types-and-epics.md):
 * the mark's drawing table, the mark itself, the type filter's vocabulary and
 * a settings row's states. The flows — rename, reorder, delete with a
 * replacement, the Type field — are walked in the browser
 * (`e2e/task-dialog`, scenarios `types` and `type-field`).
 */

const type = (overrides: Partial<TaskTypeRecord> = {}): TaskTypeRecord => ({
  boardId: '10000000-0000-4000-8000-000000000003',
  color: '#ef4444',
  icon: 'bug',
  id: '90000000-0000-4000-8000-000000000001',
  name: 'Bug',
  position: 0,
  role: 'standard',
  systemNameKey: 'bug',
  taskCount: 0,
  ...overrides,
})

const apiClient = {
  delete: async () => ({}),
  get: async () => null,
  patch: async () => ({}),
  post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

const render = (element: ReactElement): Document => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const html = renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n },
      createElement(
        QueryClientProvider,
        { client },
        createElement(ApiClientProvider, { client: apiClient }, createElement(MemoryRouter, null, element)),
      ),
    ),
  )
  return new JSDOM(`<body>${html}</body>`).window.document
}

test('every mark a type may wear has a drawing, and no two meanings share one', () => {
  for (const icon of TASK_TYPE_ICONS) {
    const drawing = TASK_TYPE_ICON_MARKS[icon]
    assert.ok(drawing && drawing in ICONS, `${icon} draws ${drawing}, which the icon library does not have`)
  }
  assert.deepEqual(Object.keys(TASK_TYPE_ICON_MARKS).sort(), [...TASK_TYPE_ICONS].sort())
  const drawings = Object.values(TASK_TYPE_ICON_MARKS)
  assert.equal(new Set(drawings).size, drawings.length, 'two meanings would look alike')
})

test('a mark is named by its type — translated while it keeps its built-in name, verbatim once renamed', async () => {
  const seeded = render(createElement(TaskTypeMark, { type: type() }))
  const mark = seeded.querySelector('.admin-type-mark')
  assert.equal(mark?.getAttribute('role'), 'img')
  assert.equal(mark?.getAttribute('aria-label'), 'Bug')
  assert.equal(mark?.getAttribute('title'), 'Bug')
  assert.equal(mark?.getAttribute('style'), '--type:#ef4444')
  assert.equal(mark?.getAttribute('data-type-icon'), 'bug')
  assert.ok(mark?.querySelector('svg[data-icon="debug"]'), 'the bug meaning draws the library\'s bug')

  await i18n.changeLanguage('cs')
  try {
    const czech = render(createElement(TaskTypeMark, { type: type() }))
    assert.equal(czech.querySelector('.admin-type-mark')?.getAttribute('aria-label'), 'Chyba')
    const renamed = render(createElement(TaskTypeMark, { type: type({ name: 'Defect', systemNameKey: null }) }))
    assert.equal(renamed.querySelector('.admin-type-mark')?.getAttribute('aria-label'), 'Defect', 'a person\'s word is not translated')
  } finally {
    await i18n.changeLanguage('en-GB')
  }

  // With its name beside it, the mark is decoration and the name is the text.
  const named = render(createElement(TaskTypeMark, { type: type({ icon: 'feature', name: 'Feature', systemNameKey: 'feature' }), withName: true }))
  assert.equal(named.querySelector('.admin-type-mark')?.getAttribute('aria-hidden'), 'true')
  assert.equal(named.querySelector('.admin-type-mark-name')?.textContent, 'Feature')
  // Colour is data: never a class, and anything but #rrggbb is not painted.
  for (const element of named.querySelectorAll('[class]')) {
    assert.doesNotMatch(element.getAttribute('class') ?? '', /#|[0-9a-f]{6}/i)
  }
  const odd = render(createElement(TaskTypeMark, { type: type({ color: 'red; background:url(x)' }) }))
  assert.equal(odd.querySelector('.admin-type-mark')?.getAttribute('style'), null)
})

test('the stylesheet mixes the type\'s colour into the surface and keeps the glyph on --tx', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const rule = css.match(/\.admin-type-mark \{[^}]*\}/)?.[0] ?? ''
  assert.match(rule, /background: color-mix\(in srgb, var\(--type\) 22%, var\(--panel\)\)/)
  assert.match(rule, /border: 1px solid color-mix\(in srgb, var\(--type\) 45%, transparent\)/)
  assert.match(rule, /color: var\(--tx\);/)
})

test('the empty board describes the active filters, including type and assignee together', () => {
  const bug = '90000000-0000-4000-8000-000000000001'
  assert.equal(boardFilterEmptyKey(bug, 'all'), 'boardTypeFilter.noCards')
  assert.equal(boardFilterEmptyKey(NO_TYPE, 'all'), 'board.noUntypedCards')
  assert.equal(boardFilterEmptyKey(ALL_TYPES, 'unassigned'), 'board.noUnassignedCards')
  assert.equal(boardFilterEmptyKey(ALL_TYPES, 'me'), 'board.noCardsForAssignee')
  for (const assignee of ['me', 'unassigned', 'user:person', 'remote:linear:person'] as const) {
    assert.equal(boardFilterEmptyKey(bug, assignee), 'board.noCardsForFilters')
    assert.equal(boardFilterEmptyKey(NO_TYPE, assignee), 'board.noCardsForFilters')
  }
})

test('the type filter reads ?type= as all, none or one of this board\'s types', () => {
  const bug = '90000000-0000-4000-8000-000000000001'
  assert.equal(parseTypeFilter(null), ALL_TYPES)
  assert.equal(parseTypeFilter('all'), ALL_TYPES)
  assert.equal(parseTypeFilter('none'), NO_TYPE)
  assert.equal(parseTypeFilter('bugs'), ALL_TYPES, 'not an id')
  assert.equal(parseTypeFilter(bug), bug, 'kept until the board\'s types are known')
  assert.equal(parseTypeFilter(bug, [bug]), bug)
  assert.equal(parseTypeFilter(bug, ['90000000-0000-4000-8000-000000000002']), ALL_TYPES,
    'a type this board does not have shows the whole board, not an empty one')

  const bugTicket = { type: type() }
  const untyped = { type: null }
  assert.equal(matchesTypeFilter(bugTicket, ALL_TYPES), true)
  assert.equal(matchesTypeFilter(untyped, ALL_TYPES), true)
  assert.equal(matchesTypeFilter(bugTicket, NO_TYPE), false)
  assert.equal(matchesTypeFilter(untyped, NO_TYPE), true)
  assert.equal(matchesTypeFilter(bugTicket, bug), true)
  assert.equal(matchesTypeFilter(untyped, bug), false)
  assert.equal(matchesTypeFilter(bugTicket, '90000000-0000-4000-8000-000000000002'), false)
})

test('a settings row offers explicit editing and the shared drag handle only to board editors', () => {
  const types = [
    type(),
    type({ icon: 'feature', id: '90000000-0000-4000-8000-000000000002', name: 'Feature', position: 1, systemNameKey: 'feature', taskCount: 12 }),
  ]
  const row = (index: number, canAdminister: boolean) => render(createElement(TaskTypeRow, {
    boardId: types[index]!.boardId,
    canAdminister,
    onSaveError: () => undefined,
    onSaved: () => undefined,
    projectId: '10000000-0000-4000-8000-000000000002',
    type: types[index]!,
    types,
  }))
  const buttonNamed = (doc: Document, name: string) =>
    [...doc.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === name)

  const first = row(0, true)
  assert.ok(buttonNamed(first, 'Edit Bug'))
  assert.equal(buttonNamed(first, 'Reorder Bug')?.hasAttribute('disabled'), false)
  assert.equal(buttonNamed(first, 'Move Bug up'), undefined)
  assert.equal(buttonNamed(first, 'Move Bug down'), undefined)
  assert.ok(buttonNamed(first, 'Delete Bug'))
  assert.equal(first.body.textContent?.includes('No tickets'), true)

  const last = row(1, true)
  assert.ok(buttonNamed(last, 'Reorder Feature'))
  assert.equal(last.body.textContent?.includes('12 tickets'), true)

  // A reader sees the type and its count, and none of the changes.
  const reader = row(1, false)
  assert.equal(buttonNamed(reader, 'Delete Feature'), undefined)
  assert.equal(buttonNamed(reader, 'Reorder Feature'), undefined)
  assert.equal(buttonNamed(reader, 'Edit Feature'), undefined)
  const name = [...reader.querySelectorAll('button')].find((button) => button.textContent === 'Feature')
  assert.equal(name?.hasAttribute('disabled'), true, 'the name is not a rename doorway for a reader')
  assert.equal(reader.querySelector('.admin-label-swatch-button')?.hasAttribute('disabled'), true, 'nor recolours it')
  assert.equal(reader.querySelector('[data-type-icon-picker]')?.hasAttribute('disabled'), true, 'nor re-marks it')
})
