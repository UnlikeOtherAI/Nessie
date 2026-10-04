import assert from 'node:assert/strict'
import test from 'node:test'

import {
  dispatchExternalAuthorizationUrl,
  dispatchExternalUrl,
  NativeAuthorizationOpenError,
  prepareNativeAuthorizationAcknowledgement,
} from '../src/lib/open-external-url.js'

test('dispatches external URLs to the desktop opener before considering mobile', async () => {
  const opened: string[] = []
  const posted: string[] = []

  const destination = await dispatchExternalUrl('https://meet.google.com/abc-defg-hij', {
    isDesktop: () => true,
    isMobile: () => true,
    openDesktopUrl: async (url) => { opened.push(url) },
    postMobileMessage: (message) => posted.push(message),
  })

  assert.equal(destination, 'desktop')
  assert.deepEqual(opened, ['https://meet.google.com/abc-defg-hij'])
  assert.deepEqual(posted, [])
})

test('posts the typed native bridge message for the React Native shell', async () => {
  const posted: string[] = []

  const destination = await dispatchExternalUrl('https://teams.microsoft.com/l/meetup-join/example', {
    isDesktop: () => false,
    isMobile: () => true,
    openDesktopUrl: async () => { throw new Error('desktop opener must not run') },
    postMobileMessage: (message) => posted.push(message),
  })

  assert.equal(destination, 'mobile')
  assert.deepEqual(posted.map((message) => JSON.parse(message)), [{
    type: 'nessie:open-external',
    url: 'https://teams.microsoft.com/l/meetup-join/example',
  }])
})

test('leaves ordinary browser navigation to the caller anchor', async () => {
  const destination = await dispatchExternalUrl('https://meet.google.com/abc-defg-hij', {
    isDesktop: () => false,
    isMobile: () => false,
    openDesktopUrl: async () => { throw new Error('desktop opener must not run') },
    postMobileMessage: () => { throw new Error('mobile bridge must not run') },
  })

  assert.equal(destination, 'browser')
})

test('requires an advertised native acknowledgement for billing hosted pages', async () => {
  const posted: string[] = []
  await assert.rejects(dispatchExternalAuthorizationUrl('https://pay.example/session', {
    isDesktop: () => false,
    isMobile: () => true,
    openDesktopUrl: async () => undefined,
    postMobileMessage: (message) => posted.push(message),
    supportsNativeAuthorizationAcknowledgement: () => false,
  }, { requireMobileAcknowledgement: true }), (error: unknown) =>
    error instanceof NativeAuthorizationOpenError && error.code === 'unsupported')

  assert.deepEqual(posted, [])
})

test('keeps native connector callers fire-and-forget unless acknowledgement is required', async () => {
  const posted: string[] = []
  const destination = await dispatchExternalAuthorizationUrl('https://idp.example/authorize', {
    isDesktop: () => false,
    isMobile: () => true,
    openDesktopUrl: async () => undefined,
    postMobileMessage: (message) => posted.push(message),
  })

  assert.equal(destination, 'mobile')
  assert.deepEqual(posted.map((message) => JSON.parse(message)), [{
    authorizationUrl: 'https://idp.example/authorize',
    type: 'nessie:connector-authorization',
  }])
})

test('subscribes before posting and waits for the correlated native result', async () => {
  let registered = false
  const posted: string[] = []
  let resolveAcknowledgement: ((outcome: 'opened' | 'failed') => void) | undefined
  const pending = dispatchExternalAuthorizationUrl('https://pay.example/session', {
    isDesktop: () => false,
    isMobile: () => true,
    openDesktopUrl: async () => undefined,
    postMobileMessage: (message) => {
      assert.equal(registered, true)
      posted.push(message)
      resolveAcknowledgement?.('opened')
    },
    supportsNativeAuthorizationAcknowledgement: () => true,
    prepareNativeAuthorizationAcknowledgement: () => {
      registered = true
      return {
        promise: new Promise((resolve) => { resolveAcknowledgement = resolve }),
        cancel: () => undefined,
      }
    },
    createRequestId: () => 'request-1',
  }, { requireMobileAcknowledgement: true })

  assert.equal(await pending, 'mobile')
  assert.deepEqual(posted.map((message) => JSON.parse(message)), [{
    authorizationUrl: 'https://pay.example/session',
    requestId: 'request-1',
    type: 'nessie:connector-authorization',
  }])
})

test('ignores mismatched and late native authorization results', async () => {
  const listeners = new Map<string, EventListener>()
  let expire: (() => void) | undefined
  const host = {
    addEventListener: (type: string, listener: EventListener) => { listeners.set(type, listener) },
    removeEventListener: (type: string) => { listeners.delete(type) },
    setTimeout: (callback: () => void) => { expire = callback; return 1 },
    clearTimeout: () => undefined,
  } as unknown as Window
  const acknowledgement = prepareNativeAuthorizationAcknowledgement('current', 100, host)
  const dispatch = (detail: unknown): void => {
    const event = Object.assign(new Event('nessie:native-connector-authorization-result'), { detail })
    listeners.get(event.type)?.(event)
  }

  dispatch({ requestId: 'other', outcome: 'opened' })
  dispatch({ requestId: 'current', outcome: 'opened' })
  assert.equal(await acknowledgement.promise, 'opened')
  dispatch({ requestId: 'current', outcome: 'failed' })
  assert.equal(listeners.size, 0)

  const late = prepareNativeAuthorizationAcknowledgement('late', 100, host)
  expire?.()
  await assert.rejects(late.promise, (error: unknown) =>
    error instanceof NativeAuthorizationOpenError && error.code === 'unconfirmed')
  dispatch({ requestId: 'late', outcome: 'opened' })
  assert.equal(listeners.size, 0)
})

test('keeps an explicit native opener failure distinct from an unconfirmed timeout', async () => {
  const listeners = new Map<string, EventListener>()
  const host = {
    addEventListener: (type: string, listener: EventListener) => { listeners.set(type, listener) },
    removeEventListener: (type: string) => { listeners.delete(type) },
    setTimeout: () => 1,
    clearTimeout: () => undefined,
  } as unknown as Window
  const acknowledgement = prepareNativeAuthorizationAcknowledgement('failed', 100, host)
  const event = Object.assign(
    new Event('nessie:native-connector-authorization-result'),
    { detail: { requestId: 'failed', outcome: 'failed' } },
  )
  listeners.get(event.type)?.(event)
  await assert.rejects(acknowledgement.promise, (error: unknown) =>
    error instanceof NativeAuthorizationOpenError && error.code === 'failed')
})
