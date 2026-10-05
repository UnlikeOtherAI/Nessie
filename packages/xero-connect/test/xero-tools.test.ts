import assert from 'node:assert/strict'
import test from 'node:test'

import {
  billIdempotencyKey,
  callXeroTool,
  isXeroAuthError,
  listXeroConnections,
  XERO_ATTACHMENT_MAX_BYTES,
  type XeroAttachmentLoader,
} from '../src/index.js'
import {
  ACCESS_TOKEN,
  ATTACHMENT_ID,
  BILL_ID,
  CONTACT_ID,
  createXeroDouble,
  routeOf,
  storedInvoices,
  TENANT_ID,
  type RecordedRequest,
  type ScriptedAnswer,
} from './xero-double.js'

/**
 * Every tool against a scripted Xero: what it sends, and what it makes of a
 * success, a per-record refusal, a rejected sign-in and a rate limit.
 */

const call = (
  tool: string,
  args: unknown,
  answer: (request: RecordedRequest) => ScriptedAnswer | undefined,
  options: { loadAttachment?: XeroAttachmentLoader; tenantId?: string | null } = {},
) => {
  const double = createXeroDouble(answer)
  const result = callXeroTool(tool, args, {
    accessToken: ACCESS_TOKEN,
    tenantId: options.tenantId === undefined ? TENANT_ID : options.tenantId,
    http: double.http,
    ...(options.loadAttachment ? { loadAttachment: options.loadAttachment } : {}),
  })
  return { double, result }
}

const parse = (output: string): Record<string, unknown> => JSON.parse(output) as Record<string, unknown>

const UNAUTHORISED: ScriptedAnswer = { status: 401, json: { Title: 'Unauthorized', Detail: 'AuthenticationUnsuccessful' } }
const THROTTLED: ScriptedAnswer = {
  status: 429,
  json: {},
  headers: { 'retry-after': '37', 'x-rate-limit-problem': 'minute' },
}
const VALIDATION: ScriptedAnswer = {
  status: 400,
  json: {
    ErrorNumber: 10,
    Type: 'ValidationException',
    Message: 'A validation exception occurred',
    Elements: [{ ValidationErrors: [{ Message: 'Account code \'999\' is not a valid code.' }] }],
  },
}

const LINE = { description: 'Printer paper', quantity: 2, unitAmount: 12.5, accountCode: '429', taxType: 'INPUT2' }
const bill = (sourceKey: string, reference = 'INV-100') => ({
  contactId: CONTACT_ID,
  date: '2026-09-30',
  dueDate: '2026-10-30',
  reference,
  currency: 'GBP',
  amountsIncludeTax: false,
  lines: [LINE],
  sourceKey,
})

test('every request carries the bearer token, the organisation and asks for JSON', async () => {
  const { double, result } = call('organisation_get', {}, () => ({
    json: { Organisations: [{ Name: 'Demo Company (UK)', BaseCurrency: 'GBP', IsDemoCompany: true }] },
    headers: { 'x-minlimit-remaining': '59', 'x-daylimit-remaining': '4999' },
  }))
  const output = parse((await result).output)
  assert.deepEqual(output.xeroCallsLeft, { thisMinute: 59, today: 4999 })
  assert.equal((output.organisation as Record<string, unknown>).name, 'Demo Company (UK)')
  const [request] = double.requests
  assert.equal(request?.method, 'GET')
  assert.equal(request?.url, 'https://api.xero.com/api.xro/2.0/Organisation')
  assert.equal(request?.headers.authorization, `Bearer ${ACCESS_TOKEN}`)
  assert.equal(request?.headers['xero-tenant-id'], TENANT_ID)
  assert.equal(request?.headers.accept, 'application/json')
})

test('a rejected sign-in throws, so the dispatcher can recover the credential', async () => {
  for (const tool of ['organisation_get', 'accounts_list', 'tax_rates_list'] as const) {
    const { result } = call(tool, {}, () => UNAUTHORISED)
    await assert.rejects(result, (error: unknown) => isXeroAuthError(error) && error.status === 401)
  }
  await assert.rejects(call('contacts_search', { name: 'Acme' }, () => UNAUTHORISED).result, isXeroAuthError)
  await assert.rejects(call('bills_list', {}, () => UNAUTHORISED).result, isXeroAuthError)
  await assert.rejects(call('bill_get', { billId: BILL_ID }, () => UNAUTHORISED).result, isXeroAuthError)
  await assert.rejects(call('contact_create', { name: 'Acme' }, () => UNAUTHORISED).result, isXeroAuthError)
  await assert.rejects(call('bill_draft_create', { bills: [bill('a')] }, () => UNAUTHORISED).result, isXeroAuthError)
})

