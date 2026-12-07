import assert from 'node:assert/strict'
import test from 'node:test'

import {
  nativeAndroidDockClearanceScript,
  nativePhoneTabBarClearanceScript,
  nativePushPathScript,
  nativeShellInfoScript,
  readNativeClientsSections,
} from './native-shell'
import { TABS } from './tabs'

type NativeEvent = {
  detail?: unknown
  type: string
}

class TestEvent {
  constructor(readonly type: string) {}
}

class TestCustomEvent extends TestEvent {
  constructor(type: string, readonly init: { detail?: unknown }) {
    super(type)
  }

  get detail(): unknown {
    return this.init.detail
  }
}

const runShellScript = (
  script: string,
  configure?: (window: Record<string, unknown>) => void,
): { events: NativeEvent[]; window: Record<string, unknown> } => {
  const events: NativeEvent[] = []
  const window: Record<string, unknown> = {
    dispatchEvent: (event: NativeEvent): void => {
      events.push(event)
    },
  }
  configure?.(window)
  const execute = new Function('window', 'Event', 'CustomEvent', script)
  execute(window, TestEvent, TestCustomEvent)
  return { events, window }
}

test('caches a cold-start push path before the WebView application mounts', () => {
  const { events, window } = runShellScript(nativeShellInfoScript({
    appIcon: 'dark',
    bottomInset: 34,
    clientId: 'client-id',
    formFactor: 'phone',
    pendingPushPath: '/channels/channel-a/threads/thread-a/replies/root-a',
    platform: 'ios',
    voiceCall: true,
    connectorAuthorizationAcknowledgement: true,
    fileExport: true,
    authCallbackUrl: 'nessie://auth/callback',
    app: 'nessie',
  }))

  assert.equal(window.__nessiePendingPushPath, '/channels/channel-a/threads/thread-a/replies/root-a')
  assert.deepEqual(window.__nessieNativeShell, {
    appIcon: true,
    bottomInset: 34,
    formFactor: 'phone',
    navigation: 'tabs',
    tabletToolbar: false,
    platform: 'ios',
    linkShare: true,
    consentReturn: true,
    projectShortcuts: true,
    navigationTabs: true,
    screenSections: [...TABS.map((tab) => tab.key), 'finance', 'dev', 'tables',
      'family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-notes', 'family-helpers', 'family-safe', 'family-parents', 'family-me'],
    voiceCall: false,
    scopedVoiceCall: true,
    connectorAuthorizationAcknowledgement: true,
    fileExport: true,
    authCallbackUrl: 'nessie://auth/callback',
    app: 'nessie',
  })
  // The icon in effect rides every load, so a reload never forgets a switch.
  assert.equal(window.__nessieNativeAppIcon, 'dark')
  assert.equal(events.at(-1)?.type, 'nessie:native-push-path')
  assert.equal(events.at(-1)?.detail, '/channels/channel-a/threads/thread-a/replies/root-a')
})

test('publishes the large-phone landscape form factor after rotation', () => {
  const { events, window } = runShellScript(nativeShellInfoScript({
    appIcon: null,
    bottomInset: 21,
    clientId: 'client-id',
    formFactor: 'large-phone-landscape',
    pendingPushPath: null,
    platform: 'ios',
    voiceCall: true,
    connectorAuthorizationAcknowledgement: true,
    fileExport: false,
    authCallbackUrl: 'nessie-family://auth/callback',
    app: 'family',
  }))

  assert.deepEqual(window.__nessieNativeShell, {
    appIcon: false,
    bottomInset: 21,
    formFactor: 'large-phone-landscape',
    navigation: 'tabs',
    tabletToolbar: false,
    platform: 'ios',
    linkShare: true,
    consentReturn: true,
    projectShortcuts: true,
    navigationTabs: true,
    screenSections: [...TABS.map((tab) => tab.key), 'finance', 'dev', 'tables',
      'family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-notes', 'family-helpers', 'family-safe', 'family-parents', 'family-me'],
    voiceCall: false,
    scopedVoiceCall: true,
    connectorAuthorizationAcknowledgement: true,
    fileExport: false,
    authCallbackUrl: 'nessie-family://auth/callback',
    app: 'family',
  })
  assert.equal(window.__nessieNativeAppIcon, undefined)
  assert.equal(events.at(-1)?.type, 'nessie:native-shell-info')
})

test('updates the iPhone WebView clearance when its safe-area inset changes', () => {
  const values = new Map<string, string>()
  const document = {
    documentElement: {
      style: {
        setProperty: (name: string, value: string): void => {
          values.set(name, value)
        },
      },
    },
  }
  const execute = new Function('document', nativePhoneTabBarClearanceScript(34))

  execute(document)

  assert.equal(values.get('--nessie-native-phone-tabbar-clearance'), '83px')

  new Function('document', nativePhoneTabBarClearanceScript(34, true))(document)
  assert.equal(values.get('--nessie-native-phone-tabbar-clearance'), '0px')

  new Function('document', nativePhoneTabBarClearanceScript(34, false, true))(document)
  assert.equal(values.get('--nessie-native-phone-tabbar-clearance'), '34px')
})

