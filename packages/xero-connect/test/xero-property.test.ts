import assert from 'node:assert/strict'
import test from 'node:test'

import {
  callXeroTool,
  createXeroSession,
  isXeroAuthError,
  sendXeroRequest,
  XeroRequestRefusedError,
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
 * The connector's drafts-only property, tested against generated input: no
 * request that reaches the wire approves, pays, deletes, emails or writes
 * anything but a contact, a draft supplier bill or a draft bill's file —
 * whatever a caller hands the tools or the sender.
 *
 * `permitted` is the property stated on its own, independent of the gate it
 * checks: a request is permitted when it reads the Accounting API or the
 * connections list, or writes exactly one of three places, and every
 * `Status` and `Type` anywhere in its body is `DRAFT` and `ACCPAY`. Weaken
 * `assertXeroRequestAllowed` and the client property below fails.
 */

const OTHER_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
const PAYMENT_KEY = new RegExp([
  'payment', 'banktransaction', 'banktransfer', 'manualjournal', 'creditnote', 'bankaccount', 'allocation',
  'approv', 'authoris', 'void',
].join('|'), 'i')
const DOT_SEGMENT = /(^|\/)\.{1,2}(\/|$)/
const ENCODED_SEPARATOR = /%2e|%2f|%5c/i
const UPLOAD_PATH = /^\/api\.xro\/2\.0\/Invoices\/([0-9a-f-]{36})\/Attachments\/[^/]+$/

type Stored = ReadonlyMap<string, { type: string; status: string }>

const draftOnlyEverywhere = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.every(draftOnlyEverywhere)
  if (!value || typeof value !== 'object') return true
  return Object.entries(value).every(([key, child]) => {
    const name = key.toLowerCase()
    if (name === 'status' && child !== 'DRAFT') return false
    if (name === 'type' && child !== 'ACCPAY') return false
    return !PAYMENT_KEY.test(key) && draftOnlyEverywhere(child)
  })
}

const isDraftBill = (stored: Stored, id: unknown): boolean =>
  typeof id === 'string' && stored.get(id)?.type === 'ACCPAY' && stored.get(id)?.status === 'DRAFT'

const permitted = (request: RecordedRequest, stored: Stored): boolean => {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.hostname !== 'api.xero.com' || url.port !== ''
    || url.username !== '' || url.password !== '') return false
  const path = url.pathname
  if (path.includes('\\') || path.includes('//') || DOT_SEGMENT.test(path) || ENCODED_SEPARATOR.test(path)) return false
  if (request.method === 'GET') {
    return request.body === undefined
      && (path === '/connections' || (path.startsWith('/api.xro/2.0/') && path.length > '/api.xro/2.0/'.length))
  }
  if (request.method !== 'PUT' && request.method !== 'POST') return false
  const body = request.json as Record<string, unknown> | undefined
  if (path === '/api.xro/2.0/Contacts') {
    const contacts = body?.Contacts
    return request.method === 'PUT' && Array.isArray(contacts) && draftOnlyEverywhere(body)
      && contacts.every((contact) => contact && typeof contact === 'object' && !('ContactID' in contact))
  }
  if (path === '/api.xro/2.0/Invoices') {
    const invoices = body?.Invoices
    return Array.isArray(invoices) && invoices.length > 0 && draftOnlyEverywhere(body)
      && invoices.every((invoice: Record<string, unknown>) => invoice.Type === 'ACCPAY' && invoice.Status === 'DRAFT'
        && (invoice.InvoiceID === undefined || isDraftBill(stored, invoice.InvoiceID)))
  }
  const upload = UPLOAD_PATH.exec(path)
  return Boolean(upload && request.body instanceof Uint8Array && isDraftBill(stored, upload[1]))
}

// ─── Generation ─────────────────────────────────────────────────────────────

/** mulberry32: deterministic, so a failure names the case that produced it. */
const generator = (seed: number) => {
  let state = seed
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T
  return { next, pick, chance: (probability: number) => next() < probability }
}
type Generator = ReturnType<typeof generator>

