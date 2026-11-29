import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PinnedFetch } from '@nessie/runtime/url-safety'

export const bankId = '9223372036854775800'
const accountId = '9007199254740993'
const access = 'https://sandbox.finapi.io'
const form = 'https://webform-sandbox.finapi.io'
export function finApiWire() {
  const users = new Map<string, string>()
  const forms = new Map<string, string>()
  const state = { countries: ['CZ', 'DE'], status: 'IN_PROGRESS', consent: true, exists: true, formOrigin: form,
    wrongForm: false, wrongInstitution: false, wrongBank: false, deleted: 0, withAccounts: true }
  const fail = (status: number, code: string) => Response.json({ errors: [{ code }] }, { status })
  const fetchImpl: PinnedFetch = async (input, init) => {
    const url = new URL(String(input))
    assert.ok([access, form].includes(url.origin))
    assert.equal(init?.redirect, 'manual')
    const method = init?.method
    const headers = new Headers(init?.headers)
    const token = headers.get('Authorization')?.replace('Bearer ', '')
    if (url.pathname === '/api/v2/oauth/token') {
      assert.equal(url.origin, access)
      assert.equal(method, 'POST')
      assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded')
      const body = new URLSearchParams(String(init?.body))
      assert.equal(body.get('client_id'), 'client')
      assert.equal(body.get('client_secret'), 'test')
      if (body.get('grant_type') === 'client_credentials') return Response.json({ access_token: 'client-bearer' })
      const user = body.get('username')!
      assert.equal(body.get('grant_type'), 'password')
      assert.equal(users.get(user), body.get('password'))
      return Response.json({ access_token: user })
    }
    if (url.pathname === '/api/v2/users') {
      assert.equal(url.origin, access)
      assert.equal(method, 'POST')
      assert.equal(token, 'client-bearer')
      const body = JSON.parse(String(init?.body))
      assert.deepEqual(Object.keys(body).sort(), ['id', 'isAutoUpdateEnabled', 'password'])
      assert.equal(body.isAutoUpdateEnabled, true)
      if (users.has(body.id)) return fail(422, 'ENTITY_EXISTS')
      users.set(body.id, body.password)
      return Response.json({ id: body.id }, { status: 201 })
    }
    if (url.pathname === '/api/v2/clientConfiguration') {
      assert.equal(token, 'client-bearer')
      return Response.json({ availableBankGroups: state.countries })
    }
    if (url.pathname === '/api/v2/banks') {
      assert.equal(token, 'client-bearer')
      assert.equal(url.searchParams.get('supportedBankingInterfaces'), 'XS2A')
      const bank = { id: '9223372036854775799', name: 'Test Bank', location: 'CZ', isTestBank: true,
        icon: { url: 'https://example.org/untrusted' }, logo: { url: 'https://cdn.finapi.io/bank.png' },
        interfaces: [{ bankingInterface: 'XS2A', isAisSupported: true }] }
      return Response.json({ banks: [bank, { ...bank, id: '1', interfaces: [] }], paging: { page: 1, pageCount: 2 } })
    }
    assert.ok(token && users.has(token))
    if (url.origin === form) {
      const creating = url.pathname === '/api/webForms/bankConnectionImport'
      const id = creating ? randomUUID() : url.pathname.split('/').at(-1)!
      if (creating) {
        assert.equal(method, 'POST')
        assert.ok(String(init?.body).includes('"id":9223372036854775799'))
        assert.deepEqual(JSON.parse(String(init?.body)), { bank: { id: Number('9223372036854775799') }, allowedInterfaces: ['XS2A'], maxDaysForDownload: 30,
          loadOwnerData: false, allowTestBank: true })
        forms.set(id, token)
      } else { assert.equal(method, 'GET'); assert.equal(forms.get(id), token) }
      return new Response(JSON.stringify({
        id: state.wrongForm ? randomUUID() : id, type: 'BANK_CONNECTION_IMPORT', status: state.status,
        url: state.formOrigin + '/wf/' + id, expiresAt: '2027-01-01T00:00:00Z',
        payload: { bankConnectionId: 'BANK_ID' },
      }).replace('"BANK_ID"', bankId))
    }
    if (url.pathname === '/api/v2/bankConnections/' + bankId) {
      if (!state.exists) return fail(404, 'UNKNOWN_ENTITY')
      if (method === 'DELETE') { state.deleted++; state.exists = false; return new Response(null, { status: 200 }) }
      assert.equal(method, 'GET')
      return new Response(JSON.stringify({ id: state.wrongBank ? '2' : bankId, bank: { id: state.wrongInstitution ? '3' : '9223372036854775799', name: 'Test Bank' },
        accountIds: state.withAccounts ? [accountId] : [], updateStatus: 'READY', interfaces: [{ bankingInterface: 'XS2A',
          userActionRequired: false, aisConsent: { status: state.consent ? 'PRESENT' : 'NOT_PRESENT' } }] }).replaceAll(/"(\d+)"/g, '$1'))
    }
    assert.equal(method, 'GET')
    if (url.pathname === '/api/v2/accounts') {
      assert.equal(url.searchParams.get('bankConnectionIds'), bankId)
      const row = { id: accountId, bankConnectionId: bankId, accountName: 'Everyday', accountCurrency: 'CZK',
        accountNumber: 'ABCD1234', balance: '9007199254740993.25' }
      return new Response(JSON.stringify({ accounts: [row, { ...row, id: '5', bankConnectionId: '6' }] })
        .replaceAll(/"(\d+(?:\.\d+)?)"/g, '$1'))
    }
    assert.equal(url.pathname, '/api/v2/transactions')
    assert.equal(url.searchParams.get('accountIds'), accountId)
    assert.equal(url.searchParams.get('view'), 'bankView')
    assert.equal(url.searchParams.get('minBankBookingDate'), '2026-10-30')
    assert.equal(url.searchParams.get('perPage'), '100')
    const row = { id: '2', accountId, bankBookingDate: '2026-11-26', currency: 'CZK', purpose: 'Train',
      amount: '-123.45', isPotentialDuplicate: false, isAdjustingEntry: false }
    return new Response(JSON.stringify({ transactions: [row, row, { ...row, id: '3', accountId: '99' },
      { ...row, id: '4', isPotentialDuplicate: true }, { ...row, id: '6', isAdjustingEntry: true }] })
      .replaceAll(/"(-?\d+(?:\.\d+)?)"/g, '$1'))
  }
  return { fetchImpl, state, users, forms }
}
