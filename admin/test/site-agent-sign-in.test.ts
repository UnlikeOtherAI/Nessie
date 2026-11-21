import assert from 'node:assert/strict'
import test from 'node:test'
import { signInSiteAgent, SITE_AGENT_SIGN_IN_PROTOCOL } from '../src/lib/site-agent-sign-in'
import { signInContinuationOf, signInContinuationState } from '../src/navigation/sign-in-continuation'
import { clearStoredToken, loadStoredToken, loadStoredTokenMode, storeToken } from '../src/lib/storage'
import { siteAgentSnippet } from '../src/lib/site-agent-snippet'

test('an embed popup continuation keeps only its exact same-origin route and attempt', () => {
  const path = '/site-agent/sign-in/78000000-0000-4000-8000-000000000001'
  const search = '?attempt=78000000-0000-4000-8000-000000000002'
  assert.equal(signInContinuationState({ pathname: path, search })?.continueTo, path + search)
  assert.equal(signInContinuationOf({ continueTo: path + search }), path + search)
  assert.equal(signInContinuationOf({ continueTo: '//foreign.test' + path + search }), null)
  assert.equal(signInContinuationState({ pathname: path, search: '?attempt=wrong' }), undefined)
})

test('the sign-in popup accepts one code only from its exact window, origin and nonce', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const source = { closed: false }
  const events = new EventTarget()
  let url: URL | null = null
  const window = { location: { origin: 'https://app.example.test' },
    open: (href: string | URL) => { url = new URL(href); return source },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events) }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window })
  try {
    const redeemed: string[] = []
    const done = signInSiteAgent('78000000-0000-4000-8000-000000000001', async (code) => { redeemed.push(code) })
    const payload = { protocol: SITE_AGENT_SIGN_IN_PROTOCOL, type: 'login-code',
      installationId: '78000000-0000-4000-8000-000000000001',
      attempt: (url as URL | null)?.searchParams.get('attempt'), code: 'a'.repeat(43) }
    const post = (origin: string, sender: unknown, data: unknown) => {
      const event = new Event('message')
      Object.assign(event, { origin, source: sender, data })
      events.dispatchEvent(event)
    }
    post('https://foreign.test', source, payload)
    post(window.location.origin, {}, payload)
    post(window.location.origin, source, { ...payload, attempt: 'old' })
    assert.deepEqual(redeemed, [])
    post(window.location.origin, source, payload)
    await done
    post(window.location.origin, source, payload)
    assert.deepEqual(redeemed, ['a'.repeat(43)])
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete (globalThis as Record<string, unknown>).window
  }
})

test('a denied browser store keeps only the current document sign-in and clears it on logout', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    get: () => { throw new Error('SecurityError') } })
  try {
    clearStoredToken()
    assert.equal(loadStoredToken(), null)
    storeToken('current-frame-token')
    assert.equal(loadStoredToken(), 'current-frame-token')
    assert.equal(loadStoredTokenMode(), 'renewable')
    clearStoredToken()
    assert.equal(loadStoredToken(), null)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete (globalThis as Record<string, unknown>).localStorage
  }
})

test('the one-script installation copy preserves exact endpoint/id and escapes HTML attributes', () => {
  assert.equal(siteAgentSnippet('https://api.example.test/api/site-agent/script.js', 'source-id'),
    '<script src="https://api.example.test/api/site-agent/script.js" data-installation="source-id" defer></script>')
  assert.ok(!siteAgentSnippet('https://example.test/" onload="bad', '<id>').includes('" onload='))
})

test('silent storage failures retain this document session and cannot revive a token after logout', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map<string, string>()
  let silent = false
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { if (!silent) values.set(key, value) },
    removeItem: (key: string) => { if (!silent) values.delete(key) } }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  try {
    clearStoredToken()
    storeToken('stale-token')
    silent = true
    storeToken('frame-token')
    assert.equal(loadStoredToken(), 'frame-token')
    assert.equal(loadStoredTokenMode(), 'renewable')
    clearStoredToken()
    assert.equal(loadStoredToken(), null)
    silent = false
    assert.equal(loadStoredToken(), null)
    clearStoredToken()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete (globalThis as Record<string, unknown>).localStorage
  }
})

test('an embedded handoff keeps its token, slot and renewal fence out of the host tab store', async () => {
  const beforeWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const beforeStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map([['nessie.admin.token', 'host-token'], ['nessie.admin.account-slot', 'host-slot']])
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    parent: {}, location: { pathname: '/site-agent/embed/78000000-0000-4000-8000-000000000011' },
  } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key),
  } })
  const { storeAccountSlot, loadStoredAccountSlot } = await import('../src/lib/storage')
  const { blockAmbientRefresh, isAmbientRefreshBlocked, unblockAmbientRefresh } =
    await import('../src/providers/ambient-refresh-gate')
  try {
    clearStoredToken()
    assert.equal(loadStoredToken(), null)
    assert.equal(isAmbientRefreshBlocked(), true, 'The frame must not restore an ambient account before handoff')
    storeToken('frame-only-token')
    storeAccountSlot('frame-only-token', '7800000000000012')
    unblockAmbientRefresh()
    assert.equal(isAmbientRefreshBlocked(), false, 'The inherited session may renew its own slot')
    assert.equal(loadStoredToken(), 'frame-only-token')
    assert.equal(loadStoredAccountSlot(), '7800000000000012')
    blockAmbientRefresh()
    clearStoredToken()
    assert.equal(data.get('nessie.admin.token'), 'host-token')
    assert.equal(data.get('nessie.admin.account-slot'), 'host-slot')
    assert.equal(data.has('nessie.admin.ambient-refresh-blocked'), false)
  } finally {
    if (beforeWindow) Object.defineProperty(globalThis, 'window', beforeWindow)
    else delete (globalThis as Record<string, unknown>).window
    if (beforeStorage) Object.defineProperty(globalThis, 'localStorage', beforeStorage)
    else delete (globalThis as Record<string, unknown>).localStorage
  }
})

test('board sign-in resumes only the pending Tickets account grant', () => {
  const search = '?tab=tickets&boardState=' + 'a'.repeat(43)
  const location = { pathname: '/settings/accounts', search }
  assert.equal(signInContinuationOf(signInContinuationState(location)), location.pathname + search)
  assert.equal(signInContinuationState({ ...location, search: search + '&returnTo=/channels' }), undefined)
  assert.equal(signInContinuationState({ ...location, search: '?tab=tickets&boardState=' }), undefined)
})
