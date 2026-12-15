import assert from 'node:assert/strict'
import test from 'node:test'
import { installBrowserErrorReporting, type BrowserErrorKind } from '@nessie/error-reporting/browser'
import {
  adminReportingOptions, redactSentryEvent, resolveAdminRouteTemplate,
  safeAsset, safeBrowserError, safeSentryEvent,
} from '../src/lib/error-reporting'

const ORIGIN = 'https://app.nessie.works'

const withReportingBrowser = (run: () => void): void => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const browser = Object.assign(new EventTarget(), { location: new URL(ORIGIN) })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser })
  try {
    run()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('only same-origin JavaScript assets are included', () => {
  assert.equal(safeAsset(`${ORIGIN}/assets/index-aB9_2.js?token=private`, ORIGIN),
    '/assets/index-aB9_2.js')
  assert.equal(safeAsset(`${ORIGIN}/projects/private.js`, ORIGIN), undefined)
  assert.equal(safeAsset('https://other.example/assets/index-a.js', ORIGIN), undefined)
  assert.equal(safeAsset('javascript:alert(1)', ORIGIN), undefined)
})

test('exception reports exclude message, stack, route and arbitrary error names', () => {
  const error = Object.assign(new Error('private conversation and token'), {
    name: 'private tenant',
    stack: 'private user and message',
  })
  const safe = safeBrowserError('javascript', error, ORIGIN,
    `${ORIGIN}/assets/main-abc123.js?secret=private`, 17, 22)
  const event = safeSentryEvent(safe)
  const serialized = JSON.stringify(event)

  assert.equal(safe.name, 'Error')
  assert.equal(safe.asset, '/assets/main-abc123.js')
  assert.equal(safe.line, 17)
  assert.equal(safe.column, 22)
  assert.equal(event.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename,
    '/assets/main-abc123.js')
  assert.doesNotMatch(serialized, /private|secret|token|conversation|tenant/)
})

test('promise reports retain a safe class without inspecting the rejected value', () => {
  const error = new TypeError('person@example.com')
  const event = safeSentryEvent(safeBrowserError('promise', error, ORIGIN))
  assert.match(event.message ?? '', /promise TypeError/)
  assert.doesNotMatch(JSON.stringify(event), /person@example.com/)
})

test('browser and route hooks report a thrown value once with its allowlisted frame', () => withReportingBrowser(() => {
  const browser = globalThis.window
  browser.location.pathname = '/channels/private-channel/threads/private-thread'
  const seen: ReturnType<typeof safeSentryEvent>[] = []
  const report = installBrowserErrorReporting({
    ...adminReportingOptions(undefined, {}),
    getRouteTemplate: () => resolveAdminRouteTemplate([
      { path: '/channels/:channelId/threads/:threadId' },
    ], browser.location.pathname),
    onEvent: (event) => seen.push(event),
  })
  const thrown = Object.assign(new TypeError('private chat'), {
    stack: 'TypeError: private chat\n'
      + '    at extension (https://external.example/assets/external.js:2:3)\n'
      + `    at render (${ORIGIN}/assets/threads-abc.mjs?token=private#data:41:52)`,
  })
  assert.equal(report(thrown, 'router'), true)
  browser.dispatchEvent(Object.assign(new Event('error'), { error: thrown, filename: '' }))
  browser.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: thrown }))
  assert.equal(report(thrown, 'react-caught'), false)
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.tags?.['route_template'], '/channels/:channelId/threads/:threadId')
  assert.deepEqual(seen[0]?.exception?.values?.[0]?.stacktrace?.frames, [
    { filename: '/assets/threads-abc.mjs', lineno: 41, colno: 52 },
  ])
  assert.doesNotMatch(JSON.stringify(seen), /private|token|external\.example/)
}))

test('transport allowlist rejects arbitrary events and strips added context', () => {
  const safe = safeSentryEvent(safeBrowserError('react', new Error('private'), ORIGIN))
  const withContext = {
    ...safe,
    type: undefined,
    request: { url: `${ORIGIN}/private/thread?token=secret` },
    user: { email: 'person@example.com' },
  }
  const redacted = redactSentryEvent(withContext)
  assert.ok(redacted)
  assert.doesNotMatch(JSON.stringify(redacted), /private|secret|person@example.com/)
  assert.equal(redactSentryEvent({ ...withContext, fingerprint: ['unsafe'] }), null)
})

const faultKinds = [
  'javascript', 'promise', 'react', 'react-caught', 'react-recoverable', 'router',
  'chunk-load', 'worker', 'service-worker', 'stream', 'bridge', 'voice', 'webgl', 'auth',
] satisfies BrowserErrorKind[]

