import assert from 'node:assert/strict'
import test from 'node:test'

import {
  assertXeroRequestAllowed,
  XERO_ATTACHMENT_MAX_BYTES,
  XeroRequestRefusedError,
  type XeroStoredInvoices,
} from '../src/index.js'

/**
 * The connector's allow-list as a table: everything a drafts-only connector
 * must never send throws before a socket opens, and the handful of requests
 * its tools do send pass. The property test (`xero-property.test.ts`) checks
 * the same gate against generated requests.
 */

const API = 'https://api.xero.com/api.xro/2.0'
const ID = '0f0e0d0c-0b0a-4908-8706-050403020100'
const OTHER_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
const CONTACT = '11111111-2222-4333-8444-555555555555'
const ITEMISED = '?summarizeErrors=false&unitdp=4'

const draftBill = (extra: Record<string, unknown> = {}) => ({
  Type: 'ACCPAY',
  Status: 'DRAFT',
  Contact: { ContactID: CONTACT },
  Date: '2026-10-01',
  InvoiceNumber: 'INV-1',
  LineAmountTypes: 'Exclusive',
  LineItems: [{ Description: 'Paper', Quantity: 1, UnitAmount: 12.5, AccountCode: '429', TaxType: 'INPUT2' }],
  ...extra,
})

const stored = (type: string, status: string, id = ID): XeroStoredInvoices => new Map([[id, { type, status }]])
const DRAFTS = stored('ACCPAY', 'DRAFT')
const FILE = new Uint8Array([37, 80, 68, 70])

type Case = [label: string, method: string, url: string, body?: unknown, stored?: XeroStoredInvoices]

const refuses = (cases: Case[]) => {
  for (const [label, method, url, body, current] of cases) {
    assert.throws(
      () => assertXeroRequestAllowed(method, url, body, current),
      (error: unknown) => error instanceof XeroRequestRefusedError,
      `${label} must be refused`,
    )
  }
}

const passes = (cases: Case[]) => {
  for (const [label, method, url, body, current] of cases) {
    assert.doesNotThrow(() => assertXeroRequestAllowed(method, url, body, current), `${label} must pass`)
  }
}

const NEVER_WRITTEN = [
  'Payments', 'BatchPayments', 'Overpayments', 'Prepayments', 'BankTransactions', 'BankTransfers',
  'ManualJournals', 'CreditNotes', 'PurchaseOrders', 'Quotes', 'RepeatingInvoices', 'Items', 'Receipts',
  'ExpenseClaims', 'LinkedTransactions', 'Accounts', 'TaxRates', 'Organisation', 'Journals', 'Employees',
]

test('no endpoint that pays, moves money, journals or sends is ever written to', () => {
  refuses(NEVER_WRITTEN.flatMap((endpoint): Case[] => [
    [`PUT ${endpoint}`, 'PUT', `${API}/${endpoint}`, { [endpoint]: [{ Amount: 1 }] }],
    [`POST ${endpoint}`, 'POST', `${API}/${endpoint}`, { [endpoint]: [{ Amount: 1 }] }],
    [`POST ${endpoint}/{id}`, 'POST', `${API}/${endpoint}/${ID}`, { [endpoint]: [{ Amount: 1 }] }],
  ]))
  refuses([
    ['email an invoice', 'POST', `${API}/Invoices/${ID}/Email`, {}, DRAFTS],
    ['update by the id path form', 'POST', `${API}/Invoices/${ID}`, { Invoices: [draftBill({ InvoiceID: ID })] }, DRAFTS],
    ['an invoice history note', 'PUT', `${API}/Invoices/${ID}/History`, { HistoryRecords: [] }, DRAFTS],
    ['online invoice', 'POST', `${API}/Invoices/${ID}/OnlineInvoice`, {}, DRAFTS],
  ])
})

test('no delete, patch or other method is ever sent', () => {
  refuses([
    ['DELETE an invoice', 'DELETE', `${API}/Invoices/${ID}`],
    ['DELETE an attachment', 'DELETE', `${API}/Invoices/${ID}/Attachments/a.pdf`, undefined, DRAFTS],
    ['DELETE a connection', 'DELETE', `https://api.xero.com/connections/${ID}`],
    ['PATCH invoices', 'PATCH', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill()] }],
    ['HEAD', 'HEAD', `${API}/Invoices`],
    ['OPTIONS', 'OPTIONS', `${API}/Invoices`],
    ['lower-case get', 'get', `${API}/Invoices`],
    ['lower-case put', 'put', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill()] }],
  ])
})

