import assert from 'node:assert/strict'
import { test } from 'node:test'

import { nativeScreenForShell } from '../src/navigation/native-screen-compat.js'
import type { ScreenMessage } from '../src/navigation/screen.js'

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
})

test('a shell that advertises Comms accepts its actual section', () => {
  assert.equal(nativeScreenForShell(comms, 'projects', ['channels', 'projects', 'comms']), comms)
})

test('existing tab sections are never projected', () => {
  const admin: ScreenMessage = { ...comms, section: 'admin' }
  assert.equal(nativeScreenForShell(admin, 'projects', undefined), admin)
})
