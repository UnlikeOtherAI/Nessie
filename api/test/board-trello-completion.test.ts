import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { registerBoardSourceAdapter } from '@nessie/board-sources'
import { registerBoardSourceConnectionRoutes } from '../src/routes/board-sources/connections.js'
import { createOAuthState } from '../src/routes/board-sources/oauth-state.js'
import { sendApiError } from '../src/lib/api.js'
import { getAuthorizationToken } from '../src/services/request-admission.js'
import type { RouteDeps } from '../src/routes/types.js'
import { cleanupWaitingCard, seedWaitingCard } from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('Trello completion requires bearer admission and the right actor before consuming its attempt', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma)
  const app = Fastify()
  t.after(async () => { await app.close(); await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  let exchanges = 0
  registerBoardSourceAdapter('trello', () => ({ auth: { oauth: {
    exchange: async () => {
      exchanges += 1
      return { externalAccountId: 'synthetic-account', externalTenantId: 'synthetic-tenant',
        grantedScopes: ['read'], credential: { accessToken: 'synthetic-provider-token', scopes: ['read'] } }
    },
  } } }) as never)
  registerBoardSourceConnectionRoutes(app, { prisma,
    config: { mode: 'local', api: {} }, encryptionKeyRing: {
      activeVersion: 'ci-test', keys: { 'ci-test': 'ci-test-dedicated-encryption-root-material' },
    }, requireUserActor: () => true, requireActorContext: (request, reply) => {
      const token = getAuthorizationToken(request)
      if (!token) { sendApiError(reply, 401, 'AUTH_REQUIRED', 'Missing bearer'); return null }
      return token === 'synthetic-owner' ? seed.actorContext : {
        ...seed.actorContext, actor: { ...seed.actorContext.actor, actorId: randomUUID() },
      }
    },
  } as unknown as RouteDeps)
  const state = await createOAuthState(prisma, { organizationId: seed.organization.id,
    userId: seed.user.id, provider: 'trello', payload: {} })
  const complete = (authorization?: string) => app.inject({ method: 'POST',
    url: '/api/board-sources/connections/trello/complete',
    headers: authorization ? { authorization } : { cookie: 'fixture=does-not-authorize' },
    payload: { state, token: 'synthetic-provider-token' } })
  assert.equal((await complete()).statusCode, 401)
  assert.equal((await complete('Bearer synthetic-other')).statusCode, 400)
  assert.equal(await prisma.boardSourceOAuthState.count({ where: { token: state } }), 1)
  const accepted = await complete('Bearer synthetic-owner')
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.equal(exchanges, 1)
  assert.ok(!accepted.body.includes('synthetic-provider-token'))
  assert.equal(await prisma.boardSourceOAuthState.count({ where: { token: state } }), 0)
  assert.equal((await complete('Bearer synthetic-owner')).statusCode, 400)
  assert.equal(exchanges, 1)
})
