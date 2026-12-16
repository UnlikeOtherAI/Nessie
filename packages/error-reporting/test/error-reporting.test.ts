import assert from 'node:assert/strict'
import { describe, it, beforeEach } from 'node:test'
import type * as SentryBrowser from '@sentry/browser'
import type * as SentryNode from '@sentry/node'
import {
  FaultRateLimiter,
  isExpectedNoiseError,
  isValidSentryDsn,
  sanitizeFramePath,
} from '../src/core.js'
import {
  captureNodeFault,
  initNodeErrorReporting,
  redactNodeEvent,
  resetNodeErrorReportingForTest,
  resolveNodeSentryDsn,
} from '../src/node.js'
import {
  isLikelyBotUserAgent,
  redactBrowserSentryEvent,
  safeBrowserAsset,
  safeBrowserError,
  safeBrowserSentryEvent,
} from '../src/browser.js'

const TEST_DSN = 'https://0123456789abcdef0123456789abcdef@o4512158159798272.ingest.de.sentry.io/1234567'

describe('@nessie/error-reporting core', () => {
  it('validates HTTPS Sentry DSNs and rejects blank, password-bearing or malformed strings', () => {
    assert.equal(isValidSentryDsn(TEST_DSN), true)
    assert.equal(isValidSentryDsn(undefined), false)
    assert.equal(isValidSentryDsn(''), false)
    assert.equal(isValidSentryDsn('http://0123456789abcdef0123456789abcdef@sentry.example.com/1'), false)
    assert.equal(isValidSentryDsn('https://0123456789abcdef:secret@sentry.example.com/1'), false)
    assert.equal(isValidSentryDsn('https://sentry.example.com/1'), false)
    assert.equal(isValidSentryDsn('https://0123456789abcdef@sentry.example.com/not-numeric'), false)
  })

  it('strips local user paths, home directories, UNC paths and query strings', () => {
    assert.equal(
      sanitizeFramePath('C:\\Users\\Alice\\SecretProject\\api\\src\\routes\\auth.ts'),
      'api/src/routes/auth.ts',
    )
    assert.equal(
      sanitizeFramePath('file:///home/bob/private/worker/dist/index.js?token=secret'),
      'worker/dist/index.js',
    )
    assert.equal(sanitizeFramePath('\\\\fileserver\\share\\private\\notes.js'), '<external>')
    assert.equal(sanitizeFramePath('/Users/ondre/Desktop/personal.js'), '<external>')
    assert.equal(sanitizeFramePath('chrome-extension://abcdef/content.js'), '<extension>')
    assert.equal(sanitizeFramePath('node:internal/process/task_queues'), 'node:internal/process/task_queues')
  })

  it('filters expected noise errors (4xx, AbortError, ResizeObserver, browser extensions)', () => {
    assert.equal(isExpectedNoiseError(new Error('bad'), { statusCode: 400 }), true)
    assert.equal(isExpectedNoiseError(new Error('unauth'), { statusCode: 401 }), true)
    assert.equal(isExpectedNoiseError(new Error('not found'), { statusCode: 404 }), true)
    assert.equal(isExpectedNoiseError(new Error('server boom'), { statusCode: 500 }), false)

    const abort = new Error('aborted')
    abort.name = 'AbortError'
    assert.equal(isExpectedNoiseError(abort), true)

    assert.equal(
      isExpectedNoiseError(new Error('ResizeObserver loop completed with undelivered notifications.')),
      true,
    )
    assert.equal(
      isExpectedNoiseError(new Error('ext'), { filename: 'chrome-extension://abc/inject.js' }),
      true,
    )
  })

  it('enforces per-fingerprint TTL deduplication and per-window budget', () => {
    let now = 1_000
    const limiter = new FaultRateLimiter({
      windowMs: 60_000,
      maxEventsPerWindow: 2,
      fingerprintTtlMs: 10_000,
      now: () => now,
    })

    assert.deepEqual(limiter.check('fp-a'), { allowed: true, suppressedBeforeThis: 0 })
    assert.deepEqual(limiter.check('fp-a'), { allowed: false, suppressedBeforeThis: 1 })
    assert.deepEqual(limiter.check('fp-b'), { allowed: true, suppressedBeforeThis: 0 })
    assert.deepEqual(limiter.check('fp-c'), { allowed: false, suppressedBeforeThis: 1 })

    now += 61_000
    assert.deepEqual(limiter.check('fp-a'), { allowed: true, suppressedBeforeThis: 1 })
  })
})

