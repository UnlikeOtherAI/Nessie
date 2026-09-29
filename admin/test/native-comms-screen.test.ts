import assert from 'node:assert/strict'
import { test } from 'node:test'

import { nativeScreenForShell } from '../src/navigation/native-screen-compat.js'
import type { ScreenMessage } from '../src/navigation/screen.js'
import nativeShellMessage from '../../mobile/src/lib/native-shell-message.ts'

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