test('retains a new push target until the React bridge acknowledges it', () => {
  const { events, window } = runShellScript(nativePushPathScript('/channels/channel-b'))

  assert.equal(window.__nessiePendingPushPath, '/channels/channel-b')
  assert.equal(events[0]?.type, 'nessie:native-push-path')
  assert.equal(events[0]?.detail, '/channels/channel-b')

  const clear = new Function('window', nativePushPathScript(null))
  clear(window)
  assert.equal('__nessiePendingPushPath' in window, false)
})

test('routes a warm notification tap through the mounted SPA navigator immediately', () => {
  const navigated: unknown[] = []
  const path = '/channels/channel-c/threads/thread-c/replies/root-c'

  runShellScript(nativePushPathScript(path), (window) => {
    window.__nessieNavigate = (target: unknown): void => {
      navigated.push(target)
    }
  })

  assert.deepEqual(navigated, [path])
})

test('the Android dock republishes its clearance as the shell changes', () => {
  const values = new Map<string, string>()
  const document = {
    documentElement: {
      style: {
        setProperty: (name: string, value: string): void => {
          values.set(name, value)
        },
      },
    },
  }

  new Function('document', nativeAndroidDockClearanceScript(114))(document)
  assert.equal(values.get('--nessie-native-bottom-overlay'), '114px')

  // A full-screen task route draws no dock, and the page must not hold a band
  // clear for a control that is not there.
  new Function('document', nativeAndroidDockClearanceScript(0))(document)
  assert.equal(values.get('--nessie-native-bottom-overlay'), '0px')

  new Function('document', nativeAndroidDockClearanceScript(Number.NaN))(document)
  assert.equal(values.get('--nessie-native-bottom-overlay'), '0px')
})

test('an iPad that draws its own columns asks the page for neither its rail nor its toolbar', () => {
  const { window } = runShellScript(nativeShellInfoScript({
    appIcon: null, bottomInset: 20, clientId: 'tablet', formFactor: 'ipad', nativeStack: true,
    chatPreview: true, chatApiOrigin: 'https://api.example',
    pendingPushPath: null, platform: 'ios',
    voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
    authCallbackUrl: 'nessie://auth/callback', app: 'nessie',
  }))
  const shell = window.__nessieNativeShell as { navigation: string; tabletToolbar: boolean; nativeStack?: number }
  assert.equal(shell.navigation, 'tabs')
  assert.equal(shell.tabletToolbar, false)
  assert.equal(shell.nativeStack, 1)
})

for (const formFactor of ['ipad', 'tablet'] as const) {
  test(formFactor + ' advertises sidebar navigation before web content loads', () => {
    const { window } = runShellScript(nativeShellInfoScript({
      appIcon: null, bottomInset: 20, clientId: 'tablet', formFactor,
      pendingPushPath: null, platform: formFactor === 'ipad' ? 'ios' : 'android',
      voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
      authCallbackUrl: 'nessie://auth/callback', app: 'nessie',
    }))
    const shell = window.__nessieNativeShell as { navigation: string; tabletToolbar: boolean }
    assert.equal(shell.navigation, 'sidebar')
    assert.equal(shell.tabletToolbar, true)
  })
}

test('a build with the native stack advertises the Clients sections it draws, and only then', () => {
  const base = {
    appIcon: null, bottomInset: 34, clientId: 'client-id', formFactor: 'phone' as const, pendingPushPath: null,
    platform: 'ios', voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
    authCallbackUrl: 'nessie://auth/callback', app: 'nessie', chatPreview: true, chatApiOrigin: 'https://api.example',
  }
  const shell = (info: Partial<typeof base> & { nativeStack?: boolean; nativeClients?: string[] }) =>
    runShellScript(nativeShellInfoScript({ ...base, ...info })).window.__nessieNativeShell as Record<string, unknown>
  assert.deepEqual(shell({ nativeStack: true, nativeClients: ['outbox', 'calendar'] }).nativeClients, ['outbox', 'calendar'])
  assert.equal('nativeClients' in shell({ nativeStack: false, nativeClients: ['outbox'] }), false)
  assert.equal('nativeClients' in shell({ nativeStack: true, nativeClients: [] }), false)
  assert.equal('nativeClients' in shell({ nativeStack: true, chatPreview: false, nativeClients: ['outbox'] }), false)
})

test('only well-formed Clients section names leave the module', () => {
  assert.deepEqual(readNativeClientsSections(['outbox', 'outbox', 'crmSettings', '../x', 7, '']), ['outbox', 'crmSettings'])
  assert.deepEqual(readNativeClientsSections('outbox'), [])
  assert.deepEqual(readNativeClientsSections(undefined), [])
})
