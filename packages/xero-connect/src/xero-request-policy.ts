/**
 * The request allow-list of Nessie's Xero connector (docs/standards/xero.md →
 * "The allow-list"). `sendXeroRequest` calls it for every request before a
 * socket opens, with the body exactly as it will be sent and, for a write that
 * names an existing invoice, that invoice as Xero stored it a moment before.
 *
 * It passes reads, contact creation, draft supplier bills and files on draft
 * supplier bills. Everything else throws: there is no approve, authorise,
 * void, delete, email or payment request it lets through, whatever a caller
 * builds.
 */

export const XERO_API_ORIGIN = 'https://api.xero.com'
export const XERO_ACCOUNTING_PATH = '/api.xro/2.0'
export const XERO_CONNECTIONS_PATH = '/connections'

/**
 * The largest file one upload carries. Xero states 25 MB per attachment, but
 * every request is capped at 10 MB and an upload's body is the file itself.
 */
export const XERO_ATTACHMENT_MAX_BYTES = 10_000_000

/** Xero's own advice for one batch; the tools send at most twenty bills. */
const MAX_RECORDS_PER_WRITE = 50
const MAX_FILE_NAME_LENGTH = 255

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** A Xero id in the lower-case form Xero returns and the builders write. */
export const isXeroGuid = (value: unknown): value is string =>
  typeof value === 'string' && GUID.test(value)

export type XeroStoredInvoice = { type: string; status: string }

/** Existing invoices as Xero stored them, read just before a write, keyed by InvoiceID. */
export type XeroStoredInvoices = ReadonlyMap<string, XeroStoredInvoice>

/**
 * Why a request was not sent. `stored` is set when an existing invoice
 * decided it: the invoice as Xero holds it, or `missing` when Xero has none.
 */
export class XeroRequestRefusedError extends Error {
  override readonly name = 'XeroRequestRefusedError'

  constructor(
    readonly reason: string,
    readonly stored: XeroStoredInvoice | 'missing' | null = null,
  ) {
    super(`Nessie does not send this request to Xero: ${reason}.`)
  }
}

const refuse = (reason: string, stored: XeroStoredInvoice | 'missing' | null = null): never => {
  throw new XeroRequestRefusedError(reason, stored)
}

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isPrimitive = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'boolean'
  || (typeof value === 'number' && Number.isFinite(value))

// ─── The address ────────────────────────────────────────────────────────────

