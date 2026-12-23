import assert from 'node:assert/strict'
import test from 'node:test'
import { NATIVE_FINANCE_SECTIONS } from '@nessie/screen-bar'

import {
  claimsNativeClientsStack,
  nativeAndroidDockClearanceScript,
  nativeChatShellCapabilities,
  nativePhoneTabBarClearanceScript,
  nativePushPathScript,
  nativeShellInfoScript,
  readNativeClientsSections,
  resolveChatPreviewEnabled,
  type NativeShellInfo,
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
      'family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-notes', 'family-helpers', 'family-safe', 'family-parents', 'family-me', 'family-help'],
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

test('advertises scoped Android calling only when the module is available', () => {
  for (const available of [true, false]) {
    const { window } = runShellScript(nativeShellInfoScript({
      appIcon: null,
      bottomInset: 0,
      clientId: 'client-id',
      formFactor: 'phone',
      pendingPushPath: null,
      platform: 'android',
      voiceCall: available,
      connectorAuthorizationAcknowledgement: false,
      fileExport: false,
      authCallbackUrl: 'nessie://auth/callback',
      app: 'nessie',
    }))
    const shell = window.__nessieNativeShell as Record<string, unknown>
    assert.equal(shell.platform, 'android')
    assert.equal(shell.scopedVoiceCall, available)
    assert.equal(shell.voiceCall, false)
  }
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
      'family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-notes', 'family-helpers', 'family-safe', 'family-parents', 'family-me', 'family-help'],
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

test('a regular iOS build advertises Clients independently of the full preview', () => {
  const base: NativeShellInfo = {
    appIcon: null, bottomInset: 34, clientId: 'client-id', formFactor: 'phone', pendingPushPath: null,
    platform: 'ios', voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
    authCallbackUrl: 'nessie://auth/callback', app: 'nessie',
  }
  const readShell = (options: Partial<Parameters<typeof nativeChatShellCapabilities>[0]> = {}, app = 'nessie') => {
    const capability = { formFactor: base.formFactor,
      chatPreview: false, hasNativeStack: true, nativeClients: ['outbox', 'calendar'],
      chatApiOrigin: 'https://api.example', ...options }
    return runShellScript(nativeShellInfoScript({ ...base, app, formFactor: capability.formFactor,
      ...nativeChatShellCapabilities(capability) })).window.__nessieNativeShell as Record<string, unknown>
  }
  for (const formFactor of ['phone', 'ipad', 'large-phone-landscape'] as const) {
    const shell = readShell({ formFactor, hasClientsLandscape: true })
    assert.deepEqual(shell.nativeClients, ['outbox', 'calendar'])
    assert.equal(shell.chatApiOrigin, 'https://api.example')
    assert.equal(shell.navigation, formFactor === 'ipad' ? 'sidebar' : 'tabs')
    const chatKeys = [
      'nativeStack', 'chatPreview', 'channelsHome', 'menuColumns', 'channelPanels', 'conversationSections',
    ]
    for (const key of chatKeys) {
      assert.equal(key in shell, false, key)
    }
  }
  assert.equal('nativeClients' in readShell({ hasNativeStack: false }), false)
  assert.equal('nativeClients' in readShell({ nativeClients: [] }), false)
  assert.equal('nativeClients' in readShell({ formFactor: 'large-phone-landscape' }), false)
  assert.equal('nativeClients' in readShell({ chatApiOrigin: undefined }), false)
  assert.equal('nativeClients' in readShell({}, 'family'), false)
  const preview = readShell({ formFactor: 'ipad', chatPreview: true })
  assert.equal(preview.nativeStack, 1)
  assert.equal(preview.chatPreview, 2)
  assert.equal(preview.channelPanels, 1)
  assert.equal(preview.conversationSections, 1)
  assert.equal(preview.navigation, 'tabs')
  const landscapePreview = readShell({
    formFactor: 'large-phone-landscape', hasClientsLandscape: true, chatPreview: true,
  })
  assert.deepEqual(landscapePreview.nativeClients, ['outbox', 'calendar'])
  assert.equal(landscapePreview.chatPreview, 2)
  assert.equal(landscapePreview.nativeStack, undefined)
})

test('only the installed Finance sections reach supported work shells', () => {
  const base: NativeShellInfo = {
    appIcon: null, bottomInset: 0, clientId: 'client-id', formFactor: 'phone', pendingPushPath: null,
    platform: 'ios', voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
    authCallbackUrl: 'nessie://auth/callback', app: 'nessie', chatApiOrigin: 'https://api.example',
    nativeStack: true, nativeClients: ['inbox'], nativeFinance: ['receipts', 'expenseReview', 'bad key'],
  }
  const sections = (options: Partial<NativeShellInfo>) => {
    const shell = runShellScript(nativeShellInfoScript({ ...base, ...options })).window.__nessieNativeShell
    return (shell as Record<string, unknown>).nativeFinance
  }
  assert.deepEqual(sections({}), ['receipts', 'expenseReview'])
  assert.deepEqual(sections({ nativeFinance: [...NATIVE_FINANCE_SECTIONS] }), NATIVE_FINANCE_SECTIONS)
  assert.deepEqual(sections({ formFactor: 'large-phone-landscape' }), ['receipts', 'expenseReview'])
  assert.deepEqual(sections({ platform: 'android', androidPages: 2, formFactor: 'tablet' }), ['receipts', 'expenseReview'])
  assert.equal(sections({ platform: 'android', androidPages: true }), undefined)
  assert.equal(sections({ app: 'family' }), undefined)
  assert.equal(sections({ nativeClients: [] }), undefined)
  assert.equal(sections({ nativeFinance: [] }), undefined)
  assert.equal(sections({ chatApiOrigin: undefined }), undefined)
})

test('a build advertises its native Dev screens only where it offers Clients in a stack', () => {
  const base: NativeShellInfo = {
    appIcon: null, bottomInset: 34, clientId: 'client-id', formFactor: 'phone', pendingPushPath: null,
    platform: 'ios', voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
    authCallbackUrl: 'nessie://auth/callback', app: 'nessie',
  }
  const readShell = (options: Partial<Parameters<typeof nativeChatShellCapabilities>[0]> = {}, app = 'nessie') => {
    const capability = { formFactor: base.formFactor, chatPreview: false, hasNativeStack: true,
      hasClientsLandscape: true, nativeClients: ['inbox'], nativeDev: ['work', 'machines', 'not a name'],
      chatApiOrigin: 'https://api.example', ...options }
    return runShellScript(nativeShellInfoScript({ ...base, app, formFactor: capability.formFactor,
      ...nativeChatShellCapabilities(capability) })).window.__nessieNativeShell as Record<string, unknown>
  }
  for (const formFactor of ['phone', 'ipad'] as const) {
    assert.deepEqual(readShell({ formFactor }).nativeDev, ['work', 'machines'])
  }
  // A turned phone keeps Clients beside its list and shows Dev on the page.
  const landscape = readShell({ formFactor: 'large-phone-landscape' })
  assert.deepEqual(landscape.nativeClients, ['inbox'])
  assert.equal('nativeDev' in landscape, false)
  assert.equal('nativeDev' in readShell({ nativeDev: [] }), false)
  assert.equal('nativeDev' in readShell({ nativeClients: [] }), false)
  assert.equal('nativeDev' in readShell({ hasNativeStack: false }), false)
  assert.equal('nativeDev' in readShell({ chatApiOrigin: undefined }), false)
  assert.equal('nativeDev' in readShell({ formFactor: 'tablet' }), false)
  assert.equal('nativeDev' in readShell({}, 'family'), false)
  // An Android phone has no stack and no native Clients: it draws Dev with its other preview pages.
  const android = (options: Partial<Parameters<typeof nativeChatShellCapabilities>[0]> = {}) => {
    const capability = { formFactor: 'phone' as const, chatPreview: true, hasNativeStack: false, nativeClients: [],
      nativeDev: ['work'], chatApiOrigin: 'https://api.example', ...options }
    return runShellScript(nativeShellInfoScript({ ...base, platform: 'android', formFactor: capability.formFactor,
      ...nativeChatShellCapabilities(capability) })).window.__nessieNativeShell as Record<string, unknown>
  }
  assert.deepEqual(android().nativeDev, ['work'])
  assert.equal(android().conversationSections, 1)
  assert.equal(android().channelPanels, 1)
  assert.equal('conversationSections' in android({ chatPreview: false }), false)
  assert.equal('conversationSections' in android({ formFactor: 'tablet' }), false)
  assert.equal('nativeClients' in android(), false)
  assert.equal('nativeDev' in android({ chatPreview: false }), false)
  assert.equal('nativeDev' in android({ formFactor: 'tablet' }), false)
})

test('a Clients destination carries across phone rotation only for the configured API and supported form', () => {
  const input = { hasNativeStack: true, hasClientsLandscape: true, nativeClients: ['dashboard'],
    chatApiOrigin: 'https://api.example' }
  const destination = { clientsStack: true, apiOrigin: input.chatApiOrigin }
  for (const chatPreview of [false, true]) {
    const portrait = nativeChatShellCapabilities({ ...input, chatPreview, formFactor: 'phone' })
    const landscape = nativeChatShellCapabilities({ ...input, chatPreview, formFactor: 'large-phone-landscape' })
    assert.equal(portrait.nativeStack, chatPreview)
    assert.equal(landscape.nativeStack, false)
    for (const shape of [portrait, landscape, portrait]) {
      assert.equal(claimsNativeClientsStack(shape, destination), true)
      assert.equal(claimsNativeClientsStack(shape, { ...destination, clientsStack: false }), false)
      assert.equal(claimsNativeClientsStack(shape, { ...destination, apiOrigin: 'https://other.example' }), false)
    }
  }
  const legacy = nativeChatShellCapabilities({ ...input, hasClientsLandscape: false, chatPreview: true,
    formFactor: 'large-phone-landscape' })
  assert.equal(claimsNativeClientsStack(legacy, destination), false)
})

test('only well-formed Clients section names leave the module', () => {
  assert.deepEqual(readNativeClientsSections(['outbox', 'outbox', 'crmSettings', '../x', 7, '']), ['outbox', 'crmSettings'])
  assert.deepEqual(readNativeClientsSections('outbox'), [])
  assert.deepEqual(readNativeClientsSections(undefined), [])
})

test('iOS enables native Channels and the unified stack by default across dev, direct and store builds', () => {
  for (const input of [
    { installed: true, platform: 'ios', dev: true },
    { installed: true, platform: 'ios', dev: false, releaseChannel: 'direct' },
    { installed: true, platform: 'ios', dev: false, releaseChannel: 'store' },
    { installed: true, platform: 'ios', dev: false, releaseChannel: 'store', envValue: '1' },
  ]) {
    assert.equal(resolveChatPreviewEnabled(input), true, JSON.stringify(input))
  }
  assert.equal(resolveChatPreviewEnabled({ installed: true, platform: 'ios', dev: true, envValue: '0' }), false)
  assert.equal(resolveChatPreviewEnabled({ installed: false, platform: 'ios', dev: true }), false)
  assert.equal(resolveChatPreviewEnabled({ installed: true, platform: 'android', dev: true }), false)
  assert.equal(resolveChatPreviewEnabled({ installed: true, platform: 'android', dev: true, envValue: '1' }), true)
  assert.equal(
    resolveChatPreviewEnabled({ installed: true, platform: 'android', dev: false, releaseChannel: 'store', envValue: '1' }),
    false,
  )
})

test('only installed Admin pages on an admitted shell reach the hosted route coordinator', () => {
  const base: NativeShellInfo = {
    appIcon: null, bottomInset: 34, clientId: 'client-id', formFactor: 'phone', pendingPushPath: null,
    platform: 'ios', voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
    authCallbackUrl: 'nessie://auth/callback', app: 'nessie', nativeAdmin: ['agents', 'unknown', 'agents'],
    nativeStack: true, chatPreview: true, chatApiOrigin: 'https://api.example',
  }
  const read = (override: Partial<NativeShellInfo>) => (runShellScript(nativeShellInfoScript({
    ...base, ...override,
  })).window.__nessieNativeShell as Record<string, unknown>).nativeAdmin
  assert.deepEqual(read({}), ['agents'])
  const wide = { formFactor: 'large-phone-landscape' as const, nativeStack: false, nativeClients: ['inbox'] }
  assert.deepEqual(read(wide), ['agents'])
  assert.equal(read({ ...wide, nativeClients: [] }), undefined)
  assert.equal(read({ ...wide, chatPreview: false }), undefined)
  assert.deepEqual(read({ platform: 'android', androidPages: 2, formFactor: 'tablet' }), ['agents'])
  assert.equal(read({ platform: 'android', androidPages: true }), undefined)
  assert.equal(read({ app: 'family' }), undefined)
  assert.equal(read({ nativeStack: false }), undefined)
  assert.equal(read({ chatApiOrigin: undefined }), undefined)
})

test('only the family app advertises the family screens, in its stack on iOS and as pages on Android', () => {
  const base: NativeShellInfo = {
    appIcon: null, bottomInset: 34, clientId: 'client-id', formFactor: 'phone', pendingPushPath: null,
    platform: 'ios', voiceCall: false, connectorAuthorizationAcknowledgement: true, fileExport: true,
    authCallbackUrl: 'nessie-family://auth/callback', app: 'family', nativeFamily: ['home', 'lists', 'bad name', 'home'],
    nativeStack: true, chatPreview: true, chatApiOrigin: 'https://api.example',
  }
  const read = (override: Partial<NativeShellInfo>) => runShellScript(nativeShellInfoScript({
    ...base, ...override,
  })).window.__nessieNativeShell as Record<string, unknown>
  assert.deepEqual(read({}).nativeFamily, ['home', 'lists'])
  assert.deepEqual(read({ formFactor: 'ipad' }).nativeFamily, ['home', 'lists'])
  // The work app's own sections stay out of a family build.
  for (const key of ['nativeClients', 'nativeDev', 'nativeProjects', 'nativeFinance', 'nativeAdmin', 'nativeReleaseNotes']) {
    assert.equal(read({ nativeClients: ['inbox'], nativeDev: ['work'], nativeProjects: ['menu'],
      nativeFinance: ['overview'], nativeAdmin: ['agents'] })[key], undefined, key)
  }
  assert.equal(read({ app: 'nessie' }).nativeFamily, undefined)
  assert.equal(read({ nativeStack: false }).nativeFamily, undefined)
  assert.equal(read({ chatPreview: false }).nativeFamily, undefined)
  assert.equal(read({ chatApiOrigin: undefined }).nativeFamily, undefined)
  assert.equal(read({ nativeFamily: [] }).nativeFamily, undefined)

  const android = { platform: 'android' as const, nativeStack: false, chatPreview: false, androidPages: 2 as const }
  for (const formFactor of ['phone', 'tablet', 'large-phone-landscape'] as const) {
    const shell = read({ ...android, formFactor })
    assert.deepEqual(shell.nativeFamily, ['home', 'lists'], formFactor)
    assert.equal(shell.androidPages, 2)
    assert.equal(shell.chatApiOrigin, 'https://api.example')
  }
  assert.equal(read({ ...android, androidPages: true }).nativeFamily, undefined)
  assert.equal(read({ ...android, androidPages: true }).androidPages, undefined)
})

test('advertises nativeProjects on iOS and Android Compose builds', () => {
  const base = {
    appIcon: null,
    bottomInset: 0,
    clientId: 'client-id',
    pendingPushPath: null,
    voiceCall: false,
    connectorAuthorizationAcknowledgement: false,
    fileExport: false,
    authCallbackUrl: 'nessie://auth/callback',
  }
  const ios = runShellScript(nativeShellInfoScript({
    ...base,
    app: 'nessie',
    platform: 'ios',
    formFactor: 'phone',
    ...nativeChatShellCapabilities({
      formFactor: 'phone',
      chatPreview: true,
      hasNativeStack: true,
      nativeClients: ['inbox'],
      nativeProjects: ['menu', 'directory', 'board', 'knowledge', 'search', 'news', 'feedback'],
      chatApiOrigin: 'https://api.example',
    }),
  })).window.__nessieNativeShell as Record<string, unknown>
  assert.equal(ios.nativeReleaseNotes, 1)
  assert.deepEqual(ios.nativeProjects, ['menu', 'directory', 'board', 'knowledge', 'search', 'news', 'feedback'])

  const android = runShellScript(nativeShellInfoScript({
    ...base,
    app: 'nessie',
    platform: 'android',
    formFactor: 'phone',
    ...nativeChatShellCapabilities({
      formFactor: 'phone',
      chatPreview: true,
      hasNativeStack: false,
      nativeClients: [],
      nativeProjects: ['menu', 'directory', 'board'],
      chatApiOrigin: 'https://api.example',
    }),
  })).window.__nessieNativeShell as Record<string, unknown>
  assert.equal(android.nativeReleaseNotes, undefined)
  assert.deepEqual(android.nativeProjects, ['menu', 'directory', 'board'])
})
