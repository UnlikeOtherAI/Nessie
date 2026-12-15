import assert from 'node:assert/strict'
import test from 'node:test'
import {
  installBrowserErrorReporting,
  redactBrowserSentryEvent,
  safeBrowserAsset,
  safeBrowserError,
  safeBrowserSentryEvent,
} from '@nessie/error-reporting/browser'
import { webReportingOptions } from '../src/lib/error-reporting'

const origin = 'https://nessie.works'

test('public reporting ignores crawlers and prefills its build tags', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const assignUserAgent = (userAgent: string) => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } })
  }
  try {
    const options = webReportingOptions({
      PROD: true,
      VITE_WEB_SENTRY_DSN: 'https://web@errors.example/1',
      VITE_SENTRY_DSN: 'https://admin@errors.example/2',
      VITE_SENTRY_RELEASE: 'nessie@abcd',
    } as ImportMetaEnv)
    assert.equal(options.dsn, 'https://web@errors.example/1')
    const events: ReturnType<typeof safeBrowserSentryEvent>[] = []
    const install = () => installBrowserErrorReporting({ ...options, onEvent: (event) => events.push(event) })
    assignUserAgent('Mozilla/5.0 compatible Googlebot/2.1')
    assert.equal(install()(new Error(), 'react-caught'), false)
    assignUserAgent('Mozilla/5.0 AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15')
    assert.equal(install()(new Error(), 'react-caught'), true)
    assert.equal(events.length, 1)
    assert.equal(events[0]?.tags?.['surface'], 'public-web')
    assert.equal(events[0]?.release, 'nessie@abcd')
    assert.equal(events[0]?.environment, 'production')
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous)
    else Reflect.deleteProperty(globalThis, 'navigator')
  }
})

test('asset allowlist leaves only the public bundle path', () => {
  assert.equal(safeBrowserAsset(`${origin}/assets/site-df123.js?token=private#profile`, origin), '/assets/site-df123.js')
  for (const url of [
    `${origin}/account/private.js`, 'https://foreign.example/assets/site-df123.js',
    'chrome-extension://private/assets/content.js', `${origin}/assets/private.pdf`,
  ]) assert.equal(safeBrowserAsset(url, origin), undefined)
})

test('WebGL fault transport strips thrown data, request URL, user and breadcrumbs', () => {
  const thrown = new Error('private@tenant.example')
  thrown.stack = 'secret-token from /Users/alice/'
  const safe = safeBrowserSentryEvent(safeBrowserError('webgl', thrown, origin, {
    faultCode: 'webgl_render',
    surface: 'public-web',
  }))
  const event = redactBrowserSentryEvent({
    ...safe,
    request: { url: `${origin}/private?token=secret-token` },
    user: { email: 'private@tenant.example' },
    breadcrumbs: [{ message: 'private breadcrumb' }],
    contexts: { app: { app_name: 'private app' } },
  })
  assert.equal(event?.tags?.['fault_code'], 'webgl_render')
  assert.doesNotMatch(JSON.stringify(event), /private|secret-token|alice/)
})