describe('@nessie/error-reporting node adapter', () => {
  beforeEach(() => {
    resetNodeErrorReportingForTest()
  })

  it('resolves service-specific DSN before generic fallback', () => {
    assert.equal(
      resolveNodeSentryDsn(
        { NESSIE_API_SENTRY_DSN: TEST_DSN, SENTRY_DSN: 'https://other@o1.ingest.sentry.io/2' },
        'NESSIE_API_SENTRY_DSN',
      ),
      TEST_DSN,
    )
    assert.equal(resolveNodeSentryDsn({}, 'NESSIE_API_SENTRY_DSN'), undefined)
  })

  it('scrubs PII, secrets, raw error messages, headers and local paths from serialized events', () => {
    const captured: SentryNode.ErrorEvent[] = []
    initNodeErrorReporting({
      dsn: TEST_DSN,
      component: 'api',
      surface: 'api',
      release: 'abc1234',
      environment: 'production',
      onEvent: (event) => captured.push(event),
    })

    const secretErr = new TypeError(
      'Bearer sk-secret-9999 user alice@example.com C:\\Users\\Alice\\vault.key',
    )
    const sent = captureNodeFault(secretErr, {
      component: 'api',
      phase: 'http_handler',
      faultCode: 'unhandled_5xx',
      routeTemplate: '/api/channels/:id/messages',
      statusCode: 500,
    })

    assert.equal(sent, true)
    assert.equal(captured.length, 1)
    const serialized = JSON.stringify(captured[0])
    assert.equal(serialized.includes('sk-secret-9999'), false)
    assert.equal(serialized.includes('alice@example.com'), false)
    assert.equal(serialized.includes('Alice'), false)
    assert.equal(serialized.includes('vault.key'), false)
    assert.equal(captured[0]?.tags?.['route_template'], '/api/channels/:id/messages')
    assert.equal(captured[0]?.tags?.['status_code'], '500')
    assert.equal(captured[0]?.release, 'abc1234')
    assert.equal(captured[0]?.environment, 'production')
  })

  it('strips unexpected user, request, breadcrumb and context fields in redactNodeEvent', () => {
    const dirty = {
      event_id: 'evt-1',
      timestamp: 123,
      fingerprint: ['nessie-node-fault', 'api', 'http', 'boom'],
      tags: { component: 'api', phase: 'http', fault_code: 'boom', secret_tag: 'leak' },
      user: { email: 'alice@example.com', ip_address: '1.2.3.4' },
      request: { url: 'https://api.nessie.works/secret?token=xyz', headers: { Authorization: 'Bearer 123' } },
      breadcrumbs: [{ message: 'customer prompt text' }],
      contexts: { custom: { secret: 'value' } },
      exception: {
        values: [{
          type: 'Error',
          value: 'raw secret message',
          stacktrace: {
            frames: [{
              abs_path: '/Users/secretuser/code/api/src/index.ts',
              lineno: 42,
              colno: 10,
              vars: { token: 'abc' },
            }],
          },
        }],
      },
    } as unknown as SentryNode.ErrorEvent

    const clean = redactNodeEvent(dirty)
    assert.ok(clean)
    const serialized = JSON.stringify(clean)
    assert.equal(serialized.includes('alice@example.com'), false)
    assert.equal(serialized.includes('Bearer 123'), false)
    assert.equal(serialized.includes('customer prompt'), false)
    assert.equal(serialized.includes('raw secret message'), false)
    assert.equal(serialized.includes('secretuser'), false)
    assert.equal(serialized.includes('secret_tag'), false)
    assert.equal(clean.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename, 'api/src/index.ts')
  })
})