/** Unreserved, sub-delimiter, `:`, `@`, `/` and `%`: a path that needs no re-encoding. */
const CANONICAL_PATH = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/]*$/
/** An empty segment, a dot segment, or a percent-encoded dot, slash or backslash. */
const AMBIGUOUS_PATH = [/\/\//, /(^|\/)\.{1,2}(\/|$)/, /%2e/i, /%2f/i, /%5c/i]

type Target = { path: string; query: URLSearchParams }

const parseTarget = (url: string): Target => {
  if (typeof url !== 'string' || !url.startsWith(`${XERO_API_ORIGIN}/`)) {
    refuse('only https://api.xero.com is reached')
  }
  if (url.includes('#')) refuse('an address with a fragment is not sent')
  const rest = url.slice(XERO_API_ORIGIN.length)
  const queryAt = rest.indexOf('?')
  const rawPath = queryAt === -1 ? rest : rest.slice(0, queryAt)
  if (!CANONICAL_PATH.test(rawPath) || AMBIGUOUS_PATH.some((pattern) => pattern.test(rawPath))) {
    refuse('the path is not in canonical form')
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return refuse('the address does not parse')
  }
  // The parser must not have changed the path: what was checked is what is sent.
  if (
    parsed.protocol !== 'https:' || parsed.hostname !== 'api.xero.com' || parsed.port !== ''
    || parsed.username !== '' || parsed.password !== '' || parsed.pathname !== rawPath
  ) {
    refuse('only https://api.xero.com is reached')
  }
  return { path: rawPath, query: parsed.searchParams }
}

/** Every parameter is one the builders send, once, with the value they send. */
const assertQuery = (query: URLSearchParams, allowed: Readonly<Record<string, string>>): void => {
  const seen = new Set<string>()
  for (const [key, value] of query) {
    if (seen.has(key)) refuse(`the parameter ${key} is repeated`)
    seen.add(key)
    if (allowed[key] !== value) refuse(`the parameter ${key}=${value} is not sent`)
  }
}

// ─── Writes ─────────────────────────────────────────────────────────────────

type WriteRoute =
  | { kind: 'contacts' }
  | { kind: 'invoices' }
  | { kind: 'attachment'; invoiceId: string }

const ATTACHMENT_PATH = /^\/api\.xro\/2\.0\/Invoices\/([^/]+)\/Attachments\/([^/]+)$/
const UNSAFE_FILE_NAME = /[\u0000-\u001f\u007f/\\%]/

/** A file name segment that decodes to one plain name and is encoded exactly as the sender encodes. */
export const decodeAttachmentName = (raw: string): string => {
  let name: string
  try {
    name = decodeURIComponent(raw)
  } catch {
    return refuse('the file name is not valid percent-encoding')
  }
  if (
    name.length === 0 || name.length > MAX_FILE_NAME_LENGTH || name === '.' || name === '..'
    || UNSAFE_FILE_NAME.test(name) || encodeURIComponent(name) !== raw
  ) {
    refuse('the file name is not a plain file name')
  }
  return name
}

const matchWriteRoute = (path: string): WriteRoute | null => {
  if (path === `${XERO_ACCOUNTING_PATH}/Contacts`) return { kind: 'contacts' }
  if (path === `${XERO_ACCOUNTING_PATH}/Invoices`) return { kind: 'invoices' }
  const attachment = ATTACHMENT_PATH.exec(path)
  if (!attachment || !isXeroGuid(attachment[1])) return null
  decodeAttachmentName(attachment[2] ?? '')
  return { kind: 'attachment', invoiceId: attachment[1] }
}

const onlyKeys = (value: JsonRecord, allowed: ReadonlySet<string>, what: string): void => {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) refuse(`${what} may not carry ${key}`)
  }
}

const recordsOf = (body: unknown, collection: 'Contacts' | 'Invoices'): JsonRecord[] => {
  if (!isRecord(body)) return refuse('a write carries one JSON object')
  onlyKeys(body, new Set([collection]), 'the body')
  const list = body[collection]
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_RECORDS_PER_WRITE) {
    return refuse(`${collection} must hold one to ${MAX_RECORDS_PER_WRITE} records`)
  }
  return list.map((item) => (isRecord(item) ? item : refuse(`every one of ${collection} is an object`)))
}

const CONTACT_KEYS: ReadonlySet<string> = new Set(['Name', 'TaxNumber', 'EmailAddress'])

const assertContactsWrite = (method: string, query: URLSearchParams, body: unknown): void => {
  if (method !== 'PUT') refuse('contacts are created, never changed')
  assertQuery(query, { summarizeErrors: 'false' })
  for (const contact of recordsOf(body, 'Contacts')) {
    onlyKeys(contact, CONTACT_KEYS, 'a contact')
    if (typeof contact.Name !== 'string' || contact.Name.trim() === '') refuse('a contact has a name')
    for (const value of Object.values(contact)) {
      if (typeof value !== 'string') refuse('a contact holds text only')
    }
  }
}

const INVOICE_KEYS: ReadonlySet<string> = new Set([
  'InvoiceID', 'Type', 'Status', 'Contact', 'Date', 'DueDate', 'InvoiceNumber', 'CurrencyCode',
  'LineAmountTypes', 'LineItems',
])
const INVOICE_TEXT_KEYS = ['Date', 'DueDate', 'InvoiceNumber', 'CurrencyCode'] as const
const LINE_KEYS: ReadonlySet<string> = new Set(['Description', 'Quantity', 'UnitAmount', 'AccountCode', 'TaxType'])
const LINE_AMOUNT_TYPES: ReadonlySet<unknown> = new Set(['Exclusive', 'Inclusive'])

const assertStoredDraftBill = (stored: XeroStoredInvoices | undefined, invoiceId: string): void => {
  const current = stored?.get(invoiceId)
  if (!current) return refuse('the invoice it writes to was not found when read first', 'missing')
  if (current.type !== 'ACCPAY' || current.status !== 'DRAFT') {
    refuse('only a supplier bill that is still a draft is written to', current)
  }
}