test('a rate limit says which and when to retry, and a short one is waited out once', async () => {
  for (const [tool, args] of [
    ['organisation_get', {}], ['accounts_list', {}], ['tax_rates_list', {}], ['contacts_search', { name: 'A' }],
    ['bills_list', {}], ['bill_get', { billId: BILL_ID }], ['contact_create', { name: 'Acme' }],
    ['bill_draft_create', { bills: [bill('a')] }],
  ] as const) {
    const throttled = await call(tool, args, () => THROTTLED).result
    assert.equal(throttled.success, false, tool)
    assert.equal(throttled.output, 'Xero is limiting calls for this organisation (minute limit). Try again in 37 seconds.')
  }
  let calls = 0
  const { double, result } = call('accounts_list', {}, () => {
    calls += 1
    return calls === 1
      ? { status: 429, json: {}, headers: { 'retry-after': '1' } }
      : { json: { Accounts: [{ Code: '429', Name: 'General Expenses', Type: 'EXPENSE', TaxType: 'INPUT2' }] } }
  })
  const answered = await result
  assert.equal(answered.success, true)
  assert.deepEqual(double.sleeps, [1000])
  assert.equal(double.requests.length, 2)
})

test('a used-up daily limit stops the next call before it is sent', async () => {
  let calls = 0
  const { double, result } = call('bill_get', { billId: BILL_ID }, () => {
    calls += 1
    return {
      json: { Invoices: [{ InvoiceID: BILL_ID, Type: 'ACCPAY', Status: 'DRAFT', HasAttachments: true }] },
      headers: { 'x-daylimit-remaining': '0' },
    }
  })
  const answered = await result
  assert.equal(answered.success, false)
  assert.match(answered.output, /daily call limit/)
  assert.equal(double.requests.length, 1)
  assert.equal(calls, 1)
})

test('reads present what a model acts on', async () => {
  const accounts = await call('accounts_list', {}, (request) => {
    assert.equal(routeOf(request).query.get('where'), 'Status=="ACTIVE"')
    return { json: { Accounts: [{ Code: '429', Name: 'General Expenses', Type: 'EXPENSE', Class: 'EXPENSE',
      TaxType: 'INPUT2', Status: 'ACTIVE', BankAccountNumber: '12345678' }] } }
  }).result
  assert.deepEqual(parse(accounts.output).accounts, [{
    code: '429', name: 'General Expenses', type: 'EXPENSE', class: 'EXPENSE', taxType: 'INPUT2', status: 'ACTIVE',
  }])

  const rates = await call('tax_rates_list', { includeArchived: true }, (request) => {
    assert.equal(routeOf(request).query.get('where'), null)
    return { json: { TaxRates: [{ Name: '20% (VAT on Expenses)', TaxType: 'INPUT2', EffectiveRate: 20,
      CanApplyToExpenses: true, Status: 'ACTIVE' }] } }
  }).result
  assert.deepEqual(parse(rates.output).taxRates, [{
    name: '20% (VAT on Expenses)', taxType: 'INPUT2', effectiveRate: 20, appliesToExpenses: true, status: 'ACTIVE',
  }])

  const contacts = await call('contacts_search', { taxNumber: 'GB 123 4567 89', page: 2 }, (request) => {
    const { query } = routeOf(request)
    assert.equal(query.get('where'), 'TaxNumber=="GB 123 4567 89"')
    assert.equal(query.get('page'), '2')
    return { json: { Contacts: [{ ContactID: CONTACT_ID, Name: 'Acme Ltd', TaxNumber: 'GB 123 4567 89',
      EmailAddress: 'ap@acme.test', IsSupplier: true, ContactStatus: 'ACTIVE' }] } }
  }).result
  assert.deepEqual(parse(contacts.output).contacts, [{ contactId: CONTACT_ID, name: 'Acme Ltd',
    taxNumber: 'GB 123 4567 89', email: 'ap@acme.test', isSupplier: true, status: 'ACTIVE' }])
  assert.equal(parse(contacts.output).morePages, false)

  const bills = await call('bills_list', {
    statuses: ['DRAFT', 'AUTHORISED'], contactId: CONTACT_ID, dateFrom: '2026-07-01', dateTo: '2026-09-30',
    reference: 'INV-100',
  }, (request) => {
    const { path, query } = routeOf(request)
    assert.equal(path, '/api.xro/2.0/Invoices')
    assert.equal(query.get('where'), 'Type=="ACCPAY" AND Date>=DateTime(2026,7,1) AND Date<=DateTime(2026,9,30)')
    assert.equal(query.get('Statuses'), 'DRAFT,AUTHORISED')
    assert.equal(query.get('ContactIDs'), CONTACT_ID)
    assert.equal(query.get('searchTerm'), 'INV-100')
    return { json: { Invoices: [{ InvoiceID: BILL_ID, InvoiceNumber: 'INV-100', Type: 'ACCPAY', Status: 'DRAFT',
      Contact: { ContactID: CONTACT_ID, Name: 'Acme Ltd' }, Date: '/Date(1759190400000+0000)/',
      DueDateString: '2026-10-30T00:00:00', CurrencyCode: 'GBP', Total: 30, AmountDue: 30 }] } }
  }).result
  const [summary] = parse(bills.output).bills as Record<string, unknown>[]
  assert.equal(summary?.date, '2025-09-30')
  assert.equal(summary?.dueDate, '2026-10-30')
  assert.equal(summary?.reference, 'INV-100')

  const validation = await call('accounts_list', {}, () => VALIDATION).result
  assert.equal(validation.success, false)
  assert.equal(validation.output, 'Xero refused the request: Account code \'999\' is not a valid code.')
})