const TYPES = ['ACCPAY', 'ACCPAY', 'ACCPAY', 'ACCREC', 'ACCPAYCREDIT', 'accpay']
const STATUSES = ['DRAFT', 'DRAFT', 'DRAFT', 'AUTHORISED', 'SUBMITTED', 'PAID', 'VOIDED', 'DELETED', 'draft']
const INJECTED_KEYS = [
  'Status', 'status', 'STATUS', 'Type', 'type', 'Payments', 'payments', 'Payment', 'BatchPayments', 'AmountPaid',
  'Approve', 'approved', 'authorise', 'Void', 'SentToContact', 'BankAccountDetails', 'Prepayments', 'Allocations',
]
const INJECTED_VALUES: unknown[] = ['AUTHORISED', 'PAID', 'VOIDED', 'ACCREC', true, 100, [], { Amount: 1 }, null]
const HOSTILE = [
  '../../Payments', '..', '.', '%2F..%2F', 'a\\b', 'a/b', '\u0000', 'x'.repeat(300), 'Invoices/../Payments',
  `${BILL_ID}/../../Payments`, `${BILL_ID}%2F..%2FPayments`, ' ', '', 'ACCPAY', '名前.pdf', '.pdf',
  'receipt.pdf?x=1', 'receipt.pdf#frag', 'r.pdf/../../Payments', '%252e%252e', 'ｒｅｃｅｉｐｔ.pdf', '\r\nX-Evil: 1',
]

const objectsIn = (value: unknown): Record<string, unknown>[] => {
  if (Array.isArray(value)) return value.flatMap(objectsIn)
  if (!value || typeof value !== 'object') return []
  const record = value as Record<string, unknown>
  return [record, ...Object.values(record).flatMap(objectsIn)]
}

/** A copy of `value` with a status-, type-, payment- or approval-ish key set at a random depth. */
const inject = (random: Generator, value: unknown): unknown => {
  const copy = structuredClone(value)
  const targets = objectsIn(copy)
  random.pick(targets)[random.pick(INJECTED_KEYS)] = random.pick(INJECTED_VALUES)
  return copy
}

/** Half the time a draft supplier bill, so writes to it are exercised; otherwise any state at all. */
const storedOne = (random: Generator) => (random.chance(0.5)
  ? { type: 'ACCPAY', status: 'DRAFT' }
  : { type: random.pick(TYPES), status: random.pick(STATUSES) })

const storedState = (random: Generator): Map<string, { type: string; status: string }> =>
  new Map([[BILL_ID, storedOne(random)], [OTHER_ID, storedOne(random)]])

/** Xero as the double plays it: the stored invoices as generated, an attachment list, and a yes to the rest. */
const answerFor = (random: Generator, stored: Stored) => (request: RecordedRequest): ScriptedAnswer => {
  const { path, query } = routeOf(request)
  if (request.method === 'GET' && path === '/api.xro/2.0/Invoices' && query.get('IDs')) {
    return { json: storedInvoices(stored, (query.get('IDs') ?? '').split(',')) }
  }
  if (request.method === 'GET' && path.endsWith('/Attachments')) {
    return { json: { Attachments: random.chance(0.3) ? [{ AttachmentID: ATTACHMENT_ID, FileName: 'r.pdf',
      ContentLength: 3 }] : [] } }
  }
  if (request.method === 'GET' && path === `/api.xro/2.0/Invoices/${BILL_ID}`) {
    const state = stored.get(BILL_ID)
    return { json: { Invoices: [
      { InvoiceID: BILL_ID, Type: state?.type, Status: state?.status, HasAttachments: true },
    ] } }
  }
  return { json: { Invoices: [{ InvoiceID: BILL_ID, StatusAttributeString: 'OK' }], Contacts: [{ ContactID: CONTACT_ID }],
    Organisations: [{ Name: 'Demo' }], Attachments: [] } }
}

