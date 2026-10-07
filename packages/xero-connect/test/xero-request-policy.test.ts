import assert from 'node:assert/strict'
import test from 'node:test'
import { assertXeroRequestAllowed, XERO_ATTACHMENT_MAX_BYTES, XeroRequestRefusedError,
  createXeroSession, sendXeroRequest } from '../src/index.js'
import { ACCESS_TOKEN, TENANT_ID, createXeroDouble } from './xero-double.js'

const API = 'https://api.xero.com/api.xro/2.0'
const ID = '0f0e0d0c-0b0a-4908-8706-050403020100'
const FILE = new Uint8Array([37, 80, 68, 70])
type Case = [label: string, method: string, url: string, body?: unknown]
const refuses = (cases: Case[]) => {
  for (const [label, method, url, body] of cases) {
    assert.throws(() => assertXeroRequestAllowed(method, url, body), XeroRequestRefusedError, label)
  }
}

test('only api.xero.com is reached, over https, at its canonical address', () => {
  const read = '/api.xro/2.0/Invoices'
  refuses([
    ['another host', 'GET', `https://evil.example${read}`],
    ['a look-alike host', 'GET', `https://api.xero.com.evil.example${read}`],
    ['a trailing-dot host', 'GET', `https://api.xero.com.${read}`],
    ['an upper-case host', 'GET', `https://API.XERO.COM${read}`],
    ['plain http', 'GET', `http://api.xero.com${read}`],
    ['another port', 'GET', `https://api.xero.com:8443${read}`],
    ['credentials in the address', 'GET', `https://user:pass@api.xero.com${read}`],
    ['the identity host', 'POST', 'https://identity.xero.com/connect/token', {}],
    ['a scheme-relative address', 'GET', `//api.xero.com${read}`],
    ['a fragment', 'GET', `https://api.xero.com${read}#x`],
    ['not a string', 'GET', 42 as unknown as string],
  ])
})

test('no traversal, empty segment, encoded dot, slash or backslash reaches the gate as a path', () => {
  const file = (name: string) => `${API}/Invoices/${ID}/Attachments/${name}`
  refuses([
    ['dot-dot to payments', 'PUT', `${API}/Contacts/../Payments`, {}],
    ['encoded dot-dot', 'PUT', `${API}/%2e%2e/Payments`, {}],
    ['mixed-case encoded dot', 'PUT', `${API}/Invoices/%2E%2e/Payments`, {}],
    ['an empty segment', 'PUT', 'https://api.xero.com/api.xro/2.0//Payments', {}],
    ['a dot segment', 'PUT', `${API}/./Invoices`, {}],
    ['a backslash', 'PUT', `${API}\\Payments`, {}],
    ['a read climbing out', 'GET', `${API}/../../payroll.xro/1.0/Employees`],
    ['an encoded slash in a file name', 'PUT', file('a%2Fb.pdf'), FILE],
    ['an encoded backslash in a file name', 'PUT', file('a%5Cb.pdf'), FILE],
    ['a dot-dot file name', 'PUT', file('..'), FILE],
    ['an encoded dot-dot file name', 'PUT', file('%2e%2e'), FILE],
    ['a control character in a file name', 'PUT', file('a%00.pdf'), FILE],
    ['a double-encoded slash', 'PUT', file('a%252Fb.pdf'), FILE],
    ['a needlessly encoded letter', 'PUT', file('%41.pdf'), FILE],
    ['a raw space', 'PUT', file('a b.pdf'), FILE],
    ['malformed percent-encoding', 'PUT', file('a%E0.pdf'), FILE],
    ['a 256-character name', 'PUT', file(`${'a'.repeat(252)}.pdf`), FILE],
  ])
})

test('reads stay inside the Accounting API and the connections list', () => {
  refuses([
    ['payroll', 'GET', 'https://api.xero.com/payroll.xro/1.0/Employees'],
    ['bank feeds', 'GET', 'https://api.xero.com/bankfeeds.xro/1.0/Statements'],
    ['files', 'GET', 'https://api.xero.com/files.xro/1.0/Files'],
    ['the bare prefix', 'GET', 'https://api.xero.com/api.xro/2.0'],
    ['the prefix with a slash only', 'GET', 'https://api.xero.com/api.xro/2.0/'],
    ['connections with a query', 'GET', 'https://api.xero.com/connections?tenantId=x'],
    ['one connection', 'GET', `https://api.xero.com/connections/${ID}`],
    ['a read with a body', 'GET', `${API}/Invoices`, { Invoices: [] }],
  ])
})

test('non-draft accounting operations reach the common sender without invoice preflight', async () => {
  const double = createXeroDouble(() => ({ json: { Invoices: [] } }))
  const session = createXeroSession({ accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: double.http })
  for (const input of [
    { method: 'POST', url: `${API}/Invoices`, json: { Invoices: [{ InvoiceID: ID, Status: 'AUTHORISED' }] } },
    { method: 'POST', url: `${API}/Contacts/${ID}`, json: { Contacts: [{ ContactID: ID, Name: 'Updated' }] } },
    { method: 'DELETE', url: `${API}/Invoices/${ID}` },
    { method: 'PUT', url: `${API}/Invoices/${ID}/Attachments/r.pdf`, file: {
      bytes: FILE, contentType: 'application/pdf',
    } },
  ]) {
    assert.equal((await sendXeroRequest(session, input)).kind, 'ok')
  }
  assert.equal(double.requests.length, 4)
  assert.ok(double.requests.every((request) => request.method !== 'GET'))
  assert.ok(double.requests.every((request) => request.headers['xero-tenant-id'] === TENANT_ID))
})

test('malformed bodies, filenames and oversized uploads are rejected', () => {
  refuses([
    ['non-object JSON', 'POST', `${API}/Invoices`, []],
    ['empty upload', 'PUT', `${API}/Invoices/${ID}/Attachments/r.pdf`, new Uint8Array()],
    ['oversized upload', 'PUT', `${API}/Invoices/${ID}/Attachments/r.pdf`,
      new Uint8Array(XERO_ATTACHMENT_MAX_BYTES + 1)],
    ['JSON upload', 'PUT', `${API}/Invoices/${ID}/Attachments/r.pdf`, {}],
    ['invalid method', 'get', `${API}/Invoices`],
  ])
})

test('a non-draft write cannot send credentials to a foreign host or omit its tenant', async () => {
  const double = createXeroDouble(() => ({ json: {} }))
  const session = createXeroSession({ accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: double.http })
  await assert.rejects(sendXeroRequest(session, {
    method: 'POST', url: `https://api.xero.com.evil.example/api.xro/2.0/Invoices`,
    json: { Invoices: [{ Status: 'AUTHORISED' }] },
  }), XeroRequestRefusedError)
  const unscoped = createXeroSession({ accessToken: ACCESS_TOKEN, tenantId: null, http: double.http })
  assert.equal((await sendXeroRequest(unscoped, {
    method: 'POST', url: `${API}/Invoices`, json: { Invoices: [{ Status: 'AUTHORISED' }] },
  })).kind, 'failed')
  assert.equal(double.requests.length, 0)
})
