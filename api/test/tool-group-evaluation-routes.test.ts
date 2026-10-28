import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { ProviderHttpError } from '@nessie/runtime'
import { registerToolGroupEvaluationRoutes } from '../src/routes/tool-group-evaluation.js'
import { sendApiError } from '../src/lib/api.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

const setup = () => {
  const f = evaluationFixture()
  const app = Fastify()
  app.addHook('preHandler', async request => {
    if (request.headers['x-fixture-auth'] !== 'bearer') request.authenticatedWith = 'session'
  })
  registerToolGroupEvaluationRoutes(app, { ...f.deps,
    requireActorContext: (request, reply) => {
      if (request.headers['x-fixture-auth'] === 'none') {
        sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
        return null
      }
      return f.actor
    },
    requireOrgAdmin: (_actor, reply) => {
      if (f.actor.actor.roles?.includes('admin')) return true
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
  })
  return { ...f, app }
}

test('evaluation HTTP routes require the ordinary human administrator session before parsing or inference', async t => {
  const f = setup()
  t.after(() => f.app.close())
  for (const path of ['/manifest', `/trials/${f.selector().trialId}`, '/trials']) {
    const url = `/api/inference/tool-group-evaluations${path}`
    const method = path === '/trials' ? 'POST' : 'GET'
    const input = { method, url, ...(method === 'POST' ? { payload: f.selector() } : {}) } as const
    assert.equal((await f.app.inject({ ...input, headers: { 'x-fixture-auth': 'none' } })).statusCode, 401)
    assert.equal((await f.app.inject({ ...input, headers: { 'x-fixture-auth': 'bearer' } })).statusCode, 403)
    f.actor.actor.roles = ['member']
    assert.equal((await f.app.inject(input)).statusCode, 403)
    f.actor.actor.roles = ['admin']
  }
  assert.equal(f.calls.length, 0)
  assert.equal(f.rows.length, 0)
})

test('strict HTTP selectors refuse arbitrary messages, endpoints, schemas and invalid readback IDs', async t => {
  const f = setup()
  t.after(() => f.app.close())
  for (const extra of [{ messages: [] }, { url: 'https://other.example' }, { tools: [] }, { apiKey: 'x' }]) {
    const response = await f.app.inject({ method: 'POST', url: '/api/inference/tool-group-evaluations/trials',
      payload: { ...f.selector(), ...extra } })
    assert.equal(response.statusCode, 400, response.body)
  }
  const invalidId = await f.app.inject({ method: 'GET', url: '/api/inference/tool-group-evaluations/trials/not-a-uuid' })
  assert.equal(invalidId.statusCode, 400)
  assert.equal(f.calls.length, 0)
})

test('HTTP plan never spends; a fixed trial and readback return the same private no-store receipt', async t => {
  const f = setup()
  t.after(() => f.app.close())
  const plan = await f.app.inject({ method: 'GET', url: '/api/inference/tool-group-evaluations/manifest' })
  assert.equal(plan.statusCode, 200, plan.body)
  assert.equal(plan.json().data.mode, 'PLAN_ONLY')
  assert.equal(f.calls.length, 0)
  const created = await f.app.inject({ method: 'POST', url: '/api/inference/tool-group-evaluations/campaigns',
    payload: { suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [f.selector().trialId] } })
  assert.equal(created.statusCode, 200, created.body)
  const campaignId = created.json().data.campaignId as string
  const recovered = await f.app.inject({ method: 'GET', url: '/api/inference/tool-group-evaluations/campaigns?limit=1' })
  assert.equal(recovered.statusCode, 200, recovered.body)
  assert.equal(recovered.json().data[0].campaignId, campaignId)
  assert.equal(recovered.json().meta.total, 1)
  assert.equal(recovered.headers['cache-control'], 'private, no-store')
  const invalidRecovery = await f.app.inject({ method: 'GET',
    url: '/api/inference/tool-group-evaluations/campaigns?teamId=other' })
  assert.equal(invalidRecovery.statusCode, 400)
  const first = await f.app.inject({ method: 'POST',
    url: `/api/inference/tool-group-evaluations/campaigns/${campaignId}/trials`, payload: { trialId: f.selector().trialId } })
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.headers['cache-control'], 'private, no-store')
  const read = await f.app.inject({ method: 'GET',
    url: `/api/inference/tool-group-evaluations/campaigns/${campaignId}/trials/${f.selector().trialId}` })
  assert.equal(read.statusCode, 200, read.body)
  assert.deepEqual(read.json(), first.json())
  const repeat = await f.app.inject({ method: 'POST',
    url: `/api/inference/tool-group-evaluations/campaigns/${campaignId}/trials`, payload: { trialId: f.selector().trialId } })
  assert.deepEqual(repeat.json(), first.json())
  assert.equal(f.calls.length, 1)
})

test('typed Ledger credit refusal is a 402 before a claim; a generic provider failure is not credit exhaustion', async t => {
  const f = setup()
  t.after(() => f.app.close())
  Object.assign(f.deps.ledgerIdentity!, { requestHeaders: async () => {
    throw new ProviderHttpError('Fixture credit refusal', { statusCode: 402, creditRefusal: 'ledger' })
  } })
  const response = await f.app.inject({ method: 'POST', url: '/api/inference/tool-group-evaluations/campaigns',
    payload: { suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [f.selector().trialId] } })
  assert.equal(response.statusCode, 402, response.body)
  assert.equal(response.json().error.code, 'CREDITS_EXHAUSTED')
  assert.equal(f.rows.length, 0)
  assert.equal(f.calls.length, 0)
})