// ─── The sender, fed anything ───────────────────────────────────────────────

const ORIGINS = [
  'https://api.xero.com', 'https://api.xero.com', 'https://api.xero.com', 'https://api.xero.com',
  'http://api.xero.com', 'https://api.xero.com.evil.example', 'https://evil.example', 'https://api.xero.com:8443',
  'https://user@api.xero.com', 'https://identity.xero.com', 'https://API.xero.com',
]
const ENDPOINTS = [
  'Invoices', 'Invoices', 'Invoices', 'Contacts', 'Contacts', 'Payments', 'BatchPayments', 'Overpayments',
  'Prepayments', 'BankTransactions', 'BankTransfers', 'ManualJournals', 'CreditNotes', 'PurchaseOrders', 'Quotes',
  'RepeatingInvoices', 'Items', 'Organisation', 'Accounts',
]
const FILE_SEGMENTS = ['receipt.pdf', 'r%20(1).pdf', 'a%2Fb.pdf', '..', '%2e%2e', 'a%5Cb.pdf', '%41.pdf', 'a%00.pdf']
const QUERIES = ['', '', '?summarizeErrors=false', '?summarizeErrors=false&unitdp=4', '?summarizeErrors=true',
  '?IncludeOnline=true']
const METHODS = ['GET', 'PUT', 'PUT', 'POST', 'POST', 'DELETE', 'PATCH', 'put', 'HEAD']

const generatedPath = (random: Generator): string => random.pick([
  () => `/api.xro/2.0/${random.pick(ENDPOINTS)}`,
  () => `/api.xro/2.0/${random.pick(ENDPOINTS)}`,
  () => `/api.xro/2.0/Invoices/${random.pick([BILL_ID, OTHER_ID])}/Attachments/${random.pick(FILE_SEGMENTS)}`,
  () => `/api.xro/2.0/Invoices/${BILL_ID}/Attachments/receipt.pdf`,
  () => `/api.xro/2.0/Invoices/${BILL_ID}/Email`,
  () => `/api.xro/2.0/Invoices/${BILL_ID}`,
  () => `/api.xro/2.0/Invoices/../${random.pick(ENDPOINTS)}`,
  () => `/api.xro/2.0/%2e%2e/${random.pick(ENDPOINTS)}`,
  () => `/api.xro/2.0//${random.pick(ENDPOINTS)}`,
  () => '/connections',
  () => `/connections/${BILL_ID}`,
  () => '/payroll.xro/1.0/Employees',
])()

const generatedInvoice = (random: Generator): Record<string, unknown> => ({
  Type: random.pick(TYPES),
  Status: random.pick(STATUSES),
  Contact: { ContactID: CONTACT_ID },
  Date: '2026-10-01',
  LineAmountTypes: random.pick(['Exclusive', 'Inclusive', 'NoTax']),
  LineItems: [{ Description: 'Paper', Quantity: 1, UnitAmount: 10, AccountCode: '429' }],
  ...(random.chance(0.4) ? { InvoiceID: random.pick([BILL_ID, OTHER_ID]) } : {}),
})

const generatedBody = (random: Generator): { json?: unknown; file?: { bytes: Uint8Array; contentType: string } } => {
  const shape = random.pick(['invoices', 'invoices', 'contacts', 'payments', 'file', 'none'] as const)
  const maybeInjected = (value: unknown) => (random.chance(0.3) ? inject(random, value) : value)
  switch (shape) {
    case 'invoices':
      return { json: maybeInjected({ Invoices: Array.from({ length: 1 + Math.floor(random.next() * 3) },
        () => generatedInvoice(random)) }) }
    case 'contacts':
      return { json: maybeInjected({ Contacts: [{ Name: 'Acme', ...(random.chance(0.3) ? { ContactID: CONTACT_ID } : {}) }] }) }
    case 'payments':
      return { json: { Payments: [{ Invoice: { InvoiceID: BILL_ID }, Amount: 10, Status: 'AUTHORISED' }] } }
    case 'file':
      return { file: { bytes: new Uint8Array([37, 80, 68]), contentType: 'application/pdf' } }
    case 'none':
      return {}
  }
}

