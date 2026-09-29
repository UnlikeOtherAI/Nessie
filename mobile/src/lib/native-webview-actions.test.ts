import assert from 'node:assert/strict'
import test from 'node:test'

import { createNativeWebviewActions } from './native-webview-actions'

test('native tab and creation controls can dismiss every hosted transient menu', () => {
  const scripts: string[] = []
  const actions = createNativeWebviewActions((script) => scripts.push(script))

  actions.closeTransientMenus()

  assert.deepEqual(scripts, [
    'window.__nessieCloseTransientMenus && window.__nessieCloseTransientMenus();',
  ])
})

test('native bar taps retain their originating layer and menu entry', () => {
  const scripts: string[] = []
  const actions = createNativeWebviewActions((script) => scripts.push(script))
  actions.runScreenBarAction('shell', 'alerts')
  actions.runScreenBarAction('channel:2:thread', 'sort', 'newest')
  actions.runScreenBarBack('channel:2:thread')
  assert.deepEqual(scripts, [
    'window.__nessieScreenBarAction && window.__nessieScreenBarAction("shell", "alerts");',
    'window.__nessieScreenBarAction && window.__nessieScreenBarAction("channel:2:thread", "sort", "newest");',
    'window.__nessieScreenBarBack && window.__nessieScreenBarBack("channel:2:thread");',
  ])
})
