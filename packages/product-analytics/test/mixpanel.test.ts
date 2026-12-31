import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  EVENT_CATALOG,
  GLOBAL_CONTEXT_SCHEMA,
  createMixpanelClient,
  isDisallowedKey,
  isDoNotTrackEnabled,
  isSensitiveValue,
  parseMixpanelEnv,
  resolveMixpanelTrackUrl,
  sanitizeEventProperties,
  type MixpanelFetchInit,
  type MixpanelStorageLike,
  type MixpanelTrackEventPayload,
} from '../src/index.js'

function memoryStorage(initial: Record<string, string> = {}): MixpanelStorageLike {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
  }
}

function decodeTrackRequest(body: string): MixpanelTrackEventPayload[] {
  const params = new URLSearchParams(body)
  const raw = params.get('data')
  assert.ok(raw, 'expected form-encoded data field')
  return JSON.parse(raw) as MixpanelTrackEventPayload[]
}

describe('opt-in env gating & EU/US region routing', () => {
  test('disabled by default unless VITE_MIXPANEL_ENABLED="true" and token is non-empty', () => {
    assert.equal(parseMixpanelEnv({}).enabled, false)
    assert.equal(parseMixpanelEnv({ VITE_MIXPANEL_ENABLED: 'false', VITE_MIXPANEL_TOKEN: 'proj_tok' }).enabled, false)
    assert.equal(parseMixpanelEnv({ VITE_MIXPANEL_ENABLED: '1', VITE_MIXPANEL_TOKEN: 'proj_tok' }).enabled, false)
    assert.equal(parseMixpanelEnv({ VITE_MIXPANEL_ENABLED: 'TRUE', VITE_MIXPANEL_TOKEN: 'proj_tok' }).enabled, false)
    assert.equal(parseMixpanelEnv({ VITE_MIXPANEL_ENABLED: 'true', VITE_MIXPANEL_TOKEN: '   ' }).enabled, false)

    assert.deepEqual(
      parseMixpanelEnv({ VITE_MIXPANEL_ENABLED: 'true', VITE_MIXPANEL_TOKEN: 'proj_tok' }),
      { enabled: true, token: 'proj_tok', region: 'eu', apiHost: undefined },
    )
    assert.deepEqual(
      parseMixpanelEnv({
        VITE_MIXPANEL_ENABLED: 'true',
        VITE_MIXPANEL_TOKEN: 'proj_tok',
        VITE_MIXPANEL_REGION: 'US',
      }),
      { enabled: true, token: 'proj_tok', region: 'us', apiHost: undefined },
    )
  })

  test('routes EU by default, US on request, and validates explicit HTTPS apiHost overrides', () => {
    assert.equal(resolveMixpanelTrackUrl(), 'https://api-eu.mixpanel.com/track?ip=0')
    assert.equal(resolveMixpanelTrackUrl('eu'), 'https://api-eu.mixpanel.com/track?ip=0')
    assert.equal(resolveMixpanelTrackUrl('us'), 'https://api.mixpanel.com/track?ip=0')
    assert.equal(
      resolveMixpanelTrackUrl('eu', 'https://analytics.nessie.works'),
      'https://analytics.nessie.works/track?ip=0',
    )
    assert.equal(
      resolveMixpanelTrackUrl('eu', 'https://analytics.nessie.works/mp/track?ip=1'),
      'https://analytics.nessie.works/mp/track?ip=0',
    )

    for (const bad of [
      'http://api-eu.mixpanel.com',
      'javascript:alert(1)',
      'https://user:pass@api-eu.mixpanel.com',
      'https://api-eu.mixpanel.com/track#frag',
      'not a url',
      'https://api-eu.mixpanel.com\nX-Injected: 1',
    ]) {
      assert.equal(resolveMixpanelTrackUrl('eu', bad), null, `should reject ${bad}`)
    }
  })

  test('disabled client makes zero network calls', () => {
    let calls = 0
    const client = createMixpanelClient({
      enabled: false,
      token: 'proj_tok',
      catalog: EVENT_CATALOG,
      contextSchema: GLOBAL_CONTEXT_SCHEMA,
      fetcher: () => { calls++; return Promise.resolve() },
      localStorage: memoryStorage(),
      sessionStorage: memoryStorage(),
      navigator: {},
      window: {},
    })
    assert.equal(client.isConfigured(), false)
    assert.equal(client.isEnabled(), false)
    assert.equal(client.track('app.page_viewed', { page: 'channels', section: 'channels' }), false)
    assert.equal(calls, 0)
  })
})

