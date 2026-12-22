import type { ScreenBarMessage } from '@nessie/screen-bar'
import assert from 'node:assert/strict'
import test from 'node:test'

import { handleNativeShellMessage } from './native-shell-message-handler'
import {
  DEFAULT_LAST_KNOWN_SCREEN,
  type LastKnownScreen,
} from './native-shell-layout'
import { TABS, type TabDef } from './tabs'

const buildInput = () => {
  const state = {
    hapticKinds: [] as string[],
    index: 0,
    lastBackDepth: undefined as boolean | undefined,
    lastKnownScreen: DEFAULT_LAST_KNOWN_SCREEN as LastKnownScreen,
    screenBar: null as ScreenBarMessage | null,
    menuActive: false,
    appIcons: [] as string[],
    voiceCalls: [] as Array<{ action: string; detail?: unknown }>,
  }
  const screenActiveRef = { current: false }
  const input = {
    acknowledgeExternalAuthDelivery: () => undefined,
    acknowledgePushPath: () => false,
    currentPathRef: { current: null as string | null },
    dismissNativeMenus: () => undefined,
    dismissNotifications: () => undefined,
    dispatchPresentation: () => undefined,
    endNativeVoiceCall: () => { state.voiceCalls.push({ action: 'end' }) },
    ensureNativePushRegistration: () => undefined,
    flushExternalAuthDelivery: () => undefined,
    get lastKnownScreen() { return state.lastKnownScreen },
    leavingPath: null as string | null,
    markBooted: () => undefined,
    noteTransientMenu: (active: boolean) => { state.menuActive = active },
    noteBackState: (hasBackDepth: boolean) => { state.lastBackDepth = hasBackDepth },
    openConnectorAuthorization: async () => 'opened' as const,
    openExternalUrl: () => undefined,
    reconcileNativeAttention: async () => undefined,
    replayPendingPushPath: () => null,
    runExternalAuth: async () => undefined,
    runScript: () => undefined,
    screenActiveRef,
    setAppIcon: (icon: string) => { state.appIcons.push(icon) },
    setCurrentPath: () => undefined,
    setIndex: (value: number | ((current: number) => number)) => {
      state.index = typeof value === 'function' ? value(state.index) : value
    },
    setLastKnownScreen: (screen: LastKnownScreen) => { state.lastKnownScreen = screen },
    setScreenBar: (bar: ScreenBarMessage | null) => { state.screenBar = bar },
    startScreenBarTransition: () => undefined,
    setNativeVoiceCallMuted: (muted: boolean) => {
      state.voiceCalls.push({ action: 'mute', detail: muted })
    },
    startNativeVoiceCall: (provisioning: unknown) => {
      state.voiceCalls.push({ action: 'start', detail: provisioning })
    },
    triggerHaptic: (kind: string) => state.hapticKinds.push(kind),
  }
  return { input, screenActiveRef, state }
}

test('nessie:screen updates the last-known screen and selects its section\'s tab', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage({
    depth: 2,
    hasBack: true,
    path: '/knowledge-base/space_1/page_1',
    screenType: 'detail',
    section: 'knowledge',
    title: 'Runbook',
    type: 'nessie:screen',
  }, input)

  assert.deepEqual(state.lastKnownScreen, {
    depth: 2,
    hasBack: true,
    section: 'knowledge',
    title: 'Runbook',
    type: 'detail',
  })
  assert.equal(state.index, TABS.findIndex((tab) => tab.key === 'knowledge'))
})

test('the screen the page is sent away from does not take the tab back', () => {
  const { input, state } = buildInput()
  const screen = (section: string, path: string) => handleNativeShellMessage({
    depth: 0, hasBack: false, path, screenType: 'root', section, title: section, type: 'nessie:screen',
  }, input)
  const tab = (key: string) => TABS.findIndex((entry) => entry.key === key)

  state.index = tab('knowledge')
  input.leavingPath = '/channels?view=all'
  screen('channels', '/channels')
  assert.equal(state.index, tab('knowledge'))
  assert.equal(state.lastKnownScreen.section, 'channels')
  screen('projects', '/projects')
  assert.equal(state.index, tab('projects'))
})

test('an invalid route cannot mark the WebView booted or replace the recovery path', () => {
  const { input } = buildInput()
  let boots = 0
  input.markBooted = () => { boots += 1 }
  input.currentPathRef.current = '/settings'
  handleNativeShellMessage({ type: 'nessie:route', path: '//other.test' }, input)
  assert.equal(boots, 0)
  assert.equal(input.currentPathRef.current, '/settings')
  handleNativeShellMessage({ type: 'nessie:route', path: '/channels/a' }, input)
  assert.equal(boots, 1)
  assert.equal(input.currentPathRef.current, '/channels/a')
})

