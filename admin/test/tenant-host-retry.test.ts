import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, AuthSessionApiError, type AdmissionRecovery } from '@nessie/client-core'

import {
  isTransientTeamSwitchError,
  isTransientTenantHostError,
  shouldForgetTenantTeamAnswer,
  shouldRetryTenantHostError,
  TENANT_HOST_MAX_RETRIES,
  tenantHostRetryDelay,
} from '../src/lib/tenant-host-retry.js'
import { prepareTenantDocumentNavigation } from '../src/lib/tenant-session-handoff.js'
import type { SessionClientAuth } from '../src/lib/api-client.js'

const jwtWithOffset = (secondsFromNow: number): string => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'HS256' })}.${encode({ exp: Math.floor(Date.now() / 1000) + secondsFromNow })}.sig`
}

const noopAdmission: AdmissionRecovery = {
  admitted: () => undefined,
  refused: async () => null,
}

test('transient tenant-host retry covers 502, 503, 504, TypeError, and AbortError up to bounded limit', () => {
  const transientErrors: unknown[] = [
    new ApiClientError('Bad Gateway', undefined, 502),
    new ApiClientError('Service Unavailable', undefined, 503),
    new ApiClientError('Gateway Timeout', undefined, 504),
    new AuthSessionApiError('Bad Gateway', undefined, 502),
    new AuthSessionApiError('Gateway Timeout', undefined, 504),
    new TypeError('Failed to fetch'),
    Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }),
    new DOMException('Aborted', 'AbortError'),
  ]

  for (const error of transientErrors) {
    assert.equal(isTransientTenantHostError(error), true)
    for (let attempt = 0; attempt < TENANT_HOST_MAX_RETRIES; attempt += 1) {
      assert.equal(shouldRetryTenantHostError(attempt, error), true)
    }
    assert.equal(shouldRetryTenantHostError(TENANT_HOST_MAX_RETRIES, error), false)
  }

  const nonTransientErrors: unknown[] = [
    new ApiClientError('Bad Request', undefined, 400),
    new ApiClientError('Unauthorized', undefined, 401),
    new ApiClientError('Forbidden', undefined, 403),
    new ApiClientError('Not Found', undefined, 404),
    new ApiClientError('Conflict', undefined, 409),
    new ApiClientError('Too Many Requests', undefined, 429),
    new Error('Unexpected non-network error'),
  ]

  for (const error of nonTransientErrors) {
    assert.equal(isTransientTenantHostError(error), false)
    assert.equal(shouldRetryTenantHostError(0, error), false)
  }
})

test('transient team-switch classification covers 5xx and transport errors but not 4xx refusals', () => {
  for (const status of [500, 502, 503, 504]) {
    assert.equal(isTransientTeamSwitchError(new AuthSessionApiError('Upstream', undefined, status)), true)
    assert.equal(isTransientTeamSwitchError(new ApiClientError('Upstream', undefined, status)), true)
  }
  assert.equal(isTransientTeamSwitchError(new TypeError('Failed to fetch')), true)
  assert.equal(isTransientTeamSwitchError(new DOMException('Aborted', 'AbortError')), true)

  for (const status of [400, 401, 403, 404, 409]) {
    assert.equal(isTransientTeamSwitchError(new AuthSessionApiError('Refused', undefined, status)), false)
  }
})

test('tenant host backoff accepts the query error and caps the delay with jitter', (t) => {
  const delay: (attempt: number, error: Error) => number = tenantHostRetryDelay
  const error = new ApiClientError('Service Unavailable', undefined, 503)
  let jitter = 0
  t.mock.method(Math, 'random', () => jitter)
  assert.equal(delay(0, error), 500)
  assert.equal(delay(1, error), 1_000)
  assert.equal(delay(2, error), 2_000)
  assert.equal(delay(10, error), 4_000)
  jitter = 0.5
  assert.equal(delay(1, error), 1_250)
  jitter = 0.99999
  assert.equal(delay(0, error), 749)
  assert.equal(delay(2, error), 2_999)
  assert.equal(delay(10, error), 5_999)
})

test('shouldForgetTenantTeamAnswer only wipes cache on definitive 401/403/404, never on transient 5xx or network errors', () => {
  for (const status of [401, 403, 404]) {
    assert.equal(shouldForgetTenantTeamAnswer(new ApiClientError('Denied', undefined, status)), true)
    assert.equal(shouldForgetTenantTeamAnswer(new AuthSessionApiError('Denied', undefined, status)), true)
  }
  for (const error of [
    new ApiClientError('Internal', undefined, 500),
    new ApiClientError('Bad Gateway', undefined, 502),
    new ApiClientError('Service Unavailable', undefined, 503),
    new ApiClientError('Gateway Timeout', undefined, 504),
    new TypeError('Failed to fetch'),
    new DOMException('Aborted', 'AbortError'),
  ]) {
    assert.equal(shouldForgetTenantTeamAnswer(error), false)
  }
})

test('prepareTenantDocumentNavigation renews an expired snapshot JWT before minting tenant handoff', async (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { origin: 'https://app.nessie.works' } },
  })
  const expiredToken = jwtWithOffset(-120)
  const freshToken = jwtWithOffset(600)
  const sentAuthHeaders: string[] = []
  let refreshCalls = 0

  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const headers = new Headers(init?.headers)
    sentAuthHeaders.push(headers.get('authorization') ?? '')
    return new Response(JSON.stringify({ data: { proof: 'fresh-proof' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })

  const auth: SessionClientAuth = {
    admission: noopAdmission,
    refreshAccessToken: async () => {
      refreshCalls += 1
      return freshToken
    },
    sessionMode: 'renewable',
  }

  try {
    const href = await prepareTenantDocumentNavigation('https://acme.nessie.works/design/channels', expiredToken, auth)
    assert.equal(refreshCalls, 1)
    assert.deepEqual(sentAuthHeaders, [`Bearer ${freshToken}`])
    assert.match(href, /#nessie-handoff=fresh-proof$/)
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('prepareTenantDocumentNavigation retries once after 401 via onUnauthorized', async (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { origin: 'https://app.nessie.works' } },
  })
  const staleToken = jwtWithOffset(300)
  const freshToken = jwtWithOffset(600)
  const sentAuthHeaders: string[] = []
  let refreshCalls = 0

  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const headers = new Headers(init?.headers)
    sentAuthHeaders.push(headers.get('authorization') ?? '')
    if (sentAuthHeaders.length === 1) {
      return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ data: { proof: 'retried-proof' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })

  const auth: SessionClientAuth = {
    admission: noopAdmission,
    refreshAccessToken: async () => {
      refreshCalls += 1
      return freshToken
    },
    sessionMode: 'renewable',
  }

  try {
    const href = await prepareTenantDocumentNavigation('https://acme.nessie.works/design/channels', staleToken, auth)
    assert.equal(refreshCalls, 1)
    assert.deepEqual(sentAuthHeaders, [`Bearer ${staleToken}`, `Bearer ${freshToken}`])
    assert.match(href, /#nessie-handoff=retried-proof$/)
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