test('a bill is written only as a draft supplier bill, every one of a batch', () => {
  refuses([
    ...['AUTHORISED', 'SUBMITTED', 'PAID', 'VOIDED', 'DELETED', 'draft', 'Draft', '', null].map((status): Case =>
      [`status ${String(status)}`, 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ Status: status })] }]),
    ...['ACCREC', 'accpay', 'ACCPAYCREDIT', 'ACCRECCREDIT', '', null].map((type): Case =>
      [`type ${String(type)}`, 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ Type: type })] }]),
    ['no status', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [{ ...draftBill(), Status: undefined }] }],
    ['the second of a batch authorised', 'PUT', `${API}/Invoices${ITEMISED}`,
      { Invoices: [draftBill(), draftBill({ Status: 'AUTHORISED' })] }],
    ['a payment riding on a bill', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ Payments: [] })] }],
    ['an amount paid', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ AmountPaid: 10 })] }],
    ['sent to contact', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ SentToContact: true })] }],
    ['a status on a line', 'PUT', `${API}/Invoices${ITEMISED}`,
      { Invoices: [draftBill({ LineItems: [{ Description: 'x', UnitAmount: 1, Status: 'AUTHORISED' }] })] }],
    ['an object inside a line', 'PUT', `${API}/Invoices${ITEMISED}`,
      { Invoices: [draftBill({ LineItems: [{ Description: 'x', UnitAmount: 1, Tracking: [{ Status: 'X' }] }] })] }],
    ['a name on the contact', 'PUT', `${API}/Invoices${ITEMISED}`,
      { Invoices: [draftBill({ Contact: { ContactID: CONTACT, Name: 'Acme', BankAccountDetails: '1' } })] }],
    ['an extra top-level key', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill()], Payments: [] }],
    ['an empty batch', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [] }],
    ['a bare invoice', 'PUT', `${API}/Invoices${ITEMISED}`, draftBill()],
    ['fifty-one bills', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: Array.from({ length: 51 }, () => draftBill()) }],
    ['a new bill naming an invoice', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ InvoiceID: ID })] }, DRAFTS],
    ['a POST without an invoice id', 'POST', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill()] }],
  ])
})

test('a change or a file goes only to a bill that is stored as a draft supplier bill', () => {
  const change = { Invoices: [draftBill({ InvoiceID: ID })] }
  refuses([
    ['change an authorised bill', 'POST', `${API}/Invoices${ITEMISED}`, change, stored('ACCPAY', 'AUTHORISED')],
    ['change a submitted bill', 'POST', `${API}/Invoices${ITEMISED}`, change, stored('ACCPAY', 'SUBMITTED')],
    ['change a paid bill', 'POST', `${API}/Invoices${ITEMISED}`, change, stored('ACCPAY', 'PAID')],
    ['change a sales invoice', 'POST', `${API}/Invoices${ITEMISED}`, change, stored('ACCREC', 'DRAFT')],
    ['change an unread bill', 'POST', `${API}/Invoices${ITEMISED}`, change, new Map()],
    ['change with no read at all', 'POST', `${API}/Invoices${ITEMISED}`, change],
    ['change a bill read under another id', 'POST', `${API}/Invoices${ITEMISED}`, change, stored('ACCPAY', 'DRAFT', OTHER_ID)],
    ['attach to an authorised bill', 'PUT', `${API}/Invoices/${ID}/Attachments/receipt.pdf`, FILE,
      stored('ACCPAY', 'AUTHORISED')],
    ['attach to a sales invoice', 'POST', `${API}/Invoices/${ID}/Attachments/receipt.pdf`, FILE, stored('ACCREC', 'DRAFT')],
    ['attach to an unread bill', 'PUT', `${API}/Invoices/${ID}/Attachments/receipt.pdf`, FILE],
    ['attach nothing', 'PUT', `${API}/Invoices/${ID}/Attachments/receipt.pdf`, new Uint8Array(), DRAFTS],
    ['attach a file over the limit', 'PUT', `${API}/Invoices/${ID}/Attachments/receipt.pdf`,
      new Uint8Array(XERO_ATTACHMENT_MAX_BYTES + 1), DRAFTS],
    ['attach JSON instead of bytes', 'PUT', `${API}/Invoices/${ID}/Attachments/receipt.pdf`, { a: 1 }, DRAFTS],
    ['attach online', 'PUT', `${API}/Invoices/${ID}/Attachments/receipt.pdf?IncludeOnline=true`, FILE, DRAFTS],
    ['attach to an upper-case id', 'PUT', `${API}/Invoices/${ID.toUpperCase()}/Attachments/receipt.pdf`, FILE, DRAFTS],
  ])
})

