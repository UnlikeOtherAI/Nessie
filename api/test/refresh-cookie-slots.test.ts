import assert from 'node:assert/strict'
import test from 'node:test'

import cookie from '@fastify/cookie'
import type { NessieConfig } from '@nessie/config'
import Fastify from 'fastify'

import {
  MAX_PRESENTED_REFRESH_COOKIES,
  clearRefreshCookie,
  readPresentedRefreshCookies,
  readRefreshCookie,
  registerAccountSlotGuard,
  setRefreshCookie,
} from '../src/lib/refresh-cookie.js'

// Every cookie-bearing auth route reads and writes its refresh cookie through
// these helpers, so "the slot header picks the cookie" is proven here once for
// login, refresh, team switching and logout alike.

const SLOT = '0123456789abcdef'
const config = { mode: 'selfHosted' } as NessieConfig

const buildApp = async () => {
  const app = Fastify({ logger: false })
  await app.register(cookie)
  registerAccountSlotGuard(app)
  app.get('/api/auth/read', async (request) => ({ token: readRefreshCookie(request) }))
  app.post('/api/auth/write', async (_request, reply) => {
    setRefreshCookie(reply, 'fresh-token', config, 60)
    return { ok: true }
  })
  app.post('/api/auth/clear', async (_request, reply) => {
    clearRefreshCookie(reply, config)
    return { ok: true }
  })
  app.get('/api/auth/presented', async (request) => readPresentedRefreshCookies(request))
  app.post('/api/auth/handed', async (request, reply) => {
    const selected = readRefreshCookie(request, SLOT)
    setRefreshCookie(reply, 'handed-successor', config, 60, SLOT)
    return { selected }
  })
  app.post('/api/auth/handed-clear', async (_request, reply) => {
    clearRefreshCookie(reply, config, SLOT)
    return { ok: true }
  })
  await app.ready()
  return app
}

const firstSetCookie = (header: string | string[] | undefined): string =>
  (Array.isArray(header) ? header[0] : header) ?? ''

test('without a slot header a request is about the original cookie, exactly as before', async () => {
  const app = await buildApp()
  const cookies = `nessie_refresh=original; nessie_refresh_${SLOT}=slotted`
  const read = await app.inject({ method: 'GET', url: '/api/auth/read', headers: { cookie: cookies } })
  assert.deepEqual(read.json(), { token: 'original' })
  const write = await app.inject({ method: 'POST', url: '/api/auth/write' })
  assert.match(firstSetCookie(write.headers['set-cookie']), /^nessie_refresh=fresh-token;/)
  assert.match(firstSetCookie(write.headers['set-cookie']), /Path=\/api\/auth/)
  assert.match(firstSetCookie(write.headers['set-cookie']), /HttpOnly/)
  await app.close()
})

test('a slot header reads, writes and clears only that slot\'s cookie', async () => {
  const app = await buildApp()
  const headers = {
    cookie: `nessie_refresh=original; nessie_refresh_${SLOT}=slotted`,
    'x-nessie-account-slot': SLOT,
  }
  const read = await app.inject({ method: 'GET', url: '/api/auth/read', headers })
  assert.deepEqual(read.json(), { token: 'slotted' })

  const write = await app.inject({ method: 'POST', url: '/api/auth/write', headers })
  assert.match(firstSetCookie(write.headers['set-cookie']), new RegExp(`^nessie_refresh_${SLOT}=fresh-token;`))

  const clear = await app.inject({ method: 'POST', url: '/api/auth/clear', headers })
  assert.match(firstSetCookie(clear.headers['set-cookie']), new RegExp(`^nessie_refresh_${SLOT}=;`))
  await app.close()
})

test('a slot with no cookie yet reads as signed out, never as the original cookie', async () => {
  const app = await buildApp()
  const read = await app.inject({
    method: 'GET',
    url: '/api/auth/read',
    headers: { cookie: 'nessie_refresh=original', 'x-nessie-account-slot': SLOT },
  })
  assert.deepEqual(read.json(), { token: null })
  await app.close()
})

test('a verified handoff selects and writes its own slot independently of another header slot', async () => {
  const app = await buildApp()
  const other = 'fedcba9876543210'
  const headers = { cookie: `nessie_refresh_${SLOT}=selected; nessie_refresh_${other}=unrelated`,
    'x-nessie-account-slot': other }
  try {
    const handed = await app.inject({ method: 'POST', url: '/api/auth/handed', headers })
    assert.deepEqual(handed.json(), { selected: 'selected' })
    assert.match(firstSetCookie(handed.headers['set-cookie']), new RegExp(`^nessie_refresh_${SLOT}=handed-successor;`))
    assert.ok(!firstSetCookie(handed.headers['set-cookie']).includes(other))
    const cleared = await app.inject({ method: 'POST', url: '/api/auth/handed-clear', headers })
    assert.match(firstSetCookie(cleared.headers['set-cookie']), new RegExp(`^nessie_refresh_${SLOT}=;`))
  } finally { await app.close() }
})

test('a malformed slot header is refused before any route runs', async () => {
  const app = await buildApp()
  for (const slot of ['', 'ABCDEF0123456789', '0123456789abcde', 'nessie_refresh']) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/write',
      headers: { 'x-nessie-account-slot': slot },
    })
    assert.equal(response.statusCode, 400, JSON.stringify(slot))
    assert.equal(response.json().error.code, 'INVALID_ACCOUNT_SLOT')
    assert.equal(response.headers['set-cookie'], undefined)
  }
  await app.close()
})

test('every presented sign-in is listed, the original first, foreign names ignored, bounded', async () => {
  const app = await buildApp()
  const slots = Array.from({ length: MAX_PRESENTED_REFRESH_COOKIES + 3 }, (_, index) =>
    index.toString(16).padStart(16, '0'))
  const response = await app.inject({
    method: 'GET',
    url: '/api/auth/presented',
    headers: {
      cookie: [
        `nessie_refresh_${slots[0]}=first`,
        'nessie_refresh=original',
        'nessie_refresh_NOT-A-SLOT=ignored',
        'nessie_refreshed=ignored',
        ...slots.slice(1).map((slot, index) => `nessie_refresh_${slot}=token-${index + 1}`),
      ].join('; '),
    },
  })
  const presented = response.json() as Array<{ rawToken: string; slot: string | null }>
  assert.equal(presented.length, MAX_PRESENTED_REFRESH_COOKIES)
  assert.deepEqual(presented[0], { rawToken: 'original', slot: null })
  assert.deepEqual(presented[1], { rawToken: 'first', slot: slots[0] })
  assert.equal(presented.some((entry) => entry.rawToken === 'ignored'), false)
  await app.close()
})
