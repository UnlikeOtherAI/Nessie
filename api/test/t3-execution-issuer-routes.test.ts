import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../src/routes/types.js'
import { registerT3ExecutionIssuerRoutes } from '../src/routes/executor-t3-execution-issuers.js'

const path = '/api/v1/executors/t3/execution/issuer-enrollments'
const id = 'a'.repeat(64)
const actorId = '11111111-1111-4111-8111-111111111111'
const human = { actor: { actorType: 'user', actorId }, tenant: { organizationId: actorId, teamId: actorId },
  actionContext: {} } as AuthorizedActionContext

// Negative HTTP boundary only. No successful UOA proof or enrollment service
// can be supplied through this fixture; accepted enrollment needs real producers.
function fixture(actor: AuthorizedActionContext | null) {
  const app = Fastify({ logger: false })
  registerT3ExecutionIssuerRoutes(app, {
    requireActorContext: (_request, reply) => {
      if (!actor) reply.code(401).send({ error: 'authentication_required' })
      return actor
    },
    requireUserActor: (current, reply) => {
      if (current.actor.actorType === 'user') return true
      reply.code(403).send({ error: 'user_required' })
      return false
    },
  } as Pick<RouteDeps, 'requireActorContext' | 'requireUserActor'> as RouteDeps)
  return app
}

test('execution issuer enrollment requires authenticated human ingress on every route', async t => {
  for (const [actor, status] of [[null, 401],
    [{ ...human, actor: { actorType: 'agent', actorId } }, 403]] as const) {
    const app = fixture(actor as AuthorizedActionContext | null)
    t.after(() => app.close())
    for (const [method, suffix] of [['POST', ''], ['GET', `/${id}`], ['DELETE', `/${id}`],
      ['POST', `/${id}/verification`], ['POST', `/${id}/approve`]] as const) {
      const response = await app.inject({ method, url: path + suffix })
      assert.equal(response.statusCode, status, response.body)
      assert.match(response.headers['cache-control'] ?? '', /no-store/u)
    }
    for (const resource of ['issuer-offers', 'issuer-enrollments']) {
      const response = await app.inject({ method: 'GET',
        url: `/api/v1/executors/t3/execution/${resource}?executorId=${actorId}` })
      assert.equal(response.statusCode, status, response.body)
      assert.match(response.headers['cache-control'] ?? '', /no-store/u)
    }
  }
})

test('human enrollment refuses supplied identity, key and local approval assertions', async t => {
  const app = fixture(human)
  t.after(() => app.close())
  for (const resource of ['issuer-offers', 'issuer-enrollments']) {
    for (const query of ['', '?executorId=invalid', `?executorId=${actorId}&actor=${actorId}`]) {
      const response = await app.inject({ method: 'GET', url: `/api/v1/executors/t3/execution/${resource}${query}` })
      assert.equal(response.statusCode, 400, response.body)
    }
  }
  for (const field of ['actor', 'descriptor', 'publicKey', 'approved', 'localApproval', 'executorId']) {
    const response = await app.inject({ method: 'POST', url: path,
      payload: { offerId: id, requestId: actorId, [field]: 'caller-assertion' } })
    assert.equal(response.statusCode, 400, response.body)
  }
  for (const action of ['verification', 'approve']) {
    const response = await app.inject({ method: 'POST', url: `${path}/${id}/${action}`,
      payload: { keyId: id, ssoVerification: 'not-an-assurance' } })
    assert.equal(response.statusCode, 403, response.body)
  }
})
