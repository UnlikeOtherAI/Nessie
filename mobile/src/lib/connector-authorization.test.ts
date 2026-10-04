import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isConnectorAuthorizationMessage,
  isConnectorAuthorizationUrl,
  openConnectorAuthorizationUrl,
} from './connector-authorization'
import { handleNativeShellMessage } from './native-shell-message-handler'
import type { NativeShellMessage } from './native-shell-message'
import { DEFAULT_LAST_KNOWN_SCREEN } from './native-shell-layout'

test('connector authorization accepts only a credential-free HTTPS URL', () => {
  assert.equal(isConnectorAuthorizationUrl('https://idp.example/authorize?state=one'), true)
  assert.equal(isConnectorAuthorizationUrl('http://idp.example/authorize'), false)
  assert.equal(isConnectorAuthorizationUrl('javascript:alert(1)'), false)
  assert.equal(isConnectorAuthorizationUrl('https://person:secret@idp.example/authorize'), false)
  assert.equal(isConnectorAuthorizationUrl('not a URL'), false)
})

test('the narrow bridge message launches connector authorization, never a call link', async () => {
  const connectorUrls: string[] = []
  const externalUrls: string[] = []
  const externalAuthUrls: string[] = []
  const scripts: string[] = []
  const input = {
    acknowledgeExternalAuthDelivery: () => undefined,
    acknowledgePushPath: () => false,
    currentPathRef: { current: null },
    dismissNativeMenus: () => undefined,
    dismissNotifications: () => undefined,
    dispatchPresentation: () => undefined,
    endNativeVoiceCall: () => undefined,
    ensureNativePushRegistration: () => undefined,
    flushExternalAuthDelivery: () => undefined,
    lastKnownScreen: DEFAULT_LAST_KNOWN_SCREEN,
    markBooted: () => undefined,
    noteTransientMenu: () => undefined,
    noteBackState: () => undefined,
    openConnectorAuthorization: async (url: string) => { connectorUrls.push(url); return 'opened' as const },
    openExternalUrl: (url: string) => externalUrls.push(url),
    reconcileNativeAttention: async () => undefined,
    replayPendingPushPath: () => null,
    runExternalAuth: async (url: string) => { externalAuthUrls.push(url) },
    runScript: (script: string) => scripts.push(script),
    setAppIcon: () => undefined,
    screenActiveRef: { current: false },
    setCurrentPath: () => undefined,
    setIndex: () => undefined,
    setLastKnownScreen: () => undefined,
    setScreenBar: () => undefined,
    startScreenBarTransition: () => undefined,
    setNativeVoiceCallMuted: () => undefined,
    startNativeVoiceCall: () => undefined,
    triggerHaptic: () => undefined,
  }
  const message = {
    authorizationUrl: 'https://idp.example/authorize?state=one',
    requestId: 'billing-request-1',
    type: 'nessie:connector-authorization',
  }

  assert.equal(isConnectorAuthorizationMessage(message), true)
  handleNativeShellMessage(message, input)
  await Promise.resolve()

  assert.deepEqual(connectorUrls, ['https://idp.example/authorize?state=one'])
  assert.deepEqual(externalUrls, [])
  assert.deepEqual(externalAuthUrls, [])
  assert.match(scripts[0] ?? '', /"requestId":"billing-request-1","outcome":"opened"/)
})

test('the haptic bridge message routes to the native trigger, never a connector or call URL', () => {
  const connectorUrls: string[] = []
  const externalUrls: string[] = []
  const hapticKinds: string[] = []
  const input = {
    acknowledgeExternalAuthDelivery: () => undefined,
    acknowledgePushPath: () => false,
    currentPathRef: { current: null },
    dismissNativeMenus: () => undefined,
    dismissNotifications: () => undefined,
    dispatchPresentation: () => undefined,
    endNativeVoiceCall: () => undefined,
    ensureNativePushRegistration: () => undefined,
    flushExternalAuthDelivery: () => undefined,
    lastKnownScreen: DEFAULT_LAST_KNOWN_SCREEN,
    markBooted: () => undefined,
    noteTransientMenu: () => undefined,
    noteBackState: () => undefined,
    openConnectorAuthorization: async (url: string) => { connectorUrls.push(url); return 'opened' as const },
    openExternalUrl: (url: string) => externalUrls.push(url),
    reconcileNativeAttention: async () => undefined,
    replayPendingPushPath: () => null,
    runExternalAuth: async () => undefined,
    runScript: () => undefined,
    setAppIcon: () => undefined,
    screenActiveRef: { current: false },
    setCurrentPath: () => undefined,
    setIndex: () => undefined,
    setLastKnownScreen: () => undefined,
    setScreenBar: () => undefined,
    startScreenBarTransition: () => undefined,
    setNativeVoiceCallMuted: () => undefined,
    startNativeVoiceCall: () => undefined,
    triggerHaptic: (kind: string) => hapticKinds.push(kind),
  }

  handleNativeShellMessage({ type: 'nessie:haptic', haptic: 'warning' }, input)

  assert.deepEqual(hapticKinds, ['warning'])
  assert.deepEqual(connectorUrls, [])
  assert.deepEqual(externalUrls, [])

  // An unknown kind is not the haptic message at all — it falls through
  // rather than reaching the native trigger with a value expo-haptics cannot map.
  const unknownKind = { type: 'nessie:haptic', haptic: 'extreme' } as unknown as NativeShellMessage
  handleNativeShellMessage(unknownKind, input)
  assert.deepEqual(hapticKinds, ['warning'])
})

test('the native shell confirms a validated authorization URL after the OS accepts it', async () => {
  const opened: string[] = []
  assert.equal(
    await openConnectorAuthorizationUrl('https://idp.example/authorize?state=one', async (url) => {
      opened.push(url)
    }),
    'opened',
  )
  assert.deepEqual(opened, ['https://idp.example/authorize?state=one'])

  assert.equal(
    await openConnectorAuthorizationUrl('https://person:secret@idp.example/authorize', async (url) => {
      opened.push(url)
    }),
    'failed',
  )
  assert.deepEqual(opened, ['https://idp.example/authorize?state=one'])
})

test('reports synchronous and asynchronous operating-system opener failures', async () => {
  const syncResult = await openConnectorAuthorizationUrl(
    'https://idp.example/authorize?state=one',
    () => {
      throw new Error('native launcher lost its receiver')
    },
  )
  const asyncResult = await openConnectorAuthorizationUrl(
    'https://idp.example/authorize?state=one',
    async () => { throw new Error('OS rejected the URL') },
  )

  assert.equal(syncResult, 'failed')
  assert.equal(asyncResult, 'failed')
})