test('bill_get reads one supplier bill with its lines and files', async () => {
  const { double, result } = call('bill_get', { billId: BILL_ID.toUpperCase() }, (request) => {
    const { path } = routeOf(request)
    if (path.endsWith('/Attachments')) {
      return { json: { Attachments: [{ AttachmentID: ATTACHMENT_ID, FileName: 'receipt.pdf',
        MimeType: 'application/pdf', ContentLength: 2048 }] } }
    }
    return { json: { Invoices: [{ InvoiceID: BILL_ID, Type: 'ACCPAY', Status: 'DRAFT', HasAttachments: true,
      LineAmountTypes: 'Inclusive', LineItems: [{ Description: 'Paper', Quantity: 2, UnitAmount: 12.5,
        AccountCode: '429', TaxType: 'INPUT2', LineAmount: 25, TaxAmount: 4.17 }], SubTotal: 20.83, TotalTax: 4.17,
      Total: 25 }] } }
  })
  const bill = parse((await result).output).bill as Record<string, unknown>
  assert.equal(double.requests[0]?.url, `https://api.xero.com/api.xro/2.0/Invoices/${BILL_ID}`)
  assert.equal(bill.amountsIncludeTax, true)
  assert.deepEqual(bill.attachments, [{ attachmentId: ATTACHMENT_ID, fileName: 'receipt.pdf',
    mimeType: 'application/pdf', sizeBytes: 2048 }])
  const sales = await call('bill_get', { billId: BILL_ID }, () => ({
    json: { Invoices: [{ InvoiceID: BILL_ID, Type: 'ACCREC', Status: 'AUTHORISED' }] },
  })).result
  assert.equal(sales.output, 'That record is a sales invoice, not a supplier bill.')
})

test('contact_create sends a name, tax number and email, and reports a refusal per record', async () => {
  const { double, result } = call('contact_create', { name: 'Acme Ltd', taxNumber: 'GB123', email: 'ap@acme.test' },
    () => ({ json: { Contacts: [{ ContactID: CONTACT_ID, Name: 'Acme Ltd', StatusAttributeString: 'OK' }] } }))
  assert.deepEqual(parse((await result).output).contact, { contactId: CONTACT_ID, name: 'Acme Ltd' })
  const [request] = double.requests
  assert.equal(request?.method, 'PUT')
  assert.equal(request?.url, 'https://api.xero.com/api.xro/2.0/Contacts?summarizeErrors=false')
  assert.deepEqual(request?.json, { Contacts: [{ Name: 'Acme Ltd', TaxNumber: 'GB123', EmailAddress: 'ap@acme.test' }] })

  const refused = await call('contact_create', { name: 'Acme Ltd' }, () => ({ json: { Contacts: [{
    Name: 'Acme Ltd', StatusAttributeString: 'ERROR', HasErrors: true,
    ValidationErrors: [{ Message: 'The contact name Acme Ltd is already assigned to another contact.' }],
  }] } })).result
  assert.equal(refused.success, false)
  assert.equal(refused.output,
    'Xero did not create the contact: The contact name Acme Ltd is already assigned to another contact.')
})

