import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import cookie from '@fastify/cookie'
import type { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import { issueSessionToken } from '../src/auth/session.js'
import { registerAuthLogoutRoute } from '../src/routes/auth-logout.js'
import { createAuthSessionRevocationChecker } from '../src/services/auth-session-registry.js'

/** Local bookkeeping only; native original-source refusals are proved in the PostgreSQL profiles. */

const AUTH_SECRET = 'revocation-cache-test-secret'
const USER_ID = randomUUID()
const SESSION_ID = randomUUID()

const bearerFor = (sessionId: string): string => issueSessionToken({
  org: randomUUID(),
  proj: randomUUID(),
  providerId: 'local-bootstrap',
  providerType: 'local-bootstrap',
  roles: ['owner'],
  sub: USER_ID,
  team: randomUUID(),
  sg: '0',
  tv: 1,
}, AUTH_SECRET, 3600, sessionId).token

/**
 * The shared `auth_sessions` table both replicas read. `revokedAt` starts null
 * so each replica can warm its cache with an "alive" verdict first — which is
 * exactly the state the bug leaves in place for the rest of the TTL.
 */
const makeRegistryPrisma = (revoked: { at: Date | null }) => ({
  authSession: {
    findUnique: async (): Promise<{ revokedAt: Date | null }> => ({ revokedAt: revoked.at }),
  },
} as unknown as PrismaClient)

test('logout invalidates local bookkeeping without an organization-wide session broadcast', async () => {
  const shared = { at: null as Date | null }
  const replicaA = createAuthSessionRevocationChecker(makeRegistryPrisma(shared))
  const replicaB = createAuthSessionRevocationChecker(makeRegistryPrisma(shared))

  const app = Fastify({ logger: false })
  await app.register(cookie)
  registerAuthLogoutRoute(app, {
    authSecret: AUTH_SECRET,
    getAuthorizationToken: (request) => {
      const header = request.headers.authorization
      return typeof header === 'string' ? header.replace(/^Bearer /, '') : null
    },
    invalidateSessionRevocationCache: replicaA.invalidate,
    prisma: {} as PrismaClient,
  }, {
    clearPresence: async () => undefined,
    revokeByRefreshToken: async () => null,
    revokeSession: async (_prisma: PrismaClient, _userId: string, sessionId: string) => {
      // The durable write logout performs, mirrored onto the shared row.
      shared.at = sessionId === SESSION_ID ? new Date() : null
      return 1
    },
  })
  await app.ready()

  // Both replicas served a request on this session moments before the logout,
  // so both hold a warm "not revoked" entry.
  assert.equal(await replicaA(SESSION_ID), false)
  assert.equal(await replicaB(SESSION_ID), false)

  const response = await app.inject({
    method: 'DELETE',
    url: '/api/auth/session',
    headers: { authorization: `Bearer ${bearerFor(SESSION_ID)}` },
  })
  assert.equal(response.statusCode, 204)

  assert.equal(await replicaA(SESSION_ID), true)
  // A stale legacy cache remains possible. It cannot authorize the independent
  // native source, and it is never transported as a cross-Team control message.
  assert.equal(await replicaB(SESSION_ID), false)
  await app.close()
})
