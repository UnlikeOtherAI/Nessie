/** Xero credential destination and request validity checks. */

export const XERO_API_ORIGIN = 'https://api.xero.com'
export const XERO_ACCOUNTING_PATH = '/api.xro/2.0'
export const XERO_CONNECTIONS_PATH = '/connections'

/**
 * The largest file one upload carries. Xero states 25 MB per attachment, but
 * every request is capped at 10 MB and an upload's body is the file itself.
 */
export const XERO_ATTACHMENT_MAX_BYTES = 10_000_000

/** Maximum attachment filename length. */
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

export const assertStoredDraftBill = (stored: XeroStoredInvoices | undefined, invoiceId: string): void => {
  const current = stored?.get(invoiceId)
  if (!current) return refuse('the invoice it writes to was not found when read first', 'missing')
  if (current.type !== 'ACCPAY' || current.status !== 'DRAFT') {
    refuse('only a supplier bill that is still a draft is written to', current)
  }
}

/** Validate transport shape and credential destination, without accounting policy restrictions. */
export const assertXeroRequestAllowed = (method: string, url: string, body: unknown): void => {
  const target = parseTarget(url)
  if (!new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'POST', 'PATCH', 'DELETE']).has(method)) {
    refuse('the HTTP method is not valid')
  }
  if (target.path === XERO_CONNECTIONS_PATH) {
    if (method !== 'GET' || body !== undefined || [...target.query.keys()].length > 0) {
      refuse('the connections list is read without a body or parameters')
    }
    return
  }
  if (!target.path.startsWith(`${XERO_ACCOUNTING_PATH}/`)
    || target.path.length <= XERO_ACCOUNTING_PATH.length + 1) {
    refuse('the connection reaches the Accounting API only')
  }
  if ((method === 'GET' || method === 'HEAD') && body !== undefined) refuse('a read carries no body')
  const attachment = ATTACHMENT_PATH.exec(target.path)
  if (attachment) {
    if (!isXeroGuid(attachment[1])) refuse('the attachment names a valid invoice id')
    decodeAttachmentName(attachment[2] ?? '')
  }
  if (body instanceof Uint8Array) {
    if (!attachment || body.byteLength === 0 || body.byteLength > XERO_ATTACHMENT_MAX_BYTES) {
      refuse('the file is empty, oversized or has no attachment destination')
    }
  } else if (body !== undefined && !isRecord(body)) {
    refuse('a JSON write carries one object')
  } else if (attachment && method !== 'GET' && method !== 'DELETE' && !(body instanceof Uint8Array)) {
    refuse('an attachment upload carries bytes')
  }
}
