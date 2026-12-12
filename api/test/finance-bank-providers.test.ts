import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import test from 'node:test'
import { FinanceBankHostedUrlSchema } from '@nessie/schemas/finance-bank-connections'
import { createBankProvider } from '../src/services/finance-bank/plaid.js'
import { createSaltEdgeProvider } from '../src/services/finance-bank/saltedge.js'
import { saltEdgeSettings } from '../src/services/finance-bank/saltedge-client.js'
import type { PinnedFetch } from '@nessie/runtime/url-safety'
import type { PrismaClient } from '@prisma/client'

const now = new Date('2026-11-28T12:00:00Z')
const resolveHost = async () => ['93.184.216.34']
const start = { teamId: 'team', actorId: 'user', returnUrl: 'https://nessie.test/admin/finance', email: async () => 'owner@example.org' }

test('Plaid requests UK Transactions and preserves balances and signed transaction amounts', async () => {
  const calls: string[] = []
  const fetcher: PinnedFetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://sandbox.plaid.com')
    assert.equal(init?.redirect, 'manual')
    calls.push(url.pathname)
    const data = JSON.parse(String(init?.body))
    if (url.pathname === '/link/token/create') {
      assert.deepEqual(data.country_codes, ['GB'])
      assert.deepEqual(data.products, ['transactions'])
      assert.equal(data.hosted_link.completion_redirect_uri, start.returnUrl)
      return Response.json({ link_token: 'link', hosted_link_url: 'https://secure.plaid.com/hl/test', expiration: now.toISOString() })
    }
    if (url.pathname === '/accounts/get') return new Response('{"accounts":[{"account_id":"a","name":"GBP","mask":"1234","balances":' +
      '{"current":9999999999999999.99,"iso_currency_code":"GBP","unofficial_currency_code":null}}]}')
    assert.equal(url.pathname, '/transactions/get')
    assert.equal(data.start_date, '2026-10-30')
    assert.equal(data.end_date, '2026-11-28')
    return Response.json({ transactions: [{ account_id: 'a', date: '2026-11-20', name: 'Rent', amount: 12.25, pending: false,
      iso_currency_code: 'GBP', unofficial_currency_code: null }] })
  }
  const provider = createBankProvider({ environment: 'sandbox', clientId: 'id', secret: 'test' }, { fetchImpl: fetcher, resolveHost })
  await provider.start(start)
  const snapshot = await provider.snapshot('item', now)
  assert.equal(snapshot.accounts[0]?.current, '9999999999999999.99')
  assert.equal(snapshot.transactions[0]?.amount, '-12.25')
  assert.deepEqual(calls, ['/link/token/create', '/accounts/get', '/transactions/get'])
})

test('Salt Edge signs AIS requests, accepts all supported countries and binds the exact customer and attempt', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const ids = { customerId: '11', connectionId: '22', accountId: '33' }
  const data = (value: unknown) => Response.json({ data: value, meta: { next_id: null } })
  let nonce = ''
  let remoteRemoved = false
  let requireConsent = false
  const replaceCustomer = { customer_id: '19', id: '999', provider_name: 'Other bank', status: 'active' }
  const connected = { customer_id: ids.customerId, id: ids.connectionId, provider_name: 'Česká banka', status: 'active' }
  const fetcher: PinnedFetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://www.saltedge.com')
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('App-id'), 'app')
    assert.ok(verify('RSA-SHA256', Buffer.from([headers.get('Expires-at'), init?.method, url.href, init?.body ?? ''].join('|')),
      publicKey, Buffer.from(headers.get('Signature')!, 'base64')))
    const body = init?.body ? JSON.parse(String(init.body)).data : null
    const path = url.pathname.slice('/api/v6/'.length)
    const match = { ...connected,
      last_attempt: { custom_fields: { nessie_attempt: nonce }, success_at: now.toISOString() } }
    if (path === 'connections/connect') {
      assert.equal(body.customer_id, ids.customerId)
      assert.deepEqual(body.consent.scopes, ['accounts', 'transactions'])
      assert.deepEqual(body.attempt.fetch_scopes, ['accounts', 'balance', 'transactions'])
      assert.equal(body.attempt.return_to, start.returnUrl)
      assert.equal(body.widget?.allowed_countries, undefined)
      nonce = body.attempt.custom_fields.nessie_attempt
      return data({ customer_id: ids.customerId, connect_url: 'https://www.saltedge.com/connect?token=fake', expires_at: now.toISOString() })
    }
    if (path === 'connections') return data([{ ...match, ...replaceCustomer }, { ...match, last_attempt: { custom_fields: {} } }, ...(requireConsent ? [match] : [])])
    if (path === 'connections/' + ids.connectionId && init?.method === 'DELETE') {
      remoteRemoved = true
      return data({ id: ids.connectionId, removed: true })
    }
    if (path === 'connections/' + ids.connectionId) return data(match)
    assert.equal(url.searchParams.get('connection_id'), ids.connectionId)
    if (path === 'accounts') return data([{ id: ids.accountId, connection_id: ids.connectionId, name: 'Běžný účet', balance: 178.35, currency_code: 'CZK' }])
    assert.equal(path, 'transactions')
    assert.equal(url.searchParams.get('pending'), 'false')
    const transaction = { id: '4', account_id: ids.accountId, made_on: '2026-11-27', amount: -14.75,
      description: 'Tramvaj', currency_code: 'CZK', duplicated: false, status: 'posted' }
    return data([transaction, { ...transaction, id: '5', account_id: '99' }, { ...transaction, id: '1', made_on: '2020-01-01' }])
  }
  const db = { operationReceipt: { findUnique: async () => ({ inputHash: ids.customerId }) } } as unknown as PrismaClient
  const provider = createSaltEdgeProvider({ environment: 'production', appId: 'app', secret: 'test', signingKey: privateKey }, db, { fetchImpl: fetcher, resolveHost })
  const link = await provider.start(start)
  assert.equal((await provider.result(link.link_token)).item, undefined)
  requireConsent = true
  const consent = (await provider.result(link.link_token)).item!
  assert.equal(consent.institution.name, 'Česká banka')
  const proof = (await provider.exchange(consent.public_token)).access_token
  const snap = await provider.snapshot(proof, now)
  assert.equal(snap.accounts[0]?.currency, 'CZK')
  assert.deepEqual(snap.transactions.map(r => r.amount), ['-14.75'])
  await provider.disconnect(proof)
  assert.equal(remoteRemoved, true)
})

test('provider setup rejects unsupported destinations and incomplete production credentials', () => {
  assert.equal(FinanceBankHostedUrlSchema.safeParse('https://example.com/connect?token=x').success, false)
  assert.equal(FinanceBankHostedUrlSchema.safeParse('https://secure.plaid.com.evil.example/hl/test').success, false)
  assert.equal(saltEdgeSettings({ NESSIE_SALTEDGE_ENVIRONMENT: 'production', NESSIE_SALTEDGE_APP_ID: 'app', NESSIE_SALTEDGE_SECRET: 'test' }), null)
})