describe('@nessie/error-reporting browser adapter', () => {
  it('allows same-origin build assets, worker scripts and embedded Tauri assets only', () => {
    const origin = 'https://app.nessie.works'
    assert.equal(safeBrowserAsset('https://app.nessie.works/assets/index-123.js', origin), '/assets/index-123.js')
    assert.equal(safeBrowserAsset('https://app.nessie.works/assets/chunk.mjs', origin), '/assets/chunk.mjs')
    assert.equal(safeBrowserAsset('https://app.nessie.works/sw.js', origin), '/sw.js')
    assert.equal(safeBrowserAsset('https://app.nessie.works/voice-capture-worklet.js', origin), '/voice-capture-worklet.js')
    assert.equal(safeBrowserAsset('tauri://localhost/assets/main-abc.js', origin), '/assets/main-abc.js')
    assert.equal(safeBrowserAsset('https://app.nessie.works/channels/123?token=abc', origin), undefined)
    assert.equal(safeBrowserAsset('https://evil.example/assets/index.js', origin), undefined)
  })

  it('preserves validated release, environment, surface, route template and safe debug_meta', () => {
    const safe = safeBrowserError('router', new TypeError('customer text secret'), 'https://app.nessie.works', {
      filename: 'https://app.nessie.works/assets/index-1.js',
      line: 12,
      column: 34,
      faultCode: 'route_crash',
      surface: 'desktop-tauri',
      routeTemplate: '/channels/:channelId',
      release: 'sha-12345',
      environment: 'production',
    })
    const raw = {
      ...safeBrowserSentryEvent(safe),
      user: { email: 'leak@example.com' },
      debug_meta: {
        images: [
          { type: 'sourcemap', code_file: '/assets/index-1.js', debug_id: '12345678-1234-1234-1234-1234567890ab' },
          { type: 'sourcemap', code_file: '/secret/path.js', debug_id: '12345678-1234-1234-1234-1234567890ab' },
        ],
      },
    } as unknown as SentryBrowser.ErrorEvent

    const clean = redactBrowserSentryEvent(raw)
    assert.ok(clean)
    const serialized = JSON.stringify(clean)
    assert.equal(serialized.includes('customer text secret'), false)
    assert.equal(serialized.includes('leak@example.com'), false)
    assert.equal(serialized.includes('/secret/path.js'), false)
    assert.equal(clean.release, 'sha-12345')
    assert.equal(clean.environment, 'production')
    assert.equal(clean.tags?.['surface'], 'desktop-tauri')
    assert.equal(clean.tags?.['route_template'], '/channels/:channelId')
    assert.equal(clean.debug_meta?.images?.length, 1)
  })

  it('keeps navigation and query client failure categories without sending the error message', () => {
    for (const kind of ['navigation', 'query', 'mutation'] as const) {
      const error = safeBrowserError(kind, new Error('private response body'), 'https://app.nessie.works')
      const clean = redactBrowserSentryEvent(safeBrowserSentryEvent(error))
      assert.equal(clean?.tags?.['kind'], kind)
      assert.doesNotMatch(JSON.stringify(clean), /private response body/)
    }
  })

  it('detects common crawlers and bots for public web filtering', () => {
    assert.equal(isLikelyBotUserAgent('Mozilla/5.0 (compatible; Googlebot/2.1)'), true)
    assert.equal(isLikelyBotUserAgent('facebookexternalhit/1.1'), true)
    assert.equal(isLikelyBotUserAgent('Mozilla/5.0 AppleWebKit/537.36 (compatible; GoogleOther)'), true)
    assert.equal(isLikelyBotUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), false)
  })

  it('strips hint.attachments and rejects multiline message frame injection while parsing Windows/ESM frames', () => {
    const err = new TypeError('Line 1\n    at CustomerSecret (C:\\Users\\Alice\\api\\src\\Private.ts:12:4)')
    err.stack = [
      'TypeError: Line 1',
      '    at CustomerSecret (C:\\Users\\Alice\\api\\src\\Private.ts:12:4)',
      '    at realHandler (file:///C:/Users/ondre/repo/api/src/routes/events.ts:42:9)',
      '    at node:internal/process/task_queues:95:5',
    ].join('\n')

    const captured: SentryNode.ErrorEvent[] = []
    resetNodeErrorReportingForTest()
    initNodeErrorReporting({
      dsn: TEST_DSN,
      component: 'api',
      surface: 'api',
      onEvent: (event) => captured.push(event),
    })
    captureNodeFault(err, { component: 'api', phase: 'sse', faultCode: 'sse_error' })
    assert.equal(captured.length, 1)
    const serialized = JSON.stringify(captured[0])
    assert.equal(serialized.includes('CustomerSecret'), false)
    assert.equal(serialized.includes('Private.ts'), false)
    assert.equal(serialized.includes('api/src/routes/events.ts'), true)

    const hint: SentryNode.EventHint = { attachments: [{ filename: 'secret.txt', data: 'leak' }] }
    const clean = redactNodeEvent(captured[0]!, hint)
    assert.ok(clean)
    assert.equal('attachments' in hint, false)
  })
})
