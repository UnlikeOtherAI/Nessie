import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, EffectivePolicySchema } from '@nessie/schemas'
import { registerPolicyRoutes } from '../src/routes/policy.js'
import type { RouteDeps } from '../src/routes/types.js'

const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: 'human', roles: ['member'] },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000001',
    teamId: '00000000-0000-4000-8000-000000000002' }, actionContext: { requestId: 'discovery-route' } })

test('the actual effective-policy route publishes native supported pairs and truthful policy sources', async t => {
  const app = Fastify(); t.after(() => app.close())
  const prisma = { $queryRaw: async () => [{ id: 'conditional-grant', resourceType: 'finance_settlement', action: 'link',
    scope: 'team', scopeId: actor.tenant.teamId, actorType: 'user', actorId: actor.actor.actorId,
    effect: 'allow', priority: 100, conditions: { requiresApproval: true } }] } as unknown as PrismaClient
  registerPolicyRoutes(app, { prisma, requireActorContext: () => actor } as unknown as RouteDeps)
  const response = await app.inject({ method: 'GET', url: '/api/v1/workflows/policy/effective' })
  assert.equal(response.statusCode, 200)
  const data = EffectivePolicySchema.parse(response.json().data)
  const native = data.decisions.filter(d => ['finance_issuer', 'finance_invoice', 'finance_credit',
    'finance_settlement', 'finance_forecast', 'finance_cash'].includes(d.resourceType))
  assert.equal(native.length, 19)
  assert.deepEqual(native.filter(d => d.action === 'edit').map(d => d.resourceType), ['finance_invoice', 'finance_cash'])
  assert.deepEqual(native.filter(d => d.action === 'link').map(d => d.resourceType), ['finance_settlement', 'finance_cash'])
  const link = native.find(d => d.resourceType === 'finance_settlement' && d.action === 'link')!
  assert.equal(link.decision.allowed, false)
  assert.equal(link.decision.requiresApproval, true)
  assert.equal(link.decision.reasonCode, 'APPROVAL_REQUIRED')
  assert.equal(link.decision.policyRuleId, 'conditional-grant')
  assert.equal(link.decision.policySource, 'team:' + actor.tenant.teamId + '/allow')
  assert.ok(native.filter(d => d !== link).every(d => !d.decision.allowed
    && d.decision.reasonCode === 'NO_MATCHING_ALLOW'))
})

test('effective-policy discovery returns the existing authentication refusal without loading native rules', async t => {
  const app = Fastify(); t.after(() => app.close())
  const prisma = { $queryRaw: async () => { throw Error('No policy discovery without an authenticated actor') } } as unknown as PrismaClient
  registerPolicyRoutes(app, { prisma, requireActorContext: (_request, reply) => {
    reply.code(401).send({ error: { code: 'UNAUTHORIZED' } }); return null
  } } as RouteDeps)
  const response = await app.inject({ method: 'GET', url: '/api/v1/workflows/policy/effective' })
  assert.equal(response.statusCode, 401)
  assert.equal(response.json().error.code, 'UNAUTHORIZED')
})