test('contacts are only created, with a name, a tax number and an email', () => {
  refuses([
    ['change a contact', 'POST', `${API}/Contacts?summarizeErrors=false`, { Contacts: [{ Name: 'Acme' }] }],
    ['a contact id', 'PUT', `${API}/Contacts?summarizeErrors=false`, { Contacts: [{ Name: 'Acme', ContactID: CONTACT }] }],
    ['bank details', 'PUT', `${API}/Contacts?summarizeErrors=false`,
      { Contacts: [{ Name: 'Acme', BankAccountDetails: '12-34-56 12345678' }] }],
    ['payment terms', 'PUT', `${API}/Contacts?summarizeErrors=false`, { Contacts: [{ Name: 'Acme', PaymentTerms: {} }] }],
    ['no name', 'PUT', `${API}/Contacts?summarizeErrors=false`, { Contacts: [{ TaxNumber: 'GB1' }] }],
    ['a blank name', 'PUT', `${API}/Contacts?summarizeErrors=false`, { Contacts: [{ Name: '  ' }] }],
    ['a number for a name', 'PUT', `${API}/Contacts?summarizeErrors=false`, { Contacts: [{ Name: 7 }] }],
    ['summarised errors', 'PUT', `${API}/Contacts?summarizeErrors=true`, { Contacts: [{ Name: 'Acme' }] }],
    ['an unknown parameter', 'PUT', `${API}/Contacts?summarizeErrors=false&x=1`, { Contacts: [{ Name: 'Acme' }] }],
  ])
})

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
    ['dot-dot to payments', 'PUT', `${API}/Contacts/../Payments`, { Payments: [] }],
    ['encoded dot-dot', 'PUT', `${API}/%2e%2e/Payments`, { Payments: [] }],
    ['mixed-case encoded dot', 'PUT', `${API}/Invoices/%2E%2e/Payments`, { Payments: [] }],
    ['an empty segment', 'PUT', 'https://api.xero.com/api.xro/2.0//Payments', { Payments: [] }],
    ['a dot segment', 'PUT', `${API}/./Invoices${ITEMISED}`, { Invoices: [draftBill()] }],
    ['a backslash', 'PUT', `${API}\\Payments`, { Payments: [] }],
    ['a read climbing out', 'GET', `${API}/../../payroll.xro/1.0/Employees`],
    ['an encoded slash in a file name', 'PUT', file('a%2Fb.pdf'), FILE, DRAFTS],
    ['an encoded backslash in a file name', 'PUT', file('a%5Cb.pdf'), FILE, DRAFTS],
    ['a dot-dot file name', 'PUT', file('..'), FILE, DRAFTS],
    ['an encoded dot-dot file name', 'PUT', file('%2e%2e'), FILE, DRAFTS],
    ['a control character in a file name', 'PUT', file('a%00.pdf'), FILE, DRAFTS],
    ['a double-encoded slash', 'PUT', file('a%252Fb.pdf'), FILE, DRAFTS],
    ['a needlessly encoded letter', 'PUT', file('%41.pdf'), FILE, DRAFTS],
    ['a raw space', 'PUT', file('a b.pdf'), FILE, DRAFTS],
    ['malformed percent-encoding', 'PUT', file('a%E0.pdf'), FILE, DRAFTS],
    ['a 256-character name', 'PUT', file(`${'a'.repeat(252)}.pdf`), FILE, DRAFTS],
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

test('the requests the tools send pass', () => {
  passes([
    ['the connections list', 'GET', 'https://api.xero.com/connections'],
    ['the organisation', 'GET', `${API}/Organisation`],
    ['bills by a filter', 'GET', `${API}/Invoices?where=Type%3D%3D%22ACCPAY%22&page=1`],
    ['stored bills by id', 'GET', `${API}/Invoices?IDs=${ID},${OTHER_ID}&page=1`],
    ['a bill\'s files', 'GET', `${API}/Invoices/${ID}/Attachments`],
    ['a payments read', 'GET', `${API}/Payments`],
    ['a contact', 'PUT', `${API}/Contacts?summarizeErrors=false`,
      { Contacts: [{ Name: 'Acme Ltd', TaxNumber: 'GB123', EmailAddress: 'ap@acme.test' }] }],
    ['draft bills', 'PUT', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill(), draftBill({ InvoiceNumber: 'INV-2' })] }],
    ['a draft bill with no query', 'PUT', `${API}/Invoices`, { Invoices: [draftBill()] }],
    ['a change to a draft', 'POST', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ InvoiceID: ID })] }, DRAFTS],
    ['a file on a draft', 'PUT', `${API}/Invoices/${ID}/Attachments/receipt%20(1).pdf`, FILE, DRAFTS],
    ['a replaced file on a draft', 'POST', `${API}/Invoices/${ID}/Attachments/receipt.pdf`, FILE, DRAFTS],
  ])
})

test('a refusal says what decided it', () => {
  try {
    assertXeroRequestAllowed('POST', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ InvoiceID: ID })] },
      stored('ACCPAY', 'AUTHORISED'))
    assert.fail('expected a refusal')
  } catch (error) {
    assert.ok(error instanceof XeroRequestRefusedError)
    assert.deepEqual(error.stored, { type: 'ACCPAY', status: 'AUTHORISED' })
    assert.match(error.message, /^Nessie does not send this request to Xero: /)
  }
  try {
    assertXeroRequestAllowed('POST', `${API}/Invoices${ITEMISED}`, { Invoices: [draftBill({ InvoiceID: ID })] }, new Map())
    assert.fail('expected a refusal')
  } catch (error) {
    assert.ok(error instanceof XeroRequestRefusedError)
    assert.equal(error.stored, 'missing')
  }
})
