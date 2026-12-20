import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import type { MeResponse } from '@nessie/schemas'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context'
import { retireAppQueryClient } from './support/app-query-client.js'

const ORIGIN = 'http://localhost:5455'
const TOKEN_KEY = 'nessie.admin.token'
const SNAPSHOT_KEY = 'nessie.admin.session-snapshot'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: `${ORIGIN}/channels`,
})

const installDom = () => {
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    CustomEvent: dom.window.CustomEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage,
    navigator: dom.window.navigator,
    StorageEvent: dom.window.StorageEvent,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

const bearer = (secondsLeft: number, sub = 'user'): string => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'HS256' })}.${encode({ exp: Math.floor(Date.now() / 1000) + secondsLeft, sub })}.sig`
}

const me = (displayName = 'Ada'): MeResponse => ({
  auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: {
    bootstrapMode: false,
    organizationId: '11111111-1111-4111-8111-111111111111' as MeResponse['context']['organizationId'],
    projectId: '22222222-2222-4222-8222-222222222222' as MeResponse['context']['projectId'],
    teamId: '33333333-3333-4333-8333-333333333333' as MeResponse['context']['teamId'],
  },
  memberships: [],
  session: { issuedAt: '2026-11-03T00:00:00.000Z', sessionId: 'session-1' },
  user: {
    displayName, email: 'ada@example.com',
    id: '44444444-4444-4444-8444-444444444444' as MeResponse['user']['id'],
    roleIds: [], superAdmin: false,
  },
})

const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(status < 400 ? { data } : data), {
  headers: { 'content-type': 'application/json' }, status,
})

const settle = async (act: (callback: () => Promise<void>) => Promise<void>): Promise<void> => {
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

type Respond = (path: string, init: RequestInit | undefined) => Response | Promise<Response>

/** One provider mount over a scripted API, recording which session reads it made, in order. */
const mountProvider = async (respond: Respond) => {
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider, useAuthSession } = await import('../src/providers/AuthSessionProvider.js')
  const { readTeamContentContext } = await import('../src/lib/team-content-context.js')
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React

  const requests: string[] = []
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, ORIGIN)
    requests.push(url.pathname)
    return respond(url.pathname, init)
  }

  const firstRender: { contentKey: string | null; me: MeResponse | null; state: string }[] = []
  let session!: AuthSessionContextValue
  const Probe = () => {
    session = useAuthSession()
    if (!firstRender.length) {
      firstRender.push({ contentKey: readTeamContentContext().key, me: session.me, state: session.sessionState })
    }
    return h('output', null, session.sessionState)
  }
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(h(QueryClientProvider, { client: queryClient }, h(AuthSessionProvider, null, h(Probe))))
  })
  await settle(act)
  return {
    act,
    first: () => firstRender[0]!,
    requests,
    session: () => session,
    state: () => container.querySelector('output')?.textContent,
    unmount: async () => {
      await act(async () => root.unmount())
      queryClient.clear()
      await retireAppQueryClient()
      container.remove()
      globalThis.fetch = previousFetch
    },
  }
}

const storeSession = (
  token: string,
  mode: 'imported' | 'renewable' = 'renewable',
  slot: string | null = null,
): void => {
  dom.window.localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode, token }))
  dom.window.localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ slot, token }))
  dom.window.localStorage.setItem(TOKEN_KEY, token)
}

const storeSnapshotFor = async (token: string, snapshot: MeResponse): Promise<void> => {
  const { rememberSessionSnapshot } = await import('../src/lib/session-snapshot-storage.js')
  rememberSessionSnapshot({ accountSlot: null, apiOrigin: ORIGIN, token }, snapshot)
}

const withDom = async (run: () => Promise<void>): Promise<void> => {
  const restore = installDom()
  dom.window.localStorage.clear()
  try { await run() } finally {
    dom.window.localStorage.clear()
    restore()
  }
}

test('a return visit paints from the snapshot at once and the server answer replaces it', async () => {
  await withDom(async () => {
    const token = bearer(3_600)
    storeSession(token)
    await storeSnapshotFor(token, me('Ada'))
    let answerMe!: () => void
    const meAnswered = new Promise<void>((resolve) => { answerMe = resolve })

    const mount = await mountProvider(async (path) => {
      if (path === '/api/auth/me') { await meAnswered; return json(me('Ada Lovelace')) }
      return new Response('unexpected request', { status: 500 })
    })
    try {
      // Authenticated, with content activated, on the very first render —
      // while /api/auth/me is still unanswered.
      assert.equal(mount.first().state, 'authenticated')
      assert.equal(mount.first().me?.user.displayName, 'Ada')
      assert.ok(mount.first().contentKey, 'the snapshot session is the first content generation')
      assert.deepEqual(mount.requests, ['/api/auth/me'])

      answerMe()
      await settle(mount.act)
      assert.equal(mount.state(), 'authenticated')
      assert.equal(mount.session().me?.user.displayName, 'Ada Lovelace')
      assert.match(dom.window.localStorage.getItem(SNAPSHOT_KEY) ?? '', /Ada Lovelace/)
    } finally { await mount.unmount() }
  })
})

test('a refused /me after a snapshot withdraws it and signs out with the reason', async () => {
  await withDom(async () => {
    const token = bearer(3_600)
    storeSession(token)
    await storeSnapshotFor(token, me())

    const mount = await mountProvider((path) => path === '/api/auth/me'
      ? json({ error: { code: 'ACCOUNT_DEACTIVATED', message: 'Deactivated' } }, 403)
      : new Response('unexpected request', { status: 500 }))
    try {
      assert.equal(mount.first().state, 'authenticated')
      await settle(mount.act)
      assert.equal(mount.state(), 'unauthenticated')
      assert.equal(mount.session().signedOutReason, 'access-deactivated')
      assert.equal(mount.session().me, null)
      assert.equal(dom.window.localStorage.getItem(SNAPSHOT_KEY), null)
      assert.equal(dom.window.localStorage.getItem(TOKEN_KEY), null)
      // A refusal that stands is final: no renewal was attempted for it.
      assert.deepEqual(mount.requests, ['/api/auth/me'])
    } finally { await mount.unmount() }
  })
})

const claimBearer = (secondsLeft: number): string => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'HS256' })}.${encode({ exp: Math.floor(Date.now() / 1000) + secondsLeft,
    org: me().context.organizationId, sub: me().user.id, team: me().context.teamId })}.sig`
}

