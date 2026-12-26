import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerFinanceNativeRoutes } from '../src/routes/finance-native.js'
import { FinanceNativeAccessError } from '../src/services/finance-native-access.js'
import { FinanceNativeCoreError, FinanceNativeRulesError } from '../src/services/finance-native-core/index.js'
import { FinanceNativeReadError } from '../src/services/finance-native-read/index.js'
import { sendFinanceNativeTransportError } from '../src/routes/finance-native-boundary.js'
import type { RouteDeps } from '../src/routes/types.js'

const id = '00000000-0000-4000-8000-000000000001'
const claims = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'native-transport' } })
const noIo = new Proxy({}, { get: () => { throw Error('private SQL and source data must not be read') } }) as PrismaClient
const dependencies = (actor = claims) => ({ prisma: noIo, requireActorContext: () => actor,
  requireUserActor: () => true, allowedCorsOrigins: new Set(['https://nessie.test']),
  config: { mode: 'local' }, parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
  isJsonContentType: () => true }) as unknown as RouteDeps

test('cold public claims cannot enter any native family, even copied owner claims', async t => {
  const app = Fastify(); t.after(() => app.close()); registerFinanceNativeRoutes(app, dependencies())
  for (const path of ['/context', '/issuer?ledgerId=' + id, '/series/' + id + '?ledgerId=' + id,
    '/invoices/' + id + '?ledgerId=' + id, '/credits/' + id + '?ledgerId=' + id,
    '/preparations?ledgerId=' + id + '&kind=invoice', '/preparations/' + id + '?ledgerId=' + id + '&kind=credit',
    '/drafts/' + id + '/revision?ledgerId=' + id, '/artifacts/download?ledgerId=' + id,
    '/settlements/' + id + '?ledgerId=' + id, '/operations/' + id + '?ledgerId=' + id + '&action=invoice.issue']) {
    const response = await app.inject({ method: 'GET', url: '/api/v1/finance/native' + path })
    assert.equal(response.statusCode, 403, path)
    assert.equal(response.json().error.code, 'FINANCE_NATIVE_AUTHORITY_DENIED')
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.doesNotMatch(response.body, /SQL|source data|owner/)
  }
})

test('service, agent and delegated user claims never become ordinary browser authority', async t => {
  for (const candidate of [{ ...claims, actor: { actorType: 'service', actorId: id } },
    { ...claims, actor: { actorType: 'agent', actorId: id } },
    { ...claims, actionContext: { ...claims.actionContext, agentId: id } },
    { ...claims, actionContext: { ...claims.actionContext, toolId: 'native_invoice_issue' } }]) {
    const app = Fastify(); t.after(() => app.close())
    registerFinanceNativeRoutes(app, dependencies(candidate as typeof claims))
    const response = await app.inject({ method: 'GET', url: '/api/v1/finance/native/context' })
    assert.equal(response.statusCode, 404); assert.equal(response.json().error.code, 'FINANCE_NATIVE_SCOPE_NOT_FOUND')
  }
})

test('missing session and cross-origin JSON requests stop before native service calls', async t => {
  const app = Fastify(); t.after(() => app.close())
  registerFinanceNativeRoutes(app, { ...dependencies(), requireActorContext: (_request, reply) => {
    reply.code(401).send({ error: { code: 'UNAUTHORIZED' } }); return null
  } } as RouteDeps)
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/finance/native/context' })).statusCode, 401)
  const signed = Fastify(); t.after(() => signed.close()); registerFinanceNativeRoutes(signed, dependencies())
  for (const path of ['/issuer', '/invoices', '/credits', '/settlements', '/allocations',
    '/allocations/reverse', '/refunds', '/associations', '/events/query']) {
    const response = await signed.inject({ method: path === '/issuer' ? 'PUT' : 'POST',
      url: '/api/v1/finance/native' + path, headers: { origin: 'https://foreign.invalid' }, payload: { key: id } })
    assert.equal(response.statusCode, 403); assert.equal(response.json().error.code, 'ORIGIN_FORBIDDEN')
  }
})

test('typed failures preserve structural distinctions without internal causes or commercial diagnostics', async t => {
  const app = Fastify(); t.after(() => app.close())
  const errors = [new FinanceNativeCoreError('operation_collision', Error('secret commercial facts')),
    new FinanceNativeCoreError('transaction_failed', Error('private SQL connection')),
    new FinanceNativeAccessError('approval_required'), new FinanceNativeReadError('invalid_cursor'),
    Error('private provider and customer data')]
  errors.forEach((error, index) => app.get('/error/' + index, (_request, reply) =>
    sendFinanceNativeTransportError(reply, error)))
  for (const [index, expected] of [[0, 409], [1, 503], [2, 403], [3, 400], [4, 503]]) {
    const response = await app.inject('/error/' + index)
    assert.equal(response.statusCode, expected)
    assert.doesNotMatch(response.body, /secret|commercial facts|private|SQL|provider|customer data/)
  }
})

test('a refused rule date tells the screen which dates the issuer’s rule set covers', async t => {
  const app = Fastify(); t.after(() => app.close())
  const details = { reason: 'later_rules' as const, effectiveFrom: '2026-01-01', effectiveThrough: '2026-12-31' }
  app.get('/error', (_request, reply) => sendFinanceNativeTransportError(reply, new FinanceNativeRulesError(details)))
  const { error } = (await app.inject('/error')).json()
  assert.equal(error.code, 'FINANCE_NATIVE_RULES_REFUSED')
  assert.deepEqual(error.details, details)
})