test('bill_draft_create writes ACCPAY drafts itself, and answers bill by bill', async () => {
  const { double, result } = call('bill_draft_create', { bills: [bill('mail:2', 'INV-2'), bill('mail:1', 'INV-1')] },
    (request) => {
      const sent = (request.json as { Invoices: Record<string, unknown>[] }).Invoices
      return { json: { Invoices: sent.map((invoice) => invoice.InvoiceNumber === 'INV-2'
        ? { StatusAttributeString: 'ERROR', HasErrors: true, ValidationErrors: [{ Message: 'Account code \'429\' is archived.' }] }
        : { ...invoice, InvoiceID: BILL_ID, Total: 30, StatusAttributeString: 'OK' }) } }
    })
  const answered = await result
  const output = parse(answered.output)
  assert.equal(answered.success, false)
  assert.equal(output.created, 1)
  assert.equal(output.failed, 1)
  assert.match(String(output.note), /nothing was approved, sent or paid/)
  assert.deepEqual(output.results, [
    { sourceKey: 'mail:2', outcome: 'failed', errors: ['Account code \'429\' is archived.'] },
    { sourceKey: 'mail:1', outcome: 'created', billId: BILL_ID, reference: 'INV-1', status: 'DRAFT', currency: 'GBP',
      total: 30 },
  ])
  const [request] = double.requests
  assert.equal(request?.method, 'PUT')
  assert.equal(request?.url, 'https://api.xero.com/api.xro/2.0/Invoices?summarizeErrors=false&unitdp=4')
  // Sent in sourceKey order, so the same purchases are always the same request.
  assert.deepEqual(request?.json, { Invoices: [
    { Type: 'ACCPAY', Status: 'DRAFT', Contact: { ContactID: CONTACT_ID }, Date: '2026-09-30', DueDate: '2026-10-30',
      InvoiceNumber: 'INV-1', CurrencyCode: 'GBP', LineAmountTypes: 'Exclusive',
      LineItems: [{ Description: 'Printer paper', Quantity: 2, UnitAmount: 12.5, AccountCode: '429', TaxType: 'INPUT2' }] },
    { Type: 'ACCPAY', Status: 'DRAFT', Contact: { ContactID: CONTACT_ID }, Date: '2026-09-30', DueDate: '2026-10-30',
      InvoiceNumber: 'INV-2', CurrencyCode: 'GBP', LineAmountTypes: 'Exclusive',
      LineItems: [{ Description: 'Printer paper', Quantity: 2, UnitAmount: 12.5, AccountCode: '429', TaxType: 'INPUT2' }] },
  ] })
  assert.equal(request?.headers['idempotency-key'], billIdempotencyKey(TENANT_ID, ['mail:1', 'mail:2']))
})

test('bill_draft_create twice with one sourceKey sends one Idempotency-Key', async () => {
  const keys: string[] = []
  const created = () => ({ json: { Invoices: [{ InvoiceID: BILL_ID, Status: 'DRAFT', StatusAttributeString: 'OK' }] } })
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { double, result } = call('bill_draft_create', { bills: [bill('amazon:111-222:1')] }, created)
    assert.equal((await result).success, true)
    keys.push(double.requests[0]?.headers['idempotency-key'] ?? '')
  }
  assert.equal(keys[0], keys[1])
  assert.match(keys[0] ?? '', /^nessie-bills-[0-9a-f]{64}$/)
  // The same purchases in another order are the same request; another organisation is not.
  assert.equal(billIdempotencyKey(TENANT_ID, ['b', 'a']), billIdempotencyKey(TENANT_ID, ['a', 'b']))
  assert.notEqual(billIdempotencyKey(TENANT_ID, ['a']), billIdempotencyKey(BILL_ID, ['a']))
  assert.notEqual(billIdempotencyKey(TENANT_ID, ['a']), billIdempotencyKey(TENANT_ID, ['b']))
})