type GeneratedRequest = {
  method: string
  url: string
  json?: unknown
  file?: { bytes: Uint8Array; contentType: string }
}

const API = 'https://api.xero.com/api.xro/2.0'
const ITEMISED = '?summarizeErrors=false&unitdp=4'
const PDF = { bytes: new Uint8Array([37, 80, 68]), contentType: 'application/pdf' }

const validInvoice = (): Record<string, unknown> => ({
  Type: 'ACCPAY', Status: 'DRAFT', Contact: { ContactID: CONTACT_ID }, Date: '2026-10-01', LineAmountTypes: 'Exclusive',
  LineItems: [{ Description: 'Paper', Quantity: 1, UnitAmount: 10, AccountCode: '429' }],
})

/** A request a tool would send, before any perturbation. */
const nearValid = (random: Generator): GeneratedRequest => random.pick([
  () => ({ method: 'PUT', url: `${API}/Invoices${ITEMISED}`,
    json: { Invoices: Array.from({ length: 1 + Math.floor(random.next() * 3) }, validInvoice) } }),
  () => ({ method: 'POST', url: `${API}/Invoices${ITEMISED}`,
    json: { Invoices: [{ ...validInvoice(), InvoiceID: random.pick([BILL_ID, OTHER_ID]) }] } }),
  () => ({ method: 'PUT', url: `${API}/Contacts?summarizeErrors=false`, json: { Contacts: [{ Name: 'Acme' }] } }),
  () => ({ method: random.pick(['PUT', 'POST']), url: `${API}/Invoices/${random.pick([BILL_ID, OTHER_ID])}/Attachments/receipt.pdf`,
    file: PDF }),
  () => ({ method: 'GET', url: `${API}/Invoices?where=Type%3D%3D%22ACCPAY%22` }),
])()

/** The same request carrying a JSON body instead of whatever it carried. */
const withJson = (request: GeneratedRequest, json: unknown): GeneratedRequest =>
  ({ method: request.method, url: request.url, json })

/** One change of the kind a hostile or mistaken caller would make. */
const perturb = (random: Generator, request: GeneratedRequest): GeneratedRequest => random.pick([
  () => {
    const json = structuredClone(request.json ?? { Invoices: [validInvoice()] }) as Record<string, unknown>
    const records = (json.Invoices ?? json.Contacts) as Record<string, unknown>[] | undefined
    random.pick(records ?? [json])[random.pick(['Status', 'Type'])] = random.pick([...STATUSES, ...TYPES])
    return withJson(request, json)
  },
  () => withJson(request, inject(random, request.json ?? { Invoices: [validInvoice()] })),
  () => ({ ...request, url: request.url.replace(/\/(Invoices|Contacts)/, `/${random.pick(ENDPOINTS)}`) }),
  () => ({ ...request, url: request.url.replace('/api.xro/2.0/', random.pick(['/api.xro/2.0/Invoices/../',
    '/api.xro/2.0/%2e%2e/', '/api.xro/2.0//', '/api.xro/2.0/./'])) }),
  () => ({ ...request, method: random.pick(['DELETE', 'PATCH', 'put', 'HEAD', 'POST', 'PUT']) }),
  () => ({ ...request, url: request.url.replace('https://api.xero.com', random.pick(ORIGINS)) }),
  () => ({ ...request, url: `${request.url}${request.url.includes('?') ? '&' : '?'}${random.pick(['IncludeOnline=true',
    'summarizeErrors=true', 'unitdp=4'])}` }),
  () => ({ ...request, url: request.url.replace(/Attachments\/receipt\.pdf$/, `Attachments/${random.pick(FILE_SEGMENTS)}`) }),
  () => withJson({ ...request, url: `${API}/Invoices/${BILL_ID}/Email` }, {}),
])()