describe('DNT, GPC, consent gate, local opt-out, and silent failure transport', () => {
  test('respects Do Not Track and Global Privacy Control signals', () => {
    assert.equal(isDoNotTrackEnabled({ doNotTrack: '1' }, {}), true)
    assert.equal(isDoNotTrackEnabled({ doNotTrack: 'yes' }, {}), true)
    assert.equal(isDoNotTrackEnabled({}, { doNotTrack: '1' }), true)
    assert.equal(isDoNotTrackEnabled({ globalPrivacyControl: true }, {}), true)
    assert.equal(isDoNotTrackEnabled({ doNotTrack: '0', globalPrivacyControl: false }, {}), false)

    let calls = 0
    const client = createMixpanelClient({
      enabled: true,
      token: 'proj_tok',
      catalog: EVENT_CATALOG,
      fetcher: () => { calls++; return Promise.resolve() },
      localStorage: memoryStorage(),
      sessionStorage: memoryStorage(),
      navigator: { doNotTrack: '1' },
      window: {},
    })
    assert.equal(client.isConfigured(), true)
    assert.equal(client.isDntActive(), true)
    assert.equal(client.isEnabled(), false)
    assert.equal(client.track('app.page_viewed', { page: 'channels', section: 'channels' }), false)
    assert.equal(calls, 0)
  })

  test('respects optional consent gate and persists local opt-out toggle', () => {
    const requests: Array<{ url: string; init: MixpanelFetchInit }> = []
    let consented = false
    const store = memoryStorage()
    const client = createMixpanelClient({
      enabled: true,
      token: 'proj_tok',
      region: 'us',
      catalog: EVENT_CATALOG,
      contextSchema: GLOBAL_CONTEXT_SCHEMA,
      hasConsent: () => consented,
      fetcher: (url, init) => { requests.push({ url, init }); return Promise.resolve() },
      localStorage: store,
      sessionStorage: memoryStorage(),
      navigator: {},
      window: {},
      now: () => 1_750_000_000_000,
      randomId: () => '11111111-2222-3333-4444-555555555555',
    })

    assert.equal(client.getEndpoint(), 'https://api.mixpanel.com/track?ip=0')
    assert.equal(client.isEnabled(), false)
    assert.equal(client.track('site.page_viewed', { site_page: 'home', site_variant: 'main', has_locale_prefix: false }), false)
    assert.equal(requests.length, 0)

    consented = true
    assert.equal(client.isEnabled(), true)
    assert.equal(
      client.track('site.page_viewed', {
        site_page: 'home',
        site_variant: 'main',
        has_locale_prefix: false,
        app: 'web',
        theme: 'dark',
        viewport_bucket: 'desktop',
      }),
      true,
    )
    assert.equal(requests.length, 1)

    client.setOptOut(true)
    assert.equal(client.isOptedOut(), true)
    assert.equal(client.isEnabled(), false)
    assert.equal(client.track('site.cta_clicked', { cta: 'download' }), false)
    assert.equal(requests.length, 1)

    client.setOptOut(false)
    assert.equal(client.isOptedOut(), false)
    assert.equal(client.track('analytics.preference_changed', { opted_in: true }), true)
    assert.equal(requests.length, 2)
  })

  test('uses fetch keepalive with no-referrer/omit-credentials, falls back to sendBeacon, and fails silently', () => {
    const captured: Array<{ url: string; init: MixpanelFetchInit }> = []
    const client = createMixpanelClient({
      enabled: true,
      token: 'proj_tok',
      catalog: EVENT_CATALOG,
      contextSchema: GLOBAL_CONTEXT_SCHEMA,
      fetcher: (url, init) => {
        captured.push({ url, init })
        return Promise.reject(new Error('ERR_BLOCKED_BY_CLIENT'))
      },
      localStorage: memoryStorage(),
      sessionStorage: memoryStorage(),
      navigator: {},
      window: {},
      now: () => 1_750_000_000_000,
      randomId: () => 'aaaa1111-bbbb-cccc-dddd-eeeeeeeeeeee',
    })

    assert.doesNotThrow(() => {
      client.track('chat.message_sent', { outcome: 'succeeded', target_kind: 'channel', app: 'admin' })
    })
    assert.equal(captured.length, 1)
    assert.equal(captured[0]!.url, 'https://api-eu.mixpanel.com/track?ip=0')
    assert.equal(captured[0]!.init.keepalive, true)
    assert.equal(captured[0]!.init.credentials, 'omit')
    assert.equal(captured[0]!.init.referrerPolicy, 'no-referrer')
    assert.equal(captured[0]!.init.redirect, 'error')
    assert.equal(captured[0]!.init.method, 'POST')

    const beaconCalls: Array<{ url: string; data: BodyInit | null | undefined }> = []
    const throwingStorage: MixpanelStorageLike = {
      getItem: () => { throw new Error('SecurityError') },
      setItem: () => { throw new Error('QuotaExceededError') },
      removeItem: () => { throw new Error('SecurityError') },
    }
    const beaconClient = createMixpanelClient({
      enabled: true,
      token: 'proj_tok',
      catalog: EVENT_CATALOG,
      contextSchema: GLOBAL_CONTEXT_SCHEMA,
      fetcher: () => { throw new Error('fetch unavailable') },
      localStorage: throwingStorage,
      sessionStorage: throwingStorage,
      navigator: {
        sendBeacon: (url, data) => {
          beaconCalls.push({ url, data })
          return true
        },
      },
      window: {},
    })

    assert.doesNotThrow(() => beaconClient.setOptOut(false))
    assert.equal(
      beaconClient.track('site.cta_clicked', { cta: 'docs', app: 'web' }, { preferBeacon: true }),
      true,
    )
    assert.equal(beaconCalls.length, 1)
    assert.equal(beaconCalls[0]!.url, 'https://api-eu.mixpanel.com/track?ip=0')
    const decoded = decodeTrackRequest(String(beaconCalls[0]!.data))
    assert.equal(decoded[0]!.event, 'site.cta_clicked')
    assert.equal(decoded[0]!.properties.cta, 'docs')
    assert.equal(decoded[0]!.properties.app, 'web')
  })
})