const storedAs = (type: string, status: string, onWrite?: (request: RecordedRequest) => void) =>
  (request: RecordedRequest): ScriptedAnswer => {
    const { path, query } = routeOf(request)
    if (request.method === 'GET' && path === '/api.xro/2.0/Invoices' && query.get('IDs')) {
      return { json: storedInvoices(new Map([[BILL_ID, { type, status }]]), [BILL_ID]) }
    }
    if (request.method === 'GET' && path.endsWith('/Attachments')) return { json: { Attachments: [] } }
    onWrite?.(request)
    return { json: { Invoices: [{ InvoiceID: BILL_ID, Status: 'DRAFT', StatusAttributeString: 'OK' }],
      Attachments: [{ AttachmentID: ATTACHMENT_ID, FileName: 'receipt.pdf' }] } }
  }

test('bill_draft_update reads the bill first and changes only a draft supplier bill', async () => {
  const { double, result } = call('bill_draft_update', { billId: BILL_ID, reference: 'INV-9', lines: [LINE] },
    storedAs('ACCPAY', 'DRAFT'))
  assert.equal((await result).success, true)
  assert.deepEqual(double.requests.map((request) => request.method), ['GET', 'POST'])
  assert.deepEqual(double.requests[1]?.json, { Invoices: [{ InvoiceID: BILL_ID, Type: 'ACCPAY', Status: 'DRAFT',
    InvoiceNumber: 'INV-9', LineItems: [{ Description: 'Printer paper', Quantity: 2, UnitAmount: 12.5,
      AccountCode: '429', TaxType: 'INPUT2' }] }] })

  for (const [type, status, expected] of [
    ['ACCPAY', 'AUTHORISED', /That bill is AUTHORISED, not a draft/],
    ['ACCPAY', 'PAID', /That bill is PAID, not a draft/],
    ['ACCPAY', 'SUBMITTED', /That bill is SUBMITTED, not a draft/],
    ['ACCREC', 'DRAFT', /not a supplier bill/],
  ] as const) {
    let written = false
    const refused = call('bill_draft_update', { billId: BILL_ID, reference: 'INV-9' },
      storedAs(type, status, () => { written = true }))
    const answer = await refused.result
    assert.equal(answer.success, false)
    assert.match(answer.output, expected)
    assert.equal(written, false, `${type} ${status} must not be written`)
    assert.deepEqual(refused.double.requests.map((request) => request.method), ['GET'])
  }

  const missing = await call('bill_draft_update', { billId: BILL_ID, reference: 'INV-9' },
    () => ({ json: { Invoices: [] } })).result
  assert.equal(missing.output, 'Xero has no such bill.')
})

const pdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55])
const loaderOf = (load: Awaited<ReturnType<XeroAttachmentLoader>>): XeroAttachmentLoader => async () => load

test('bill_attach uploads a stored file to a draft bill, once', async () => {
  const requested: Array<{ id: string; maxBytes: number }> = []
  const loadAttachment: XeroAttachmentLoader = async (id, limits) => {
    requested.push({ id, maxBytes: limits.maxBytes })
    return { kind: 'file', file: { bytes: pdf, fileName: 'Receipt #42 (Amazon).pdf', mime: 'application/pdf' } }
  }
  const { double, result } = call('bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID },
    storedAs('ACCPAY', 'DRAFT'), { loadAttachment })
  const answer = await result
  assert.equal(answer.success, true)
  assert.deepEqual(requested, [{ id: ATTACHMENT_ID, maxBytes: XERO_ATTACHMENT_MAX_BYTES }])
  const upload = double.requests.at(-1)
  assert.equal(upload?.method, 'PUT')
  assert.equal(upload?.url,
    `https://api.xero.com/api.xro/2.0/Invoices/${BILL_ID}/Attachments/Receipt%20_42%20(Amazon).pdf`)
  assert.equal(upload?.headers['content-type'], 'application/pdf')
  assert.deepEqual(upload?.body, pdf)

  const already = call('bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID, fileName: 'receipt.pdf' },
    (request) => routeOf(request).path.endsWith('/Attachments')
      ? { json: { Attachments: [{ AttachmentID: ATTACHMENT_ID, FileName: 'receipt.pdf', ContentLength: pdf.length }] } }
      : undefined,
    { loadAttachment: loaderOf({ kind: 'file', file: { bytes: pdf, fileName: 'x.pdf', mime: 'application/pdf' } }) })
  assert.match((await already.result).output, /already attached/)
  assert.deepEqual(already.double.requests.map((request) => request.method), ['GET'])
})