const assertBillShape = (invoice: JsonRecord): void => {
  onlyKeys(invoice, INVOICE_KEYS, 'a bill')
  if (invoice.Type !== 'ACCPAY') refuse('only supplier bills (ACCPAY) are written')
  if (invoice.Status !== 'DRAFT') refuse('only drafts are written')
  if (invoice.LineAmountTypes !== undefined && !LINE_AMOUNT_TYPES.has(invoice.LineAmountTypes)) {
    refuse('a bill states its amounts as Exclusive or Inclusive')
  }
  for (const key of INVOICE_TEXT_KEYS) {
    if (invoice[key] !== undefined && typeof invoice[key] !== 'string') refuse(`a bill's ${key} is text`)
  }
  if (invoice.Contact !== undefined) {
    if (!isRecord(invoice.Contact)) return refuse('a bill names its contact by id')
    onlyKeys(invoice.Contact, new Set(['ContactID']), 'a bill contact')
    if (!isXeroGuid(invoice.Contact.ContactID)) refuse('a bill names its contact by id')
  }
  if (invoice.LineItems === undefined) return
  if (!Array.isArray(invoice.LineItems)) return refuse('a bill holds a list of lines')
  for (const line of invoice.LineItems) {
    if (!isRecord(line)) return refuse('every bill line is an object')
    onlyKeys(line, LINE_KEYS, 'a bill line')
    if (!Object.values(line).every(isPrimitive)) refuse('a bill line holds plain values only')
  }
}

const assertInvoicesWrite = (
  method: string,
  query: URLSearchParams,
  body: unknown,
  stored: XeroStoredInvoices | undefined,
): void => {
  assertQuery(query, { summarizeErrors: 'false', unitdp: '4' })
  for (const invoice of recordsOf(body, 'Invoices')) {
    assertBillShape(invoice)
    if (method === 'PUT') {
      // PUT only creates. An update goes by POST so its bill is read first.
      if (invoice.InvoiceID !== undefined) refuse('a new bill names no existing invoice')
      continue
    }
    if (!isXeroGuid(invoice.InvoiceID)) return refuse('a change names the bill it changes')
    assertStoredDraftBill(stored, invoice.InvoiceID)
  }
}

const assertAttachmentWrite = (
  invoiceId: string,
  query: URLSearchParams,
  body: unknown,
  stored: XeroStoredInvoices | undefined,
): void => {
  if ([...query.keys()].length > 0) refuse('a file upload takes no parameters')
  if (!(body instanceof Uint8Array) || body.byteLength === 0 || body.byteLength > XERO_ATTACHMENT_MAX_BYTES) {
    refuse('the file is empty or larger than Xero accepts')
  }
  assertStoredDraftBill(stored, invoiceId)
}

// ─── The gate ───────────────────────────────────────────────────────────────

/**
 * Throws `XeroRequestRefusedError` unless the request is one Nessie sends.
 * `body` is the parsed JSON about to be sent, or the file's bytes for an
 * upload; `stored` holds every invoice a write names, as just read from Xero.
 */
export const assertXeroRequestAllowed = (
  method: string,
  url: string,
  body: unknown,
  stored?: XeroStoredInvoices,
): void => {
  const target = parseTarget(url)
  if (method === 'GET') {
    if (body !== undefined) refuse('a read carries no body')
    if (target.path === XERO_CONNECTIONS_PATH && [...target.query.keys()].length === 0) return
    if (target.path.startsWith(`${XERO_ACCOUNTING_PATH}/`) && target.path.length > XERO_ACCOUNTING_PATH.length + 1) {
      return
    }
    refuse('only the Accounting API and the connections list are read')
  }
  if (method !== 'PUT' && method !== 'POST') refuse(`the method ${method.slice(0, 16)} is never sent`)
  const route = matchWriteRoute(target.path)
  if (!route) return refuse('only contacts, draft supplier bills and their files are written')
  switch (route.kind) {
    case 'contacts':
      return assertContactsWrite(method, target.query, body)
    case 'invoices':
      return assertInvoicesWrite(method, target.query, body, stored)
    case 'attachment':
      return assertAttachmentWrite(route.invoiceId, target.query, body, stored)
  }
}