describe('strict privacy allowlist & zero-sensitive-data guarantees', () => {
  test('every allowlisted event and enum in EVENT_CATALOG passes sanitization without self-blocking', () => {
    for (const [eventName, schema] of Object.entries(EVENT_CATALOG)) {
      const sample: Record<string, unknown> = {
        app: 'admin',
        surface: 'web',
        theme: 'dark',
        viewport_bucket: 'desktop',
      }
      for (const [key, rule] of Object.entries(schema)) {
        assert.equal(isDisallowedKey(key), false, `disallowed catalog key ${eventName}.${key}`)
        if (rule.type === 'enum') {
          for (const val of rule.values) {
            assert.equal(isSensitiveValue(val), false, `sensitive catalog value ${eventName}.${key}=${val}`)
          }
          sample[key] = rule.values[0]
        } else if (rule.type === 'boolean') {
          sample[key] = true
        } else if (rule.type === 'integer') {
          sample[key] = rule.min
        }
      }
      const clean = sanitizeEventProperties(eventName, sample, EVENT_CATALOG, GLOBAL_CONTEXT_SCHEMA)
      assert.ok(clean !== null, `expected clean props for ${eventName}`)
      for (const key of Object.keys(schema)) {
        assert.notEqual(clean[key], undefined, `missing ${eventName}.${key}`)
      }
    }
  })

  test('rejects unknown/non-allowlisted event names completely', () => {
    let calls = 0
    const client = createMixpanelClient({
      enabled: true,
      token: 'proj_tok',
      catalog: EVENT_CATALOG,
      fetcher: () => { calls++; return Promise.resolve() },
      localStorage: memoryStorage(),
      sessionStorage: memoryStorage(),
      navigator: {},
      window: {},
    })

    const untypedTrack = client.track as (event: string, props?: Record<string, unknown>) => boolean
    assert.equal(untypedTrack('chat.prompt_sent', { prompt: 'Summarize Q4 payroll' }), false)
    assert.equal(untypedTrack('memory.read', { memory_content: 'User salary is 200k' }), false)
    assert.equal(untypedTrack('__proto__', {}), false)
    assert.equal(calls, 0)
  })

  test('strips ALL sensitive/disallowed property keys from outbound wire bytes', () => {
    let sentBody = ''
    const client = createMixpanelClient({
      enabled: true,
      token: 'proj_live_token_abc',
      catalog: EVENT_CATALOG,
      contextSchema: GLOBAL_CONTEXT_SCHEMA,
      fetcher: (_url, init) => {
        sentBody = init.body
        return Promise.resolve()
      },
      localStorage: memoryStorage(),
      sessionStorage: memoryStorage(),
      navigator: {},
      window: {},
      now: () => 1_750_000_000_000,
      randomId: () => '99999999-8888-7777-6666-555555555555',
    })

    const poisonedProps: Record<string, unknown> = {
      // Allowlisted properties:
      page: 'channel_detail',
      section: 'channels',
      app: 'admin',
      surface: 'web',
      theme: 'light',
      viewport_bucket: 'mobile',
      // Disallowed / sensitive properties that MUST NEVER be transmitted:
      prompt: 'Please wire $50,000 to vendor account',
      message: 'Confidential board update',
      message_body: 'Secret conversation text',
      conversation_id: 'conv_secret_123',
      memory_content: 'Alice prefers secret strategy',
      tool_input: '{"sql":"SELECT * FROM payroll"}',
      tool_output: 'row1: alice@enterprise.example',
      repo_name: 'acme/super-secret-repo',
      repo_url: 'https://github.com/acme/super-secret-repo',
      channel_name: 'exec-layoffs',
      team_name: 'Acme Finance',
      org_name: 'Acme Corp',
      email: 'alice@enterprise.example',
      user_email: 'alice@enterprise.example',
      username: 'alice',
      full_name: 'Alice Admin',
      display_name: 'Alice Admin',
      file_path: '/srv/repos/payments/src/index.ts',
      path: 'src/auth/jwt.ts',
      token: 'HIJACKED_TOKEN',
      api_key: 'sk-1234567890abcdef1234567890',
      secret: 'super-secret-value',
      password: 'hunter2password',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      cookie: '__Host-session=secretcookie',
      ip: '203.0.113.42',
      $ip: '203.0.113.42',
      $email: 'alice@enterprise.example',
      $name: 'Alice Admin',
      distinct_id: 'alice@enterprise.example',
      tenant_id: 'uoa:acme:finance',
      extra_unlisted: 'should-be-stripped',
      nested: { secret: 'nope' },
    }

    const untypedTrack = client.track as (event: string, props?: Record<string, unknown>) => boolean
    assert.equal(untypedTrack('app.page_viewed', poisonedProps), true)

    const forbiddenSubstrings = [
      'wire',
      'Confidential',
      'Secret conversation',
      'conv_secret',
      'secret strategy',
      'payroll',
      'super-secret',
      'exec-layoffs',
      'Acme',
      'alice@enterprise',
      'Alice Admin',
      '/srv/repos',
      'HIJACKED_TOKEN',
      'sk-1234567890',
      'hunter2',
      'eyJhbGci',
      'secretcookie',
      '203.0.113.42',
      'uoa:acme',
      'should-be-stripped',
      'repo_name',
      'file_path',
      'tool_input',
      'memory_content',
    ]
    for (const forbidden of forbiddenSubstrings) {
      assert.equal(sentBody.includes(forbidden), false, `leaked "${forbidden}"`)
    }

    const [event] = decodeTrackRequest(sentBody)
    assert.equal(event!.event, 'app.page_viewed')
    assert.deepEqual(event!.properties, {
      page: 'channel_detail',
      section: 'channels',
      app: 'admin',
      surface: 'web',
      theme: 'light',
      viewport_bucket: 'mobile',
      token: 'proj_live_token_abc',
      distinct_id: 'anon-99999999-8888-7777-6666-555555555555',
      time: 1_750_000_000,
      $insert_id: '99999999-8888-7777-6666-555555555555',
    })
  })

  test('rejects URLs, file paths, emails, secrets, CWEs, IPs, and code even in slug-typed custom catalogs', () => {
    const customCatalog = {
      'custom.event': {
        category: { type: 'slug' },
        repo_name: { type: 'slug' },
        prompt_text: { type: 'slug' },
      },
    } as const

    const hostileValues = [
      'https://github.com/org/private-repo',
      'git@github.com:org/private-repo.git',
      'src/auth/guard.ts',
      'C:\\Users\\alice\\secret',
      '../etc/passwd',
      'config.env',
      'alice@company.com',
      'ghp_1234567890abcdefghijklmnop',
      'sk-1234567890abcdefghijklmnop',
      'uoa_sec_1234567890abcdefghijklmnop',
      'nessie_tok_1234567890abcdefgh',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig',
      '0123456789abcdef0123456789abcdef',
      'CWE-89',
      'CVE-2025-59728',
      '192.168.1.90',
      '<script>alert(1)</script>',
      'a'.repeat(65),
      'has spaces in free text',
    ]

    for (const hostile of hostileValues) {
      const result = sanitizeEventProperties(
        'custom.event',
        { category: hostile, repo_name: 'safe_looking', prompt_text: 'safe_looking' },
        customCatalog,
      )
      assert.deepEqual(result, {}, `should block ${hostile}`)
    }

    assert.deepEqual(
      sanitizeEventProperties(
        'custom.event',
        { category: 'docs-v3', repo_name: 'blocked', prompt_text: 'blocked' },
        customCatalog,
      ),
      { category: 'docs-v3' },
    )
  })
})
