import assert from 'node:assert/strict'
import test from 'node:test'

import { createNativeWebviewActions } from './native-webview-actions'

test('native tab and creation controls can dismiss every hosted transient menu', () => {
  const scripts: string[] = []
  const actions = createNativeWebviewActions((script) => scripts.push(script), 'document:1')

  actions.closeTransientMenus()

  assert.deepEqual(scripts, [
    'window.__nessieCloseTransientMenus && window.__nessieCloseTransientMenus();',
  ])
})

test('native bar taps retain their originating layer and menu entry', () => {
  const scripts: string[] = []
  const actions = createNativeWebviewActions((script) => scripts.push(script), 'document:1')
  actions.runScreenBarAction('shell', 'alerts')
  actions.runScreenBarAction('channel:2:thread', 'sort', 'newest')
  actions.runScreenBarBack('channel:2:thread')
  assert.deepEqual(scripts, [
    'window.__nessieScreenBarAction && window.__nessieScreenBarAction("shell", "alerts", undefined, "document:1");',
    'window.__nessieScreenBarAction && window.__nessieScreenBarAction("channel:2:thread", "sort", "newest", "document:1");',
    'window.__nessieScreenBarBack && window.__nessieScreenBarBack("channel:2:thread", "document:1");',
  ])
})

test('native menu requests transport only scoped ids with safe quoting', () => {
  const scripts: string[] = []
  const actions = createNativeWebviewActions((script) => scripts.push(script), 'document:1')
  const calls: unknown[][] = []
  const window = { __nessieScreenBarMenu: (...args: unknown[]) => calls.push(args), __nessieToggleTabMenu: () => calls.push(['tabs']) }
  actions.openScreenBarMenu('channel:2:"thread', 'sort')
  actions.openScreenBarMenu('shell', null, ['sort', 'save'])
  actions.toggleTabMenu()
  for (const script of scripts) void new Function('window', script)(window)
  assert.deepEqual(calls, [['channel:2:"thread', 'sort', [], 'document:1'], ['shell', null, ['sort', 'save'], 'document:1'], ['tabs']])
})