const readCacheFileFor = async (): Promise<string> => {
  const { READ_CACHE_KEY } = await import('../src/lib/read-query-cache.js')
  const { scopedContentStorageKey, teamContentKey } = await import('../src/lib/team-content-context.js')
  return scopedContentStorageKey(READ_CACHE_KEY, { key: teamContentKey({ apiOrigin: ORIGIN, userId: me().user.id,
    organizationId: me().context.organizationId, teamId: me().context.teamId }) })!
}

test('an expired bearer paints its snapshot at once and renews behind it, with no /me first', async () => {
  await withDom(async () => {
    const expired = claimBearer(-3_600)
    storeSession(expired)
    await storeSnapshotFor(expired, me())
    const readCache = await readCacheFileFor()
    dom.window.localStorage.setItem(readCache, '{"kept":true}')
    const renewed = bearer(3_600)
    let answerRefresh!: () => void
    const refreshAnswered = new Promise<void>((resolve) => { answerRefresh = resolve })

    const mount = await mountProvider(async (path) => {
      if (path === '/api/auth/refresh') { await refreshAnswered; return json({ me: me('Renewed'), token: renewed }) }
      return new Response('unexpected request', { status: 500 })
    })
    try {
      // Painted from the snapshot while the renewal is still unanswered.
      assert.equal(mount.first().state, 'authenticated')
      assert.ok(mount.first().contentKey)
      assert.equal(mount.state(), 'authenticated')
      assert.deepEqual(mount.requests, ['/api/auth/refresh'], 'the renewal is the first and only auth request')
      answerRefresh()
      await settle(mount.act)
      assert.deepEqual(mount.requests, ['/api/auth/refresh'])
      assert.equal(mount.state(), 'authenticated')
      assert.equal(mount.session().token, renewed)
      assert.equal(mount.session().me?.user.displayName, 'Renewed')
      // Expiry is not a refusal: the device's saved reads survive the renewal.
      assert.equal(dom.window.localStorage.getItem(readCache), '{"kept":true}')
    } finally { await mount.unmount() }
  })
})