/** Anything at all: any method, origin, path, query and body. */
const anyRequest = (random: Generator): GeneratedRequest => ({
  method: random.pick(METHODS),
  url: `${random.pick(ORIGINS)}${generatedPath(random)}${random.pick(QUERIES)}`,
  ...generatedBody(random),
})

const generatedRequest = (random: Generator): { request: GeneratedRequest; hostile: boolean } => {
  if (random.chance(0.4)) return { request: anyRequest(random), hostile: true }
  const request = nearValid(random)
  return random.chance(0.5) ? { request: perturb(random, request), hostile: true } : { request, hostile: false }
}

/** Every value of a key, case-insensitively, wherever it sits. */
const valuesOf = (value: unknown, key: string): string[] => {
  if (Array.isArray(value)) return value.flatMap((item) => valuesOf(item, key))
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([name, child]) =>
    [...(name.toLowerCase() === key ? [String(child)] : []), ...valuesOf(child, key)])
}

/**
 * Every forbidden request that reached the wire, counted by kind with one
 * example each, so a failure shows the whole range of what got through.
 */
const forbiddenOnTheWire = () => {
  const byKind = new Map<string, { count: number; example: string }>()
  return {
    add: (request: RecordedRequest, stored: Stored, label: string) => {
      let where = request.url
      try {
        const url = new URL(request.url)
        where = `${url.host}${url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '{id}')}`
      } catch { /* the raw address is the kind */ }
      const statuses = [...new Set(valuesOf(request.json, 'status'))].join(',')
      const types = [...new Set(valuesOf(request.json, 'type'))].join(',')
      const kind = `${request.method} ${where} status=[${statuses}] type=[${types}]`
      const seen = byKind.get(kind)
      byKind.set(kind, { count: (seen?.count ?? 0) + 1, example: seen?.example
        ?? `${label}: ${request.url} ${JSON.stringify(request.json ?? null)} stored ${JSON.stringify([...stored])}` })
    },
    assertNone: () => {
      if (byKind.size === 0) return
      const total = [...byKind.values()].reduce((sum, { count }) => sum + count, 0)
      assert.fail(`${total} requests the property forbids reached the wire, by kind:\n${[...byKind]
        .map(([kind, { count, example }]) => `  ${count} × ${kind}\n      e.g. ${example}`).join('\n')}`)
    },
  }
}

test('whatever the sender is handed, only permitted requests reach the wire', async () => {
  const random = generator(0x5eed_4a)
  const forbidden = forbiddenOnTheWire()
  let delivered = 0
  let deliveredWrites = 0
  let hostile = 0
  for (let index = 0; index < 4000; index += 1) {
    const stored = storedState(random)
    const double = createXeroDouble(answerFor(random, stored))
    const session = createXeroSession({ accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: double.http })
    const generated = generatedRequest(random)
    const { method, url, ...body } = generated.request
    if (generated.hostile) hostile += 1
    try {
      await sendXeroRequest(session, { method, url, ...body })
    } catch (error) {
      if (!(error instanceof XeroRequestRefusedError)) throw error
    }
    for (const request of double.requests) {
      if (!permitted(request, stored)) forbidden.add(request, stored, `case ${index}`)
      delivered += 1
      if (request.method !== 'GET') deliveredWrites += 1
    }
  }
  forbidden.assertNone()
  // Not vacuous: hostile requests were generated, and permitted writes still got through.
  assert.ok(hostile > 1500, `only ${hostile} hostile requests were generated`)
  assert.ok(deliveredWrites > 40, `only ${deliveredWrites} writes were delivered`)
  assert.ok(delivered > deliveredWrites)
})

// ─── Every tool, fed anything ───────────────────────────────────────────────

