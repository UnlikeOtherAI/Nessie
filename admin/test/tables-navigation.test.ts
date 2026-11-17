import assert from 'node:assert/strict'
import test from 'node:test'

import { NAV_ITEMS } from '../src/navigation/nav-items'
import { nativeScreenForShell } from '../src/navigation/native-screen-compat'
import { nativeTabsForShell } from '../src/navigation/native-tabs-compat'
import { surfaceParent, surfaceScreen } from '../src/navigation/surface-lookup'
import { matchSurface } from '../src/navigation/surfaces'

const TABLE = '0f1e2d3c-4b5a-4968-8776-655443322110'

test('Tables sits between Knowledge and Admin in the rail', () => {
  const ids = NAV_ITEMS.map((item) => item.id)
  assert.equal(ids.indexOf('tables'), ids.indexOf('knowledge') + 1)
  assert.equal(ids.indexOf('admin'), ids.indexOf('tables') + 1)
  const tables = NAV_ITEMS.find((item) => item.id === 'tables')!
  assert.equal(tables.to, '/tables')
  for (const path of ['/tables', '/tables/deleted', `/tables/${TABLE}`, `/tables/${TABLE}/rows/r1`]) {
    assert.equal(tables.isActive(path), true, path)
  }
  assert.equal(tables.isActive('/tablesque'), false)
})

test('the list is the root, a table one push deep, a row two, and each Back says where it goes', () => {
  assert.equal(matchSurface('/tables')?.surface.type, 'root')
  for (const path of ['/tables/import', '/tables/deleted', `/tables/${TABLE}`]) {
    assert.equal(surfaceScreen(path)?.depth, 1, path)
    assert.deepEqual(surfaceParent(path), { label: 'Back to Tables', pathname: '/tables' })
  }
  assert.equal(surfaceScreen(`/tables/${TABLE}/rows/r1`)?.depth, 2)
  assert.deepEqual(surfaceParent(`/tables/${TABLE}/rows/r1`), { label: 'Back to table', pathname: `/tables/${TABLE}` })
  assert.equal(matchSurface(`/tables/${TABLE}`)?.surface.fillsViewport, true)
  assert.notEqual(surfaceScreen('/tables/import')?.key, surfaceScreen(`/tables/${TABLE}`)?.key)
  const other = '/tables/0f1e2d3c-0000-4000-8000-000000000000'
  assert.notEqual(surfaceScreen(`/tables/${TABLE}`)?.key, surfaceScreen(other)?.key)
})

test('an installed shell is sent only the tabs it was built with, so a new section cannot cost it its order', () => {
  const items = [{ id: 'channels' }, { id: 'tables' }, { id: `project:${TABLE}`, section: 'projects' }, { id: 'admin' }]
  assert.deepEqual(nativeTabsForShell(items, ['channels', 'projects', 'admin']).map((item) => item.id),
    ['channels', `project:${TABLE}`, 'admin'])
  assert.equal(nativeTabsForShell(items, ['channels', 'projects', 'admin', 'tables']).length, 4)
  assert.equal(nativeTabsForShell(items, undefined).length, 4)
})

test('a shell built before Tables keeps the tab the person came from', () => {
  const screen = { depth: 1, hasBack: true, path: `/tables/${TABLE}`, screenType: 'detail' as const,
    section: 'tables' as const, title: 'Venues' }
  assert.deepEqual(nativeScreenForShell(screen, 'knowledge', ['channels', 'knowledge']),
    { ...screen, section: 'knowledge' })
  assert.equal(nativeScreenForShell(screen, 'knowledge', ['channels', 'tables']), screen)
})