test('a renewal that fails for now keeps the snapshot painted; a definitive 401 ends the session', async () => {
  await withDom(async () => {
    const expired = bearer(-60)
    storeSession(expired)
    await storeSnapshotFor(expired, me())
    let outcome = 503
    const mount = await mountProvider((path) => path === '/api/auth/refresh'
      ? json({ error: { code: outcome === 503 ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'REFRESH_REAUTH_REQUIRED',
        message: 'Renewal failed' } }, outcome)
      : new Response('unexpected request', { status: 500 }))
    try {
      await settle(mount.act)
      assert.ok(mount.requests.includes('/api/auth/refresh'))
      assert.equal(mount.state(), 'authenticated', 'an outage is not a sign-out')
      assert.equal(mount.session().me?.user.displayName, 'Ada')
      assert.equal(dom.window.localStorage.getItem(TOKEN_KEY), expired)

      // The retry ladder's next attempt meets a definitive answer.
      outcome = 401
      await mount.act(async () => { dom.window.dispatchEvent(new dom.window.Event('online')) })
      await settle(mount.act)
      assert.equal(mount.state(), 'unauthenticated')
      assert.equal(dom.window.localStorage.getItem(TOKEN_KEY), null)
      assert.equal(dom.window.localStorage.getItem(SNAPSHOT_KEY), null)
    } finally { await mount.unmount() }
  })
})
test('an imported bearer never paints from a snapshot or writes one', async () => {
  await withDom(async () => {
    const token = bearer(3_600)
    storeSession(token, 'imported')
    await storeSnapshotFor(token, me())

    const mount = await mountProvider((path) => path === '/api/auth/me'
      ? json(me('Imported'))
      : new Response('unexpected request', { status: 500 }))
    try {
      assert.equal(mount.first().state, 'loading')
      await settle(mount.act)
      assert.equal(mount.state(), 'authenticated')
      assert.equal(mount.session().sessionMode, 'imported')
      assert.equal(dom.window.localStorage.getItem(SNAPSHOT_KEY), null)
    } finally { await mount.unmount() }
  })
})

test('another tab’s bearer change withdraws the snapshot session until the new bearer is proved', async () => {
  await withDom(async () => {
    const token = bearer(3_600)
    storeSession(token)
    await storeSnapshotFor(token, me('Ada'))
    const other = bearer(3_600, 'other')
    let answerOther!: () => void
    const otherAnswered = new Promise<void>((resolve) => { answerOther = resolve })

    const mount = await mountProvider(async (path, init) => {
      const authorization = new Headers(init?.headers).get('authorization')
      if (path !== '/api/auth/me') return new Response('unexpected request', { status: 500 })
      if (authorization === `Bearer ${other}`) { await otherAnswered; return json(me('Bea')) }
      return json(me('Ada'))
    })
    try {
      assert.equal(mount.state(), 'authenticated')
      storeSession(other)
      await mount.act(async () => {
        dom.window.dispatchEvent(new dom.window.StorageEvent('storage', {
          key: TOKEN_KEY, newValue: other, storageArea: dom.window.localStorage,
        }))
      })
      // The old session is gone before the new one is proved.
      assert.equal(mount.state(), 'loading')
      assert.equal(mount.session().me, null)

      answerOther()
      await settle(mount.act)
      assert.equal(mount.state(), 'authenticated')
      assert.equal(mount.session().me?.user.displayName, 'Bea')
      assert.match(dom.window.localStorage.getItem(SNAPSHOT_KEY) ?? '', /Bea/)
    } finally { await mount.unmount() }
  })
})

test('a tab that comes back with a bearer gone due renews on its return, before anything else', async () => {
  await withDom(async () => {
    const token = bearer(3_600)
    storeSession(token)
    await storeSnapshotFor(token, me())
    const renewed = bearer(7_200)
    const realNow = Date.now
    const mount = await mountProvider((path) => {
      if (path === '/api/auth/me') return json(me())
      if (path === '/api/auth/refresh') return json({ me: me(), token: renewed })
      return new Response('unexpected request', { status: 500 })
    })
    try {
      assert.deepEqual(mount.requests, ['/api/auth/me'])
      // An hour and more in the background: the renewal timer never ran.
      Date.now = () => realNow() + 3_700_000
      for (const type of ['online', 'pageshow']) {
        await mount.act(async () => { dom.window.dispatchEvent(new dom.window.Event(type)) })
      }
      await settle(mount.act)
      assert.deepEqual(mount.requests, ['/api/auth/me', '/api/auth/refresh'], 'one renewal, shared by both events')
      assert.equal(mount.session().token, renewed)
    } finally {
      Date.now = realNow
      await mount.unmount()
    }
  })
})

