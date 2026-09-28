import assert from 'node:assert/strict'
import { test } from 'node:test'

import { nativeScreenForShell } from '../src/navigation/native-screen-compat.js'
import type { ScreenMessage } from '../src/navigation/screen.js'
import { isScreenMessage } from '../../mobile/src/lib/native-shell-message.js'

const comms: ScreenMessage = {
  depth: 1,
  hasBack: true,
  path: '/comms/conversations/abc',
  screenType: 'detail',
  section: 'comms',
  title: 'Conversation',
}

test('older five-tab shell receives current Comms title, route and Back with a recognized section', () => {
  const projected = nativeScreenForShell(comms, 'projects', undefined)
  assert.deepEqual(projected, { ...comms, section: 'projects' })
  assert.equal(isScreenMessage({ ...projected, type: 'nessie:screen' }), true)
  assert.equal(isScreenMessage({ ...comms, type: 'nessie:screen' }), false)
})

test('a shell that advertises Comms accepts its actual section', () => {
  assert.equal(nativeScreenForShell(comms, 'projects', ['channels', 'projects', 'comms']), comms)
})

test('existing tab sections are never projected', () => {
  const admin: ScreenMessage = { ...comms, section: 'admin' }
  assert.equal(nativeScreenForShell(admin, 'projects', undefined), admin)
})