test('Comms reader selects its tab and retains native Back', () => {
  const { input, state } = buildInput()
  handleNativeShellMessage({
    depth: 1,
    hasBack: true,
    path: '/comms/conversations/conversation_1',
    screenType: 'detail',
    section: 'comms',
    title: 'Conversation',
    type: 'nessie:screen',
  }, input)

  assert.equal(state.index, TABS.findIndex((tab) => tab.key === 'comms'))
  assert.equal(state.lastKnownScreen.section, 'comms')
  assert.equal(state.lastBackDepth, true)
})

test('hardware Back consumption follows nessie:screen.hasBack', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage({
    depth: 0,
    hasBack: false,
    path: '/channels',
    screenType: 'root',
    section: 'channels',
    title: 'Channels',
    type: 'nessie:screen',
  }, input)
  assert.equal(state.lastBackDepth, false)

  handleNativeShellMessage({
    depth: 1,
    hasBack: true,
    path: '/channels/channel_1',
    screenType: 'detail',
    section: 'channels',
    title: 'General',
    type: 'nessie:screen',
  }, input)
  assert.equal(state.lastBackDepth, true)
})

// During the admin's transition the shell may still see a plain
// nessie:back-state message; once nessie:screen has started arriving it
// stays authoritative and a stale back-state no longer overrides it.
test('nessie:screen wins over a nessie:back-state message once it has arrived', () => {
  const { input, screenActiveRef, state } = buildInput()

  // Before any nessie:screen message, back-state applies normally.
  handleNativeShellMessage({ hasBackDepth: true, type: 'nessie:back-state' }, input)
  assert.equal(state.lastBackDepth, true)
  assert.equal(screenActiveRef.current, false)

  handleNativeShellMessage({
    depth: 0,
    hasBack: false,
    path: '/channels',
    screenType: 'root',
    section: 'channels',
    title: 'Channels',
    type: 'nessie:screen',
  }, input)
  assert.equal(screenActiveRef.current, true)
  assert.equal(state.lastBackDepth, false)

  // A stale nessie:back-state arriving afterward no longer overrides it.
  handleNativeShellMessage({ hasBackDepth: true, type: 'nessie:back-state' }, input)
  assert.equal(state.lastBackDepth, false)
})

test('nessie:search-overlay closing restores the last-known section\'s tab, not a path match', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage({
    depth: 0,
    hasBack: false,
    path: '/admin',
    screenType: 'root',
    section: 'admin',
    title: 'Admin',
    type: 'nessie:screen',
  }, input)
  assert.equal(state.index, TABS.findIndex((tab) => tab.key === 'admin'))

  handleNativeShellMessage({ active: true, type: 'nessie:search-overlay' }, input)
  assert.equal(state.index, TABS.findIndex((tab) => tab.key === 'search'))

  handleNativeShellMessage({ active: false, type: 'nessie:search-overlay' }, input)
  assert.equal(state.index, TABS.findIndex((tab) => tab.key === 'admin'))
})

const VOICE_CALL_PROVISIONING = {
  ownerKey: 'caller-A',
  agentName: 'Personal Assistant',
  apiBaseUrl: 'https://api.nessie.works',
  installationId: '8f2e6d9a-1c3b-4a5e-9f70-2b6c8d1e4a30',
  refreshAfter: '2026-09-03T11:30:00.000Z',
  token: 'nvc1_abc',
  tokenExpiresAt: '2026-09-03T12:00:00.000Z',
}

test('nessie:voice-call-start hands the credential to the native call', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage(
    { type: 'nessie:voice-call-start', voiceCall: VOICE_CALL_PROVISIONING },
    input,
  )

  assert.deepEqual(state.voiceCalls, [{ action: 'start', detail: VOICE_CALL_PROVISIONING }])
})

test('a malformed voice-call-start is ignored rather than started', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage(
    { type: 'nessie:voice-call-start', voiceCall: { token: 'nvc1_abc' } },
    input,
  )

  assert.deepEqual(state.voiceCalls, [])
})

test('the two in-call controls reach the native call', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage({ muted: true, type: 'nessie:voice-call-mute' }, input)
  handleNativeShellMessage({ type: 'nessie:voice-call-end' }, input)

  assert.deepEqual(state.voiceCalls, [
    { action: 'mute', detail: true },
    { action: 'end' },
  ])
})

test('the bridge forwards parsed per-layer bars and explicit retirements', () => {
  const { input, state } = buildInput()
  const message: ScreenBarMessage = { type: 'nessie:screen-bar', layerKey: 'channels:2:channel',
    bar: { title: 'Design review', subtitle: null, leading: { kind: 'back', label: 'Channels' }, items: [] } }
  handleNativeShellMessage(message, input)
  assert.deepEqual(state.screenBar, message)
  assert.equal(state.lastKnownScreen.type, 'root')
  handleNativeShellMessage({ type: 'nessie:screen-bar', layerKey: null, bar: null }, input)
  assert.deepEqual(state.screenBar, { type: 'nessie:screen-bar', layerKey: null, bar: null })
  handleNativeShellMessage({ ...message, bar: { title: 'broken' } }, input)
  assert.equal(state.screenBar?.bar, null, 'malformed bars cannot replace a valid retirement')
})

test('nessie:app-icon hands a known icon to the native switch', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage({ type: 'nessie:app-icon', icon: 'dark' }, input)
  handleNativeShellMessage({ type: 'nessie:app-icon', icon: 'light' }, input)

  assert.deepEqual(state.appIcons, ['dark', 'light'])
})

test('nessie:app-icon ignores an icon the shell does not ship', () => {
  const { input, state } = buildInput()

  handleNativeShellMessage({ type: 'nessie:app-icon', icon: 'sepia' }, input)
  handleNativeShellMessage({ type: 'nessie:app-icon' }, input)

  assert.deepEqual(state.appIcons, [])
})

test('both transient-menu states reach Android hardware Back independently of screen messages', () => {
  const { input, state, screenActiveRef } = buildInput()
  screenActiveRef.current = true
  handleNativeShellMessage({ type: 'nessie:transient-menu', active: true }, input)
  assert.equal(state.menuActive, true)
  handleNativeShellMessage({ type: 'nessie:transient-menu', active: false }, input)
  assert.equal(state.menuActive, false)
})


test('ordered native destinations select project shortcuts and retire on sign out', () => {
  const { input, state } = buildInput()
  let tabs: TabDef[] = TABS
  const native = { ...input, get tabs() { return tabs }, setTabs: (next: TabDef[]) => { tabs = next } }
  const id = '12345678-1234-4234-8234-123456789012'
  input.currentPathRef.current = '/projects/' + id
  handleNativeShellMessage({ type: 'nessie:navigation-tabs', tabs: [
    { id: 'project:' + id, path: '/projects/' + id, title: 'Launch' },
    { id: 'channels', path: '/channels', title: 'Channels' },
  ] }, native)
  assert.equal(tabs[0].key, 'project:' + id)
  handleNativeShellMessage({ type: 'nessie:screen', section: 'projects', path: '/projects/' + id,
    screenType: 'detail', title: 'Launch', hasBack: true, depth: 1 }, native)
  assert.equal(state.index, 0)
  handleNativeShellMessage({ type: 'nessie:route', path: '/login' }, native)
  assert.equal(tabs, TABS)
  assert.equal(state.index, 0)
})

test('a family screen is tracked and selects its tab in the family list', () => {
  const { input, state } = buildInput()
  let tabs: TabDef[] = TABS
  const native = { ...input, get tabs() { return tabs }, setTabs: (next: TabDef[]) => { tabs = next } }
  handleNativeShellMessage({ type: 'nessie:navigation-tabs', tabs: [
    { id: 'family-home', path: '/family', title: 'Home' },
    { id: 'family-chat', path: '/family/chat', title: 'Chat' },
    { id: 'family-lists', path: '/family/lists', title: 'Lists' },
    { id: 'family-me', path: '/family/me', title: 'Me' },
  ] }, native)
  handleNativeShellMessage({ type: 'nessie:screen', section: 'family-chat', path: '/family/chat/channel_1',
    screenType: 'detail', title: 'Family', hasBack: true, depth: 1 }, native)
  assert.equal(state.lastKnownScreen.section, 'family-chat')
  assert.equal(state.lastKnownScreen.title, 'Family')
  assert.equal(state.index, 1)
  handleNativeShellMessage({ type: 'nessie:screen', section: 'family-me', path: '/family/me',
    screenType: 'root', title: 'Me', hasBack: false, depth: 0 }, native)
  assert.equal(state.index, 3)
})

test('nessie:external-auth passes the page\'s requested return to the auth session', () => {
  const { input } = buildInput()
  const calls: unknown[][] = []
  const native = { ...input, runExternalAuth: async (...args: unknown[]) => { calls.push(args) } }
  handleNativeShellMessage({ type: 'nessie:external-auth', url: 'https://sso.example/auth', state: 's1',
    callbackUrl: 'nessie-family://auth/callback' }, native)
  handleNativeShellMessage({ type: 'nessie:external-auth', url: 'https://sso.example/auth' }, native)
  assert.deepEqual(calls, [
    ['https://sso.example/auth', 's1', 'nessie-family://auth/callback'],
    ['https://sso.example/auth', undefined, undefined],
  ])
})
