import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerFinanceBankConnections } from '../src/routes/finance-bank-connections.js'
import type { RouteDeps } from '../src/routes/types.js'
import { BankProviderError, type FinanceBankProvider } from '../src/services/finance-bank/provider.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { ring } from './at-rest-secret-fixture.js'
import { createReceiptCategoryFixture } from './finance-cash-receipt-category.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const path = '/api/v1/finance/bank-connections'

test('human Finance settings scope consent, keep tokens private and never post bank activity', { skip: !financeNamespaceDbAvailable }, async () => {
  const fixture = await createReceiptCategoryFixture()
  const server = Fastify()
  const { db, state, actors } = fixture
  const userId = actors.writer.actor.actorId
  const teamId = fixture.team.id
  const applicant = 'https://webform-sandbox.finapi.io/wf/' + randomUUID()
  const exchangeStarted = Promise.withResolvers<void>()
  const releaseExchange = Promise.withResolvers<void>()
  const refreshStarted = Promise.withResolvers<void>()
  const releaseRefresh = Promise.withResolvers<void>()
  let refreshMode: 'normal' | 'hold' | 'revoked' = 'normal'
  let exchanges = 0
  let calls = 0
  let removed = 0
  let withdraw = false
  const provider: FinanceBankProvider = {
    id: 'finapi', environment: 'sandbox',
    async directory() { return { countries: ['CZ'], banks: [], hasMore: false } },
    async start(input) {
      assert.equal(input.bankId, '42')
      assert.equal(input.teamId, teamId)
      assert.equal(input.actorId, userId)
      const back = new URL(input.returnUrl)
      assert.match(back.pathname, /\/admin\/finance$/)
      assert.deepEqual([...back.searchParams.keys()], ['bankReturn'], 'a team without businesses names none')
      calls++
      return { link_token: 'private-link', hosted_link_url: applicant, expiration: new Date(Date.now() + 1800000).toISOString() }
    },
    async result(link) {
      assert.equal(link, 'private-link')
      return { item: { public_token: 'one-time', institution: { name: 'Test Bank' } }, exited: false }
    },
    async exchange(proof) {
      assert.equal(proof, 'one-time')
      exchanges++
      exchangeStarted.resolve()
      await releaseExchange.promise
      if (withdraw) await db.teamMember.deleteMany({ where: { teamId, userId } })
      return { access_token: 'private-bank-credential' }
    },
    async snapshot(token) {
      assert.equal(token, 'private-bank-credential')
      if (refreshMode === 'revoked') throw new BankProviderError('reconnect')
      if (refreshMode === 'hold') { refreshStarted.resolve(); await releaseRefresh.promise }
      return { transactionsReady: true, transactions: [], accounts: [{ name: 'GBP', mask: '1234', current: '83.91', currency: 'GBP' }] }
    },
    async disconnect(token) { assert.equal(token, 'private-bank-credential'); removed++ },
  }
  const deps = { prisma: db, requireActorContext: () => state.actor, requireUserActor: () => true,
    config: { mode: 'local' }, allowedCorsOrigins: new Set(['https://nessie.test']), encryptionKeyRing: ring,
    parseHeaderValue: (v: unknown) => typeof v === 'string' ? v : null, isJsonContentType: () => true } as unknown as RouteDeps
  registerFinanceBankConnections(server, deps, { finapi: provider, plaid: { ...provider, id: 'plaid' } })
  const read = () => server.inject({ url: path })
  const post = (suffix: string, payload: object = {}) => server.inject({ method: 'POST', url: path + suffix,
    headers: { origin: 'https://nessie.test', 'content-type': 'application/json' }, payload })
  const id = randomUUID()
  try {
    assert.deepEqual((await read()).json().data.providers.map((p: { id: string }) => p.id), ['finapi'])
    for (const disabled of ['plaid', 'saltedge']) assert.equal((await post('', { id, provider: disabled, bankId: '42' })).statusCode, 400)
    assert.equal((await post('', { id, provider: 'finapi' })).statusCode, 400)
    const directory = () => server.inject({ url: path + '/directory' })
    assert.deepEqual((await directory()).json().data.countries, ['CZ'])
    const first = await post('', { id, provider: 'finapi', bankId: '42' })
    assert.equal(first.statusCode, 200, first.body)
    assert.deepEqual(first.json().data, { id, url: applicant })
    assert.equal((await post('', { id, provider: 'finapi', bankId: '43' })).statusCode, 409)
    const retry = await post('', { id, provider: 'finapi' })
    assert.deepEqual(retry.json(), first.json())
    assert.equal(calls, 1)
    state.actor = actors.sibling
    assert.deepEqual((await read()).json().data.connections, [])
    assert.equal((await post('/' + id + '/finish')).statusCode, 404)
    state.actor = actors.reader
    assert.equal((await directory()).statusCode, 403)
    assert.deepEqual((await read()).json().data.connections, [])
    assert.equal((await post('/' + id + '/finish')).statusCode, 403)
    state.actor = actors.writer
    assert.equal((await post('/' + id + '/finish', { public_token: 'untrusted' })).statusCode, 400)
    const firstFinish = Promise.resolve(post('/' + id + '/finish'))
    try {
      await Promise.race([exchangeStarted.promise, firstFinish.then(r => assert.fail(r.body))])
      assert.equal((await post('/' + id + '/finish')).json().data.status, 'pending')
    } finally { releaseExchange.resolve() }
    assert.equal((await firstFinish).json().data.status, 'connected')
    assert.equal((await post('/' + id + '/finish')).json().data.status, 'connected')
    assert.equal(exchanges, 1)
    refreshMode = 'hold'
    const firstRefresh = Promise.resolve(post('/' + id + '/refresh'))
    try {
      await Promise.race([refreshStarted.promise, firstRefresh.then(r => assert.fail(r.body))])
      refreshMode = 'revoked'
      assert.equal((await post('/' + id + '/refresh')).statusCode, 503)
    } finally { releaseRefresh.resolve() }
    assert.equal((await firstRefresh).statusCode, 409)
    const hidden = (await read()).json().data.connections[0]
    assert.equal(hidden.snapshot, null)
    assert.equal(hidden.refreshedAt, null)
    refreshMode = 'normal'
    assert.equal((await post('/' + id + '/refresh')).statusCode, 200)
    const saved = await db.financeBankConnection.findUniqueOrThrow({ where: { id } })
    assert.ok(saved.credential && !saved.credential.includes('private-bank-credential'))
    state.actor = actors.reader
    const list = await read()
    assert.equal(list.headers['cache-control'], 'private, no-store')
    assert.equal(list.json().data.connections[0].snapshot.accounts[0].current, '83.91')
    assert.doesNotMatch(list.body, /private-link|private-bank-credential|one-time|hosted_link_url|credential/)
    assert.equal((await post('/' + id + '/disconnect')).statusCode, 403)
    state.actor = actors.writer
    await createPolicyRule(db, { organizationId: fixture.org.id, scope: 'team', scopeId: teamId,
      action: 'revoke', resourceType: 'finance_cash', effect: 'allow', createdBy: userId, bindings: [{ actorType: 'user', actorId: userId }] })
    assert.equal((await post('/' + id + '/disconnect')).json().data.status, 'disconnected')
    assert.equal((await post('/' + id + '/disconnect')).statusCode, 200)
    assert.equal(removed, 1)
    assert.equal(await db.financeCashEntry.count({ where: { bookId: saved.bookId } }), 0)
    const next = randomUUID()
    assert.equal((await post('', { id: next, provider: 'finapi', bankId: '42' })).statusCode, 200)
    withdraw = true
    const stale = await post('/' + next + '/finish')
    assert.notEqual(stale.statusCode, 200)
    const revoked = await db.financeBankConnection.findUniqueOrThrow({ where: { id: next } })
    assert.equal(revoked.status, 'disconnected')
    assert.equal(revoked.credential, null)
    assert.equal(revoked.snapshot, null)
    assert.equal(removed, 2)
  } finally { await server.close(); await fixture.close() }
})
