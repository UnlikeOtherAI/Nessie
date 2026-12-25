import assert from 'node:assert/strict'
import { test } from 'node:test'

import { nativeScreenForShell } from '../src/navigation/native-screen-compat.js'
import type { ScreenMessage } from '../src/navigation/screen.js'
import { nativeListColumnForShell, RETIRED_LIST_COLUMN } from '../src/layouts/admin-shell/native-list-column'
import { installedShellTakesListColumn, installedShellTakesScreen } from './support/installed-shell'

const comms: ScreenMessage = {
  depth: 1,
  hasBack: true,
  path: '/comms/conversations/abc',
  screenType: 'detail',
  section: 'comms',
  title: 'Conversation',
}

test('older five-tab shell receives current Clients title, route and Back with a recognized section', () => {
  const projected = nativeScreenForShell(comms, 'projects', undefined)
  assert.deepEqual(projected, { ...comms, section: 'projects' })
  assert.equal(installedShellTakesScreen({ ...projected, type: 'nessie:screen' }), true)
  // The last of those apps knows the new section. The projection keeps the ones
  // before it on a section they already know.
  assert.equal(installedShellTakesScreen({ ...comms, type: 'nessie:screen' }), true)
})

test('a shell that advertises Comms accepts its actual section', () => {
  assert.equal(nativeScreenForShell(comms, 'projects', ['channels', 'projects', 'comms']), comms)
})

test('existing tab sections are never projected', () => {
  const admin: ScreenMessage = { ...comms, section: 'admin' }
  assert.equal(nativeScreenForShell(admin, 'projects', undefined), admin)
})

test('installed phone shells accept Finance title, path and Back through the Clients doorway', () => {
  const finance: ScreenMessage = { ...comms, section: 'finance', title: 'Receipts', path: '/finance/live/cash/receipts' }
  const projected = nativeScreenForShell(finance, 'channels', ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search'])
  assert.deepEqual(projected, { ...finance, section: 'comms' })
  assert.equal(installedShellTakesScreen({ ...projected, type: 'nessie:screen' }), true)
  assert.equal(nativeScreenForShell(finance, 'channels', ['finance']), finance)
})

test('unsupported Finance list columns retire the previous native section controls', () => {
  const column = { section: 'finance' as const, left: 65, right: 305 }
  const projected = nativeListColumnForShell(column, ['comms', 'admin'])
  assert.equal(projected, RETIRED_LIST_COLUMN)
  assert.equal(installedShellTakesListColumn({ ...projected, type: 'nessie:list-column' }), true)
  assert.equal(nativeListColumnForShell(column, ['finance']), column)
})
