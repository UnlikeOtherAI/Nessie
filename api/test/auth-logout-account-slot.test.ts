import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import cookie from '@fastify/cookie'
import type { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import { issueSessionToken } from '../src/auth/session.js'
import { registerAccountSlotGuard } from '../src/lib/refresh-cookie.js'
import { registerAuthLogoutRoute } from '../src/sections/identity/routes/auth-logout.js'
import { hashRefreshToken } from '../src/sections/identity/services/refresh-token-crypto.js'

// Signing out of one of a browser's several accounts (lib/refresh-cookie.ts):
// a named slot holds exactly one sign-in, so once it is revoked the browser is
// told to forget that slot's cookie. The original `nessie_refresh` is never
// cleared by logout — that rule is pinned in auth-logout-exact-session.test.ts.

const AUTH_SECRET = 'logout-slot-test-secret'
const USER_ID = randomUUID()
const SESSION_A = randomUUID()
const SESSION_B = randomUUID()
const SLOT = '0123456789abcdef'
const SLOT_TOKEN = 'raw-slot-token'

const bearerFor = (sessionId: string): string => issueSessionToken({
  org: randomUUID(),
  proj: randomUUID(),
  providerId: 'uoa',
  providerType: 'uoa',
  roles: ['owner'],
  sub: USER_ID,
  team: randomUUID(),
  tv: 1,
}, AUTH_SECRET, 3600, sessionId).token

const buildApp = async (tokenSessions: Record<string, string>) => {
  const revokedRawTokens: string[] = []
  const app = Fastify({ logger: false })
  await app.register(cookie)
  registerAccountSlotGuard(app)
  void app.register(async (scoped) => {
    registerAuthLogoutRoute(scoped, {
    authSecret: AUTH_SECRET,
    cookieMode: 'selfHosted',
    getAuthorizationToken: (request) => {
      const header = request.headers.authorization
      return typeof header === 'string' ? header.replace(/^Bearer /, '') : null
    },
    prisma: {
      refreshToken: {
        findUnique: async ({ where }: { where: { tokenHash: string } }) => {
          const entry = Object.entries(tokenSessions)
            .find(([raw]) => hashRefreshToken(raw) === where.tokenHash)
          return entry ? { sessionId: entry[1] } : null
        },
      },
    } as unknown as PrismaClient,
  }, {
    clearPresence: async () => undefined,
    revokeByRefreshToken: async (_prisma: unknown, raw: string) => {
      revokedRawTokens.push(raw)
      return { userId: USER_ID }
    },
    revokeSession: async () => 1,
  } as never)
  }, { prefix: '/api/v1/identity' })
  await app.ready()
  return { app, revokedRawTokens }
}

const setCookies = (header: string | string[] | undefined): string[] =>
  header === undefined ? [] : Array.isArray(header) ? header : [header]

const clearsSlot = (header: string | string[] | undefined): boolean =>
  setCookies(header).some((value) =>
    value.startsWith(`nessie_refresh_${SLOT}=;`) && /Expires=Thu, 01 Jan 1970/.test(value))

test('signing out of a named slot forgets that slot once its own session is revoked', async () => {
  const { app } = await buildApp({ [SLOT_TOKEN]: SESSION_A })
  const response = await app.inject({
    method: 'DELETE',
    url: '/api/v1/identity/auth/session',
    headers: {
      authorization: `Bearer ${bearerFor(SESSION_A)}`,
      cookie: `nessie_refresh=other; nessie_refresh_${SLOT}=${SLOT_TOKEN}`,
      'x-nessie-account-slot': SLOT,
    },
  })
  assert.equal(response.statusCode, 204)
  assert.equal(clearsSlot(response.headers['set-cookie']), true)
  assert.equal(
    setCookies(response.headers['set-cookie']).some((value) => value.startsWith('nessie_refresh=')),
    false,
    'the original cookie is never cleared by logout',
  )
  await app.close()
})

test('a bearer for a different session never clears the named slot it did not end', async () => {
  const { app } = await buildApp({ [SLOT_TOKEN]: SESSION_B })
  const response = await app.inject({
    method: 'DELETE',
    url: '/api/v1/identity/auth/session',
    headers: {
      authorization: `Bearer ${bearerFor(SESSION_A)}`,
      cookie: `nessie_refresh_${SLOT}=${SLOT_TOKEN}`,
      'x-nessie-account-slot': SLOT,
    },
  })
  assert.equal(response.statusCode, 204)
  assert.equal(response.headers['set-cookie'], undefined)
  await app.close()
})

test('without a usable bearer the named slot family is revoked and its cookie forgotten', async () => {
  const { app, revokedRawTokens } = await buildApp({ [SLOT_TOKEN]: SESSION_A })
  const response = await app.inject({
    method: 'DELETE',
    url: '/api/v1/identity/auth/session',
    headers: {
      cookie: `nessie_refresh=original; nessie_refresh_${SLOT}=${SLOT_TOKEN}`,
      'x-nessie-account-slot': SLOT,
    },
  })
  assert.equal(response.statusCode, 204)
  // The slot's own cookie, not the original one beside it.
  assert.deepEqual(revokedRawTokens, [SLOT_TOKEN])
  assert.equal(clearsSlot(response.headers['set-cookie']), true)
  await app.close()
})

test('a malformed slot header is refused before anything is revoked', async () => {
  for (const slot of ['0123', 'ZZZZZZZZZZZZZZZZ', '0123456789abcdef0', '../nessie_refresh']) {
    const { app, revokedRawTokens } = await buildApp({ [SLOT_TOKEN]: SESSION_A })
    const response = await app.inject({
      method: 'DELETE',
      url: '/api/v1/identity/auth/session',
      headers: { cookie: `nessie_refresh=${SLOT_TOKEN}`, 'x-nessie-account-slot': slot },
    })
    assert.equal(response.statusCode, 400, slot)
    assert.equal(response.json().error.code, 'INVALID_ACCOUNT_SLOT')
    assert.deepEqual(revokedRawTokens, [])
    await app.close()
  }
})