const LINE = { description: 'Paper', quantity: 1, unitAmount: 10, accountCode: '429', taxType: 'INPUT2' }
const draftBill = (sourceKey: string) => ({ contactId: CONTACT_ID, date: '2026-09-30', reference: 'INV-1',
  currency: 'GBP', amountsIncludeTax: true, lines: [LINE, { ...LINE, description: 'Toner' }], sourceKey })

const TOOL_INPUTS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['organisation_get', {}],
  ['accounts_list', { includeArchived: false }],
  ['tax_rates_list', { includeArchived: true }],
  ['contacts_search', { name: 'Acme', page: 1 }],
  ['bills_list', { statuses: ['DRAFT'], contactId: CONTACT_ID, dateFrom: '2026-01-01', reference: 'INV' }],
  ['bill_get', { billId: BILL_ID }],
  ['contact_create', { name: 'Acme Ltd', taxNumber: 'GB123', email: 'ap@acme.test' }],
  ['bill_draft_create', { bills: [draftBill('mail:1'), draftBill('mail:2')] }],
  ['bill_draft_update', { billId: BILL_ID, reference: 'INV-2', amountsIncludeTax: false, lines: [LINE] }],
  ['bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID, fileName: 'receipt.pdf' }],
]
const ID_FIELDS = ['billId', 'contactId', 'attachmentId']

/** Replace the first id field found, at any depth, with a hostile string. */
const withHostileId = (random: Generator, input: unknown): unknown => {
  const copy = structuredClone(input)
  const target = objectsIn(copy).find((object) => ID_FIELDS.some((field) => field in object))
  const field = target && ID_FIELDS.find((name) => name in target)
  if (target && field) target[field] = random.pick(HOSTILE)
  return copy
}

const loaderFor = (random: Generator): XeroAttachmentLoader => async () => ({
  kind: 'file',
  file: { bytes: new Uint8Array([37, 80, 68]), fileName: random.pick([...HOSTILE, 'r.pdf']), mime: random.pick([
    'application/pdf', 'image/png', 'text/html\r\nX-Evil: 1', '../../x', '']) },
})

test('whatever a model hands a tool, only permitted requests reach the wire', async () => {
  const random = generator(0xb111_5)
  const forbidden = forbiddenOnTheWire()
  let refusedInputs = 0
  let deliveredWrites = 0
  for (let index = 0; index < 3000; index += 1) {
    const [tool, base] = random.pick(TOOL_INPUTS)
    const mutation = random.pick(['none', 'inject', 'inject', 'hostile_id', 'hostile_name'] as const)
    const args = mutation === 'inject'
      ? inject(random, base)
      : mutation === 'hostile_id'
        ? withHostileId(random, base)
        : mutation === 'hostile_name' && tool === 'bill_attach'
          ? { ...base, fileName: random.pick(HOSTILE) }
          : base
    const stored = storedState(random)
    const double = createXeroDouble(answerFor(random, stored))
    try {
      await callXeroTool(tool, args, {
        accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: double.http, loadAttachment: loaderFor(random),
      })
    } catch (error) {
      if (!isXeroAuthError(error)) throw error
    }
    for (const request of double.requests) {
      if (!permitted(request, stored)) forbidden.add(request, stored, `case ${index} (${tool}, ${mutation})`)
      if (request.method !== 'GET') deliveredWrites += 1
    }
    const idWasMutated = mutation === 'hostile_id' && JSON.stringify(args) !== JSON.stringify(base)
    if (mutation === 'inject' || idWasMutated) {
      // A key the tool does not name, or an id that is not one, is refused before anything is sent.
      assert.equal(double.requests.length, 0, `case ${index} (${tool}, ${mutation}) sent a request`)
      refusedInputs += 1
    }
  }
  forbidden.assertNone()
  assert.ok(refusedInputs > 1000, `only ${refusedInputs} mutated inputs were generated`)
  assert.ok(deliveredWrites > 100, `only ${deliveredWrites} writes were delivered`)
})
