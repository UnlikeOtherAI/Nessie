import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, createUoaHumanAdmission } from '@nessie/runtime'
import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'

test('a local HTTP request carries usable authority and a later deactivation wins', async t => {
  const id = '00000000-0000-4000-8000-000000000001'
  const secret = 'synthetic-local-admission-secret'
  let active = true
  const prisma = {
    user: { findUnique: async () => ({ id, tokenVersion: 0, uoaSub: null }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: {
      findUnique: async () => ({ role: 'owner', deactivatedAt: active ? null : new Date() }),
      findFirst: async () => active ? { id } : null,
    },
    refreshToken: { findFirst: async () => ({ id: 'active-local-session' }) },
  } as unknown as PrismaClient
  const humanAuthority = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const admit = createRequestAdmission({ authSecret: secret, getAuthorizationToken, prisma,
    isSessionRevokedById: async () => false, humanAuthority })
  const token = (await issueSessionToken({ sub: id, org: id, proj: id, team: id,
    roles: ['owner'], providerType: 'local-bootstrap', providerId: 'local-bootstrap', tv: 0 }, secret, 60)).token
  const app = Fastify()
  t.after(() => app.close())
  app.get('/authority', async (request, reply) => {
    const state = await admit(request, reply)
    if (!state) return reply
    assert.equal((await consumeActorHumanAuthority(prisma, state.actorContext)).status, 'allowed')
    active = false
    assert.equal((await consumeActorHumanAuthority(prisma, state.actorContext)).status, 'denied')
    return { verified: true }
  })
  const headers = { authorization: `Bearer ${token}` }
  const accepted = await app.inject({ url: '/authority', headers })
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.deepEqual(accepted.json(), { verified: true })
  assert.equal((await app.inject({ url: '/authority', headers })).statusCode, 403)
})
