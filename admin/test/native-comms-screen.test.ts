import assert from 'node:assert/strict'
import { test } from 'node:test'

import { nativeScreenForShell } from '../src/navigation/native-screen-compat.js'
import type { ScreenMessage } from '../src/navigation/screen.js'
import nativeShellMessage from '../../mobile/src/lib/native-shell-message.ts'
import { nativeListColumnForShell, RETIRED_LIST_COLUMN } from '../src/layouts/admin-shell/native-list-column'

// The mobile package is CommonJS in this Node test runner; its parser is the
// same function the installed shell calls after bundling.
const { isScreenMessage } = nativeShellMessage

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
  assert.equal(isScreenMessage({ ...projected, type: 'nessie:screen' }), true)
  // The current parser recognizes the new section; the projection is what
  // keeps older installed shells on a section they already know.
  assert.equal(isScreenMessage({ ...comms, type: 'nessie:screen' }), true)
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
  assert.equal(isScreenMessage({ ...projected, type: 'nessie:screen' }), true)
  assert.equal(nativeScreenForShell(finance, 'channels', ['finance']), finance)
})

test('unsupported Finance list columns retire the previous native section controls', () => {
  const column = { section: 'finance' as const, left: 65, right: 305 }
  const projected = nativeListColumnForShell(column, ['comms', 'admin'])
  assert.equal(projected, RETIRED_LIST_COLUMN)
  assert.equal(nativeShellMessage.isListColumnMessage({ ...projected, type: 'nessie:list-column' }), true)
  assert.equal(nativeListColumnForShell(column, ['finance']), column)
})
