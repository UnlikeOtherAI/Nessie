import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { requireSuperAdmin } from '../src/lib/super-admin.js'
import { sendApiError } from '../src/lib/api.js'
import { registerPolicyRoutes } from '../src/routes/policy.js'
import { registerAuthDebugLoginRoutes } from '../src/routes/auth-debug-login.js'
import type { RouteDeps } from '../src/routes/types.js'

test('platform route reads and actions reject organisation roles, agents, missing flags and live revocation', async () => {
  const app = Fastify()
  let flag: boolean | null = false
  let actor: AuthorizedActionContext | null = {
    actor: { actorId: 'super-user-test-person', actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: parseOrganizationId('33333333-3333-4333-8333-333333333333'),
      teamId: parseTeamId('33333333-3333-4333-8333-333333333334') },
    actionContext: { requestId: 'super-user-routes' },
  }
  const prisma = {
    user: { findUnique: async () => flag === null ? null : { superAdmin: flag } },
  } as unknown as PrismaClient
  const deps = {
    prisma,
    requireActorContext: (_request, reply) => {
      if (!actor) sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return actor
    },
    requireSuperAdmin: (context, reply) => requireSuperAdmin(prisma, context, reply),
  } as RouteDeps
  registerPolicyRoutes(app, deps)
  registerAuthDebugLoginRoutes(app, deps, async () => { throw new Error('Must not issue a cookie') })
  app.get('/platform-guard-probe', async (_request, reply) => {
    const context = deps.requireActorContext(_request, reply)
    if (!context || !await deps.requireSuperAdmin(context, reply)) return reply
    return { allowed: true }
  })
  const urls = [
    { method: 'GET', url: '/api/v1/workflows/policy/rules' },
    { method: 'GET', url: '/api/v1/workflows/policy/rules?scope=organization' },
    { method: 'POST', url: '/api/v1/workflows/policy/rules', payload: {} },
    { method: 'PUT', url: '/api/v1/workflows/policy/rules/rule', payload: {} },
    { method: 'DELETE', url: '/api/v1/workflows/policy/rules/rule' },
    { method: 'POST', url: '/api/v1/workflows/policy/rules/rule/bindings', payload: {} },
    { method: 'DELETE', url: '/api/v1/workflows/policy/rules/rule/bindings/binding' },
    { method: 'POST', url: '/api/auth/debug-login/admin-issue', payload: {} },
  ] as const
  try {
    for (const role of ['owner', 'admin', 'member', 'superadmin']) {
      actor = { ...actor!, actor: { actorId: 'super-user-test-person', actorType: 'user', roles: [role] } }
      for (const request of urls) {
        const response = await app.inject(request)
        assert.equal(response.statusCode, 403, `${role} ${request.method} ${request.url}: ${response.body}`)
      }
    }
    flag = true
    assert.equal((await app.inject({ url: '/platform-guard-probe' })).statusCode, 200, 'super-user member is admitted')
    // The same actor is denied immediately after revocation, even with owner claims.
    flag = false
    actor = { ...actor!, actor: { ...actor!.actor, roles: ['owner'] } }
    assert.equal((await app.inject({ url: '/platform-guard-probe' })).statusCode, 403)
    flag = true
    actor = { ...actor!, actor: { ...actor!.actor, actorType: 'agent' } }
    assert.equal((await app.inject({ url: '/platform-guard-probe' })).statusCode, 403)
    actor = { ...actor!, actor: { ...actor!.actor, actorType: 'user' } }
    flag = null
    assert.equal((await app.inject({ url: '/platform-guard-probe' })).statusCode, 403)
    actor = null
    for (const request of urls) assert.equal((await app.inject(request)).statusCode, 401, request.url)
  } finally { await app.close() }
})