test('handled fault kinds retain only deployment and allowlisted fault metadata', () => withReportingBrowser(() => {
  const seen: ReturnType<typeof safeSentryEvent>[] = []
  const report = installBrowserErrorReporting({
    ...adminReportingOptions(undefined, { VITE_SENTRY_RELEASE: 'nessie@1234', VITE_SENTRY_ENVIRONMENT: 'staging' }),
    getRouteTemplate: () => '/projects/:projectId',
    maxReportsPerPage: faultKinds.length,
    onEvent: (event) => seen.push(event),
  })
  for (const kind of faultKinds) {
    assert.equal(report(new TypeError('secret user@example.com'), kind, { faultCode: 'fixture_fault' }), true)
  }
  assert.deepEqual(seen.map((event) => event.tags?.['kind']), faultKinds)
  for (const event of seen) {
    assert.equal(event.release, 'nessie@1234')
    assert.equal(event.environment, 'staging')
    assert.equal(event.tags?.['surface'], 'web')
    assert.equal(event.tags?.['route_template'], '/projects/:projectId')
    assert.equal(event.tags?.['fault_code'], 'fixture_fault')
    assert.doesNotMatch(JSON.stringify(event), /secret|user@example.com/)
  }
  assert.equal(adminReportingOptions(undefined, {}).environment, 'production')
}))

test('route tags come from declarations and discard path parameters, queries and fragments', () => {
  const routes = [
    {
      path: '/channels',
      children: [{ path: ':channelId/threads/:threadId' }, { path: 'new' }],
    },
    { path: '*' },
  ]
  assert.equal(resolveAdminRouteTemplate(routes, '/channels/a/threads/b?email=x#secret'),
    '/channels/:channelId/threads/:threadId')
  assert.equal(resolveAdminRouteTemplate(routes, '/channels/new'), '/channels/new')
  assert.equal(resolveAdminRouteTemplate(routes, '/unexpected/tenant-id'), '/*')
})

test('native surfaces and distributions use shell markers only', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const setWindow = (value: object) => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value })
  }
  try {
    setWindow({ __nessieDesktopPlatform: 'macos', __nessieDirectUpdater: true })
    const desktop = adminReportingOptions(undefined, {})
    assert.equal(desktop.surface, 'desktop-tauri')
    assert.equal(desktop.os, 'macos')
    assert.equal(desktop.distribution, 'direct')
    for (const distribution of ['appstore', 'direct', 'linux']) {
      setWindow({
        __nessieDesktopShell: {
          surface: 'desktop-tauri',
          os: distribution === 'linux' ? 'linux' : 'macos',
          distribution,
        },
      })
      const options = adminReportingOptions(undefined, {})
      assert.equal(options.surface, 'desktop-tauri')
      assert.equal(options.os, distribution === 'linux' ? 'linux' : 'macos')
      assert.equal(options.distribution, distribution)
    }
    setWindow({ __nessieDesktopPlatform: 'macos', __nessieDesktopShell: { distribution: 'private@example.com' } })
    assert.equal(adminReportingOptions(undefined, {}).distribution, undefined)
    for (const platform of ['ios', 'android']) {
      setWindow({ ReactNativeWebView: {}, __nessieNativeShell: { platform } })
      assert.equal(adminReportingOptions(undefined, {}).surface, `mobile-${platform}`)
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('expected failures do not spend the event budget and repeated faults deduplicate', () => withReportingBrowser(() => {
  const seen: ReturnType<typeof safeSentryEvent>[] = []
  const report = installBrowserErrorReporting({
    dsn: undefined,
    maxReportsPerPage: 2,
    onEvent: (event) => seen.push(event),
  })
  assert.equal(report(new DOMException('aborted', 'AbortError'), 'stream'), false)
  assert.equal(report(new Error('ResizeObserver loop limit exceeded'), 'javascript'), false)
  assert.equal(report(new Error(), 'javascript', { filename: 'chrome-extension://example/script.js' }), false)
  for (const statusCode of [401, 403, 404]) {
    assert.equal(report(null, 'router', { statusCode }), false)
  }
  assert.equal(report(new Error('first'), 'stream', { faultCode: 'thread_sse_outage' }), true)
  assert.equal(report(new Error('second'), 'stream', { faultCode: 'thread_sse_outage' }), false)
  assert.equal(report(new Error(), 'stream', { faultCode: 'events_sse_outage' }), true)
  assert.equal(report(new Error(), 'router', { faultCode: 'route_error' }), false)
  assert.equal(seen.length, 2)
}))
