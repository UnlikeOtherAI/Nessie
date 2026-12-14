import assert from 'node:assert/strict'
import test from 'node:test'

import { connectReducer, initialConnectState, type ConnectEvent } from '../src/facades/apps/connect-flow.js'
import {
  authPopupFeatures,
  createWindowAuthLauncher,
  type ExternalAuthWindow,
} from '../src/facades/apps/external-auth-launcher.js'

const run = (events: ConnectEvent[]) => events.reduce(connectReducer, initialConnectState)
const authorize = (): ConnectEvent => ({
  result: {
    authorizationUrl: 'https://github.com/login/oauth/authorize?x=1',
    connectionId: 'conn-1',
    status: 'authorize',
  },
  type: 'server_result',
})

// ─── The sign-in window ─────────────────────────────────────────────────────

const host = (overrides: Partial<{
  opened: ExternalAuthWindow | null
  outerHeight: number
  outerWidth: number
  screenX: number
  screenY: number
}> = {}) => {
  const calls: { features: string; target: string; url: string }[] = []
  const opened = 'opened' in overrides ? overrides.opened ?? null : { closed: false, close: () => {}, focus: () => {} }
  return {
    calls,
    host: {
      open: (url: string, target: string, features: string) => {
        calls.push({ features, target, url })
        return opened
      },
      outerHeight: overrides.outerHeight ?? 1000,
      outerWidth: overrides.outerWidth ?? 1400,
      screenX: overrides.screenX ?? 0,
      screenY: overrides.screenY ?? 0,
    },
    opened,
  }
}

test('the sign-in window is centred on the window the person is looking at', () => {
  // A second monitor sits at x=1440; centring on the screen would open there.
  const features = authPopupFeatures({
    outerHeight: 1000,
    outerWidth: 1400,
    screenX: 1440,
    screenY: 100,
  })
  assert.match(features, /width=600/)
  assert.match(features, /height=760/)
  assert.match(features, /left=1840/)
  assert.match(features, /top=220/)
})

test('a window smaller than the popup still opens on screen', () => {
  const features = authPopupFeatures({
    outerHeight: 400,
    outerWidth: 400,
    screenX: 0,
    screenY: 0,
  })
  assert.match(features, /left=0/)
  assert.match(features, /top=0/)
})

test('opening yields a handle that reports closure; a blocked open yields null', () => {
  const popup = { closed: false, close: () => { popup.closed = true }, focus: () => {} }
  const opener = host({ opened: popup })
  const handle = createWindowAuthLauncher(opener.host).open('https://idp.example/authorize')
  assert.ok(handle)
  assert.equal(opener.calls[0]?.url, 'https://idp.example/authorize')
  assert.equal(opener.calls[0]?.target, 'nessie-connect')
  // Never `noopener`: it would return null and cut the callback's opener.
  assert.doesNotMatch(opener.calls[0]?.features ?? '', /noopener/)

  assert.equal(handle.isClosed(), false)
  handle.close()
  assert.equal(handle.isClosed(), true)

  const blocked = createWindowAuthLauncher(host({ opened: null }).host)
  assert.equal(blocked.open('https://idp.example/authorize'), null)
})

test('a browser can return an already-closed handle without reporting a blocked popup', () => {
  const popup = { closed: true, close: () => {}, focus: () => {} }
  const handle = createWindowAuthLauncher(host({ opened: popup }).host)
    .open('https://idp.example/authorize')
  assert.ok(handle)
  assert.equal(handle.isClosed(), true)
  const state = run([
    { type: 'start' }, authorize(), { opened: true, type: 'launcher_result' },
    { type: 'authorization_closed' }, { type: 'verification_exhausted' },
  ])
  assert.equal(state.error?.code, 'AUTH_CANCELLED')
  assert.equal(state.popupBlocked, false)
  assert.equal(state.authorizationUrl, 'https://github.com/login/oauth/authorize?x=1')
})

test('a browser click reserves a detached popup before discovery and navigates that same window once ready', () => {
  const visits: string[] = []
  const popup = {
    opener: {}, closed: false, close: () => { popup.closed = true }, focus: () => {},
    location: { replace: (url: string) => visits.push(url) },
  }
  const browser = host({ opened: popup })
  const reserved = createWindowAuthLauncher(browser.host).reserve?.()
  assert.ok(reserved)
  assert.equal(popup.opener, null)
  assert.equal(reserved.navigate('https://idp.example/authorize'), true)
  assert.deepEqual(browser.calls.map(call => call.url), ['about:blank'])
  assert.deepEqual(visits, ['https://idp.example/authorize'])
  reserved.close()
  assert.equal(reserved.navigate('https://idp.example/authorize'), false)
  assert.equal(createWindowAuthLauncher(host({ opened: null }).host).reserve?.(), null)
})