test('cross-tab token refresh preserves a named account slot when storage fires on token write', async () => {
  await withDom(async () => {
    const slot = '0123456789abcdef'
    const oldToken = bearer(3_600, 'ada')
    const newToken = bearer(7_200, 'ada')
    storeSession(oldToken, 'renewable', slot)
    const { storeToken } = await import('../src/lib/storage.js')

    const mount = await mountProvider((path) => {
      if (path === '/api/auth/me') return json(me('Ada'))
      return new Response('unexpected request', { status: 500 })
    })
    const originalSetItem = dom.window.Storage.prototype.setItem
    try {
      assert.equal(mount.state(), 'authenticated')
      assert.equal(mount.session().readCurrentAccountSlot(), slot)

      // Simulate Tab A persisting a refreshed token + slot, dispatching the
      // cross-tab `storage` event synchronously on the `nessie.admin.token` write.
      await mount.act(async () => {
        dom.window.Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
          originalSetItem.call(this, key, value)
          if (this === dom.window.localStorage && key === TOKEN_KEY) {
            dom.window.dispatchEvent(new dom.window.StorageEvent('storage', {
              key: TOKEN_KEY, newValue: value, storageArea: dom.window.localStorage,
            }))
          }
        }
        try {
          storeToken(newToken, 'renewable', slot)
        } finally {
          dom.window.Storage.prototype.setItem = originalSetItem
        }
      })
      await settle(mount.act)

      assert.equal(mount.state(), 'authenticated')
      assert.equal(mount.session().token, newToken)
      assert.equal(mount.session().readCurrentAccountSlot(), slot)
      assert.deepEqual(
        JSON.parse(dom.window.localStorage.getItem('nessie.admin.account-slot') ?? 'null'),
        { slot, token: newToken },
      )
    } finally {
      dom.window.Storage.prototype.setItem = originalSetItem
      await mount.unmount()
    }
  })
})

test('a racing storage event with a stale account-slot never downgrades a known slot to null', async () => {
  await withDom(async () => {
    const slot = 'fedcba9876543210'
    const oldToken = bearer(3_600, 'ada')
    const racingToken = bearer(7_200, 'ada')
    const refreshedToken = bearer(10_800, 'ada')
    storeSession(oldToken, 'renewable', slot)

    const refreshSlotHeaders: (string | null)[] = []
    const mount = await mountProvider((path, init) => {
      const headers = new Headers(init?.headers)
      if (path === '/api/auth/me') {
        if (headers.get('authorization') === `Bearer ${racingToken}`) {
          return json({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }, 401)
        }
        return json(me('Ada'))
      }
      if (path === '/api/auth/refresh') {
        refreshSlotHeaders.push(headers.get('x-nessie-account-slot'))
        return json({ me: me('Ada'), token: refreshedToken })
      }
      return new Response('unexpected request', { status: 500 })
    })
    try {
      assert.equal(mount.state(), 'authenticated')
      assert.equal(mount.session().readCurrentAccountSlot(), slot)

      // Simulate an older Tab A writing TOKEN_KEY before updating account-slot
      // (account-slot still holds { slot, token: oldToken }).
      dom.window.localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token: racingToken }))
      dom.window.localStorage.setItem(TOKEN_KEY, racingToken)
      await mount.act(async () => {
        dom.window.dispatchEvent(new dom.window.StorageEvent('storage', {
          key: TOKEN_KEY, newValue: racingToken, storageArea: dom.window.localStorage,
        }))
      })
      await settle(mount.act)

      assert.equal(mount.state(), 'authenticated')
      assert.deepEqual(refreshSlotHeaders, [slot], 'cross-tab refresh must keep sending the known slot header')
      assert.equal(mount.session().token, refreshedToken)
      assert.equal(mount.session().readCurrentAccountSlot(), slot)
      assert.deepEqual(
        JSON.parse(dom.window.localStorage.getItem('nessie.admin.account-slot') ?? 'null'),
        { slot, token: refreshedToken },
      )
    } finally {
      await mount.unmount()
    }
  })
})