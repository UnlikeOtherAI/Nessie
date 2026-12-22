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

test('something new chosen while the page loads is created once the page can', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const created: string[] = []
  const window: Record<string, (value: string) => void> = {}
  const actions = createNativeWebviewActions((script) => void new Function('window', script)(window))

  actions.createInStartedPage('message')
  actions.createInStartedPage('channel:p1')
  context.mock.timers.tick(300)
  assert.equal(created.length, 0)

  window.__nessieCreateFromPhoneMenu = (value) => created.push(value)
  window.__nessieCreateChannelForProject = (value) => created.push('in ' + value)
  context.mock.timers.tick(5_000)
  assert.deepEqual(created, ['message', 'in p1'])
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

test('native menu requests transport only scoped ids with safe quoting', () => {
  const scripts: string[] = []
  const actions = createNativeWebviewActions((script) => scripts.push(script))
  const calls: unknown[][] = []
  const window = { __nessieScreenBarMenu: (...args: unknown[]) => calls.push(args), __nessieToggleTabMenu: () => calls.push(['tabs']) }
  actions.openScreenBarMenu('channel:2:"thread', 'sort')
  actions.openScreenBarMenu('shell', null, ['sort', 'save'])
  actions.toggleTabMenu()
  for (const script of scripts) void new Function('window', script)(window)
  assert.deepEqual(calls, [['channel:2:"thread', 'sort', []], ['shell', null, ['sort', 'save']], ['tabs']])
})