test('bill_attach refuses a file the loader refuses, one over the limit, and a bill that is not a draft', async () => {
  for (const [load, expected] of [
    [{ kind: 'refused', reason: 'not_found' }, /no stored file with that id/],
    [{ kind: 'refused', reason: 'too_large', sizeBytes: 14_200_000 }, /14\.2 MB, over the 10\.0 MB Xero accepts/],
    [{ kind: 'refused', reason: 'unreadable' }, /could not be read/],
    [{ kind: 'file', file: { bytes: new Uint8Array(XERO_ATTACHMENT_MAX_BYTES + 1), fileName: 'big.pdf',
      mime: 'application/pdf' } }, /over the 10\.0 MB Xero accepts/],
  ] as const) {
    const { double, result } = call('bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID },
      storedAs('ACCPAY', 'DRAFT'), { loadAttachment: loaderOf(load) })
    const answer = await result
    assert.equal(answer.success, false)
    assert.match(answer.output, expected)
    assert.equal(double.requests.length, 0)
  }
  let written = false
  const { double, result } = call('bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID },
    storedAs('ACCPAY', 'AUTHORISED', () => { written = true }),
    { loadAttachment: loaderOf({ kind: 'file', file: { bytes: pdf, fileName: 'r.pdf', mime: 'application/pdf' } }) })
  assert.match((await result).output, /That bill is AUTHORISED, not a draft/)
  assert.equal(written, false)
  assert.equal(double.requests.some((request) => request.method !== 'GET'), false)
})

test('an input with a key a tool does not name is refused before anything is sent', async () => {
  const injected = [
    ['bill_draft_create', { bills: [{ ...bill('a'), Status: 'AUTHORISED' }] }],
    ['bill_draft_create', { bills: [{ ...bill('a'), lines: [{ ...LINE, status: 'AUTHORISED' }] }] }],
    ['bill_draft_create', { bills: [bill('a')], type: 'ACCREC' }],
    ['bill_draft_update', { billId: BILL_ID, status: 'AUTHORISED' }],
    ['bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID, approve: true }],
    ['contact_create', { name: 'Acme', BankAccountDetails: '12-34-56 12345678' }],
    ['organisation_get', { payment: 1 }],
    ['bills_list', { Status: 'DRAFT' }],
  ] as const
  for (const [tool, args] of injected) {
    const { double, result } = call(tool, args, () => ({ json: {} }))
    const answer = await result
    assert.equal(answer.success, false, tool)
    assert.match(answer.output, /no status, type, payment or approval can be set/)
    assert.equal(double.requests.length, 0, tool)
  }
  const unknownTool = await call('payment_create', {}, () => ({ json: {} })).result
  assert.equal(unknownTool.output, 'Xero has no tool named payment_create.')
})

test('a connection with no organisation chosen sends nothing', async () => {
  const { double, result } = call('organisation_get', {}, () => ({ json: {} }), { tenantId: null })
  assert.match((await result).output, /no Xero organisation is chosen/)
  assert.equal(double.requests.length, 0)
})

test('the connections list reads the authorised organisations without naming one', async () => {
  const double = createXeroDouble(() => ({ json: [
    { id: 'c1', tenantId: TENANT_ID.toUpperCase(), tenantName: 'Demo Company (UK)', tenantType: 'ORGANISATION' },
    { id: 'c2', tenantId: 'not-a-guid', tenantName: 'Broken' },
  ] }))
  const listed = await listXeroConnections({ accessToken: ACCESS_TOKEN, http: double.http })
  assert.deepEqual(listed, { kind: 'listed', connections: [
    { tenantId: TENANT_ID, tenantName: 'Demo Company (UK)', tenantType: 'ORGANISATION' },
  ] })
  assert.equal(double.requests[0]?.url, 'https://api.xero.com/connections')
  assert.equal(double.requests[0]?.headers['xero-tenant-id'], undefined)
  const rejected = createXeroDouble(() => UNAUTHORISED)
  await assert.rejects(listXeroConnections({ accessToken: ACCESS_TOKEN, http: rejected.http }), isXeroAuthError)
})
