import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ConnectorConnectionContext } from '@nessie/comms-connect'

import { createGoogleConnector } from '../src/connector.js'
import {
  decodeIncrementalCursor,
  type GoogleConnectorDeps,
} from '../src/config.js'
import {
  GmailApiError,
  GmailHistoryExpiredError,
  GmailReauthorizationRequiredError,
} from '../src/errors.js'
import type { FetchLike } from '../src/http.js'
import { GoogleIdentityError } from '../src/identity.js'

const NOW_MS = 1_700_000_000_000

/**
 * Build an unsigned Google-shaped id_token. The connector validates issuer,
 * audience and expiry but not the signature: the token arrives over TLS
 * directly from Google's token endpoint in reply to our own request.
 */
const idToken = (claims: Record<string, unknown> = {}): string => {
  const payload = {
    iss: 'https://accounts.google.com',
    aud: 'client-id',
    sub: 'google-sub-1',
    email: 'me@example.com',
    email_verified: true,
    exp: Math.floor(NOW_MS / 1000) + 3600,
    ...claims,
  }
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'RS256' })}.${encode(payload)}.sig`
}

type Route = { status: number; body: unknown }
type Handler = (url: string, method: string) => Route

const makeFetch = (handler: Handler): FetchLike =>
  async (url, init) => {
    const { status, body } = handler(url, init?.method ?? 'GET')
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }
  }

const baseDeps = (fetchImpl: FetchLike): GoogleConnectorDeps => ({
  fetch: fetchImpl,
  clientId: 'client-id',
  clientSecret: 'client-secret',
  pubsubTopic: 'projects/p/topics/t',
  now: () => 1_700_000_000_000,
})

const connection = (
  overrides: Partial<ConnectorConnectionContext> = {},
): ConnectorConnectionContext => ({
  id: 'conn-1',
  organizationId: 'org-1',
  ownerUserId: 'user-1',
  provider: 'google',
  externalTenantId: 'me@example.com',
  externalUserId: 'me@example.com',
  credential: {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
  },
  ...overrides,
})

test('keeps ten-minute recovery polling even when Gmail Pub/Sub is configured', () => {
  const withWatch = createGoogleConnector(baseDeps(makeFetch(() => {
    throw new Error('not called')
  })))
  assert.equal(withWatch.incrementalPollingIntervalMs, 10 * 60 * 1000)

  const withoutWatch = createGoogleConnector({
    ...baseDeps(makeFetch(() => {
      throw new Error('not called')
    })),
    pubsubTopic: '',
  })
  assert.equal(withoutWatch.incrementalPollingIntervalMs, 10 * 60 * 1000)
})

test('connect exchanges the code and resolves the mailbox identity', async () => {
  const fetchImpl = makeFetch((url) => {
    if (url.endsWith('/token')) {
      return {
        status: 200,
        body: {
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 3600,
          scope: 'a b',
          id_token: idToken(),
        },
      }
    }
    throw new Error(`unexpected url ${url}`)
  })
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  const result = await connector.connect({
    organizationId: 'org-1',
    userId: 'user-1',
    provider: 'google',
    code: 'auth-code',
    redirectUri: 'https://app/callback',
    statePayload: { codeVerifier: 'verifier' },
  })
  assert.equal(result.externalTenantId, 'me@example.com')
  assert.equal(result.externalUserId, 'me@example.com')
  assert.deepEqual(result.grantedScopes, ['a', 'b'])
  assert.equal(result.credential.accessToken, 'at')
  assert.equal(result.credential.refreshToken, 'rt')
  assert.equal(result.providerAccountId, 'google-sub-1')
})

// Identity used to come from Gmail's users.getProfile, which needs a Gmail read
// scope — so a calendar-only or send-only connection could not be established
// at all. Connect must therefore never call Gmail.
test('connect identifies a calendar-only account without calling Gmail', async () => {
  const seen: string[] = []
  const fetchImpl = makeFetch((url) => {
    seen.push(url)
    if (url.endsWith('/token')) {
      return {
        status: 200,
        body: {
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/calendar.readonly',
          id_token: idToken(),
        },
      }
    }
    throw new Error(`unexpected url ${url}`)
  })
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  const result = await connector.connect({
    organizationId: 'org-1',
    userId: 'user-1',
    provider: 'google',
    code: 'auth-code',
    redirectUri: 'https://app/callback',
    statePayload: {},
  })
  assert.equal(result.externalUserId, 'me@example.com')
  assert.ok(!seen.some((url) => url.includes('gmail')))
})

// Google's consent screen lets a person un-tick individual scopes, so falling
// back to what we requested would record authority the user declined.
test('connect refuses a token response that carries no granted scopes', async () => {
  const fetchImpl = makeFetch(() => ({
    status: 200,
    body: { access_token: 'at', expires_in: 3600, id_token: idToken() },
  }))
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  await assert.rejects(
    () => connector.connect({
      organizationId: 'org-1',
      userId: 'user-1',
      provider: 'google',
      code: 'auth-code',
      redirectUri: 'https://app/callback',
      statePayload: {},
    }),
    GoogleIdentityError,
  )
})

test('connect refuses an id_token minted for another OAuth client', async () => {
  const fetchImpl = makeFetch(() => ({
    status: 200,
    body: {
      access_token: 'at',
      expires_in: 3600,
      scope: 'a',
      id_token: idToken({ aud: 'someone-elses-client' }),
    },
  }))
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  await assert.rejects(
    () => connector.connect({
      organizationId: 'org-1',
      userId: 'user-1',
      provider: 'google',
      code: 'auth-code',
      redirectUri: 'https://app/callback',
      statePayload: {},
    }),
    GoogleIdentityError,
  )
})

test('connect requires Google to positively verify the email address', async () => {
  for (const emailVerified of [false, undefined, 'false']) {
    const fetchImpl = makeFetch(() => ({
      status: 200,
      body: {
        access_token: 'at',
        expires_in: 3600,
        scope: 'a',
        id_token: idToken({ email_verified: emailVerified }),
      },
    }))
    const connector = createGoogleConnector(baseDeps(fetchImpl))
    await assert.rejects(
      () => connector.connect({
        organizationId: 'org-1',
        userId: 'user-1',
        provider: 'google',
        code: 'auth-code',
        redirectUri: 'https://app/callback',
        statePayload: {},
      }),
      GoogleIdentityError,
    )
  }
})

// A refresh routinely omits `scope`, meaning "unchanged"; keeping the stored
// scopes there is correct and is not the fail-open path connect closes.
test('refresh keeps the stored scopes when Google omits them', async () => {
  const fetchImpl = makeFetch(() => ({
    status: 200,
    body: { access_token: 'at2', expires_in: 3600 },
  }))
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  const refreshed = await connector.refreshCredentials(connection())
  assert.deepEqual(refreshed.scopes, [
    'https://www.googleapis.com/auth/gmail.readonly',
  ])
})

test('refresh classifies invalid_grant as reauthorization required', async () => {
  const fetchImpl = makeFetch(() => ({ status: 400, body: { error: 'invalid_grant' } }))
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  await assert.rejects(
    () => connector.refreshCredentials(connection()),
    GmailReauthorizationRequiredError,
  )
})

test('a 429 surfaces as a retryable GmailApiError', async () => {
  const fetchImpl = makeFetch(() => ({
    status: 429,
    body: { error: { message: 'rateLimitExceeded' } },
  }))
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  await assert.rejects(connector.discoverResources(connection()), (error: unknown) => {
    assert.ok(error instanceof GmailApiError)
    assert.equal(error.status, 429)
    assert.equal(error.retryable, true)
    return true
  })
})

test('incremental sync seeds the baseline historyId on first run', async () => {
  const fetchImpl = makeFetch((url) => {
    if (url.endsWith('/profile')) {
      return { status: 200, body: { emailAddress: 'me@example.com', historyId: '100' } }
    }
    throw new Error(`unexpected url ${url}`)
  })
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  const result = await connector.runIncrementalSync(connection(), {})
  assert.deepEqual(result.events, [])
  assert.equal(result.hasMore, false)
  assert.equal(decodeIncrementalCursor(result.checkpoint.cursor).historyId, '100')
})

test('incremental sync raises GmailHistoryExpiredError on a 404 history', async () => {
  const fetchImpl = makeFetch((url) => {
    if (url.includes('/history')) {
      return { status: 404, body: { error: { message: 'historyId expired' } } }
    }
    throw new Error(`unexpected url ${url}`)
  })
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  await assert.rejects(
    () =>
      connector.runIncrementalSync(connection(), {
        cursor: JSON.stringify({ historyId: '5' }),
      }),
    (error: unknown) => {
      assert.ok(error instanceof GmailHistoryExpiredError)
      assert.equal(error.staleHistoryId, '5')
      assert.equal(error.emailAddress, 'me@example.com')
      return true
    },
  )
})

test('discoverResources turns labels into resources, Spam/Trash/Sent off by provider identity', async () => {
  const fetchImpl = makeFetch((url) => {
    if (url.endsWith('/labels')) {
      return {
        status: 200,
        body: {
          labels: [
            { id: 'INBOX', name: 'INBOX', type: 'system' },
            { id: 'SPAM', name: 'Spam', type: 'system' },
            { id: 'SENT', name: 'Odeslaná pošta', type: 'system' },
            { id: 'Label_1', name: 'Work', type: 'user' },
          ],
        },
      }
    }
    throw new Error(`unexpected url ${url}`)
  })
  const connector = createGoogleConnector(baseDeps(fetchImpl))
  const resources = await connector.discoverResources(connection())
  const byId = new Map(resources.map((r) => [r.externalId, r]))
  assert.equal(byId.get('INBOX')?.syncEnabled, true)
  assert.equal(byId.get('SPAM')?.syncEnabled, false)
  assert.equal(byId.get('SENT')?.syncEnabled, false)
  assert.equal(byId.get('Label_1')?.resourceType, 'mailbox_label')
  assert.equal(byId.get('Label_1')?.visibility, 'private-mailbox')
})


test('bounded recovery retains list pagination on retry and then switches to history pagination', async () => {
  const since = 1_700_000_000_000
  let profiles = 0
  let retry = true
  const listTokens: Array<string | null> = []
  const connector = createGoogleConnector(baseDeps(makeFetch((url) => {
    const request = new URL(url)
    if (url.endsWith('/profile')) { profiles += 1; return { status: 200, body: { historyId: '500' } } }
    if (request.pathname.endsWith('/messages')) {
      assert.equal(request.searchParams.get('q'), `after:${Math.floor(since / 1000) - 1}`)
      const pageToken = request.searchParams.get('pageToken')
      listTokens.push(pageToken)
      if (pageToken === 'list-second' && retry) return { status: 503, body: {} }
      return { status: 200, body: pageToken ? { messages: [{ id: 'second' }] }
        : { messages: [{ id: 'first' }, { id: 'old' }, { id: 'missing-receipt-time' }], nextPageToken: 'list-second' } }
    }
    if (request.pathname.includes('/messages/')) {
      const id = request.pathname.split('/').at(-1)!
      return { status: 200, body: { id, threadId: id,
        ...(id === 'missing-receipt-time' ? {} : { internalDate: String(id === 'old' ? since - 1 : since + 1) }),
        payload: { headers: [{ name: 'Date', value: new Date(since + 86_400_000).toUTCString() }] } } }
    }
    assert.ok(request.pathname.endsWith('/history'))
    assert.equal(request.searchParams.get('startHistoryId'), '500')
    assert.equal(request.searchParams.has('pageToken'), false, 'list tokens never reach history.list')
    return { status: 200, body: { historyId: '600', history: [] } }
  })))
  const start = { cursor: JSON.stringify({ kind: 'recovery', arrivalSince: new Date(since).toISOString() }) }
  const first = await connector.runIncrementalSync(connection(), start)
  assert.deepEqual(first.events.map((event) => event.messageId), ['first'])
  const saved = JSON.parse(first.checkpoint.cursor!) as { kind: string; pageToken: string; historyId: string }
  assert.equal(saved.kind, 'recovery')
  assert.equal(saved.pageToken, 'list-second')
  await assert.rejects(connector.runIncrementalSync(connection(), first.checkpoint), /503/)
  retry = false
  const second = await connector.runIncrementalSync(connection(), first.checkpoint)
  assert.deepEqual(second.events.map((event) => event.messageId), ['second'])
  assert.equal(second.hasMore, true, 'history closes arrivals during the scan')
  assert.deepEqual(JSON.parse(second.checkpoint.cursor!), { historyId: '500' })
  const final = await connector.runIncrementalSync(connection(), second.checkpoint)
  assert.equal(final.hasMore, false)
  assert.deepEqual(JSON.parse(final.checkpoint.cursor!), { historyId: '600' })
  assert.deepEqual(listTokens, [null, 'list-second', 'list-second'])
  assert.equal(profiles, 1, 'the recovery baseline survives a failed page')
})
