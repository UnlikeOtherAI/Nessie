import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerFinanceClientRoutes } from '../src/routes/finance-clients.js'
import type { createFinanceClientService } from '../src/services/finance-clients/service.js'
import { FinanceClientError } from '../src/services/finance-clients/errors.js'
import type { RouteDeps } from '../src/routes/types.js'

const id = '00000000-0000-4000-8000-000000000001'
const query = { role: 'business', authorityBindingId: id, nativeObjectId: id }
const path = '/api/finance/clients/create-admission?' + new URLSearchParams(query).toString()
const result = { binding: { organizationId: id, teamId: id, provider: 'deepcrm', authorityBindingId: id,
  authorityId: id, namespaceId: id }, principalId: id, role: 'business', nativeObjectId: id,
  objectType: 'company', schemaVersion: 'fingerprint', nativeSchemaVersion: 1, create: 'allowed',
  observedAt: '2026-11-08T12:00:00.000Z', provenance: { source: 'deepcrm', authorityVersion: 'authority-1',
  catalogSchemaVersion: '1', observedAt: '2026-11-08T12:00:01.000Z', visibility: 'current_viewer',
  financialRecords: 'unavailable' } }

test('HTTP admission keeps strict input, original-human pilot guards and no-store delivery', async t => {
  const app = Fastify()
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'admission-route' } })
  let human = true, pilot = true, latePilotLoss = false, failure = false, calls = 0
  const service = { createAdmission: async (actual: unknown, input: unknown) => {
    assert.equal(actual, actor); assert.deepEqual(input, query); calls++
    if (latePilotLoss) pilot = false
    if (failure) throw new FinanceClientError(409, 'unsupported', 'FINANCE_CLIENT_CREATE_ADMISSION_UNSUPPORTED')
    return result
  } } as unknown as ReturnType<typeof createFinanceClientService>
  registerFinanceClientRoutes(app, { requireActorContext: () => actor,
    requireUserActor: (_actor: unknown, reply: { code: (code: number) => { send: (body: unknown) => void } }) => {
      if (human) return true
      reply.code(403).send({ error: { code: 'HUMAN_REQUIRED' } }); return false
    },
    requireSuperAdmin: async (_actor: unknown,
      reply: { code: (code: number) => { send: (body: unknown) => void } }) => {
      if (pilot) return true
      reply.code(403).send({ error: { code: 'FORBIDDEN' } }); return false
    } } as unknown as RouteDeps, service)
  t.after(() => app.close())
  const response = await app.inject({ url: path })
  assert.equal(response.statusCode, 200); assert.deepEqual(response.json().data, result)
  assert.equal(response.headers['cache-control'], 'private, no-store')
  for (const extra of ['&teamId=' + id, '&organizationId=' + id, '&principalId=' + id, '&canConfigure=true'])
    assert.equal((await app.inject({ url: path + extra })).statusCode, 400)
  assert.equal((await app.inject({ url: '/api/finance/clients/create-admission?role=business' })).statusCode, 400)
  assert.equal(calls, 1)
  human = false
  assert.equal((await app.inject({ url: path })).statusCode, 403)
  human = true; pilot = false
  assert.equal((await app.inject({ url: path })).statusCode, 403)
  assert.equal(calls, 1)
  pilot = true; failure = true
  const unsupported = await app.inject({ url: path })
  assert.equal(unsupported.statusCode, 409)
  assert.deepEqual(unsupported.json().error.details, { state: 'unsupported' })
  failure = false; latePilotLoss = true
  const retired = await app.inject({ url: path })
  assert.equal(retired.statusCode, 403); assert.equal(retired.body.includes('"create"'), false)
  assert.equal((await app.inject({ method: 'POST', url: '/api/finance/clients/create-admission',
    payload: { values: { name: 'No write' } } })).statusCode, 404)
})
