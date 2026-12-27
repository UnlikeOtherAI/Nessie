import { createContext, useCallback, useContext } from 'react'
import type { ApiClient } from '@nessie/client-core'

/**
 * Which business the cash book, bank, supplier, receipt, ledger and payroll pages read and write.
 *
 * Each business keeps its own books. The team's default business is what the server uses when a
 * request names none, so `entityId: null` means "the default business", and `''` means the address
 * asked for a business that cannot be named: the server refuses it instead of showing another one.
 */
type FinanceBookScope = {
  readonly entityId: string | null
  /** False while the business is still being looked up. Nothing reads the books until it is known. */
  readonly ready: boolean
}

export const FinanceBookScopeContext = createContext<FinanceBookScope>({ entityId: null, ready: true })

export const useFinanceBookScope = (): FinanceBookScope => useContext(FinanceBookScopeContext)

export function withFinanceEntityParam(
  path: string,
  entityId: string | null | undefined,
  preserveEmpty = false,
): string {
  if (!entityId && !preserveEmpty) return path
  const [pathname, rawSearch = ''] = path.split('?')
  const params = new URLSearchParams(rawSearch)
  params.set('entityId', entityId ?? '')
  return `${pathname}?${params.toString()}`
}

// Payroll is listed route by route: time, imports, calculation, country facts and detail requests take
// no business, and several of them refuse a request that names one.
const bookPath = new RegExp('^/api/v1/finance/(?:'
  + '(?:cash|general-ledger|bank-connections|expense-review)(?=[/?]|$)'
  + '|payroll(?:/(?:access|setup|commands))?(?=[?]|$)'
  + '|payroll/(?:periods|months|payslips)/)')

/**
 * Names the business on a request for its books. Every other address is returned as it is, and so is
 * one that already names a business, such as a receipt review naming the receipt's own.
 */
export const financeBookPath = (path: string, entityId: string | null): string =>
  entityId !== null && bookPath.test(path) && !/[?&]entityId=/.test(path)
    ? withFinanceEntityParam(path, entityId, true) : path

const uuid = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i

/**
 * Whether an address points at one record of a business's books, such as one account, pay run or saved
 * receipt. Such an address has to name its business, so a copy of it opens the same books anywhere.
 */
export function isFinanceRecordAddress(pathname: string, search: string): boolean {
  if (!/^\/(?:finance\/live|admin\/finance)(?:\/|$)/.test(pathname)) return false
  // A CRM client, the compliance calendar and a person's own pages are not one business's records.
  if (/^\/finance\/live\/(?:clients|compliance|me)(?:\/|$)/.test(pathname)) return false
  const query = new URLSearchParams(search)
  if (query.has('entityId')) return false
  if (pathname.split('/').some(segment => uuid.test(segment))) return true
  // A bank's consent return names its business itself, or has none to name.
  return [...query].some(([name, value]) => name !== 'bankReturn' && uuid.test(value))
}

type FinanceBookClient = ApiClient & { readonly financeBook?: string }

/**
 * The API client the Finance pages use, naming the selected business on every request for its books.
 * `entityId` is null only while the team keeps no named businesses, or none could be looked up.
 */
export function financeBookClient(api: ApiClient, entityId: string | null): ApiClient {
  if (entityId === null) return api
  const named = (path: string) => financeBookPath(path, entityId)
  const client: FinanceBookClient = {
    delete: (path, ...rest) => api.delete(named(path), ...rest),
    get: (path, ...rest) => api.get(named(path), ...rest),
    getPage: (path, ...rest) => api.getPage(named(path), ...rest),
    postPage: (path, ...rest) => api.postPage(named(path), ...rest),
    patch: (path, ...rest) => api.patch(named(path), ...rest),
    post: (path, ...rest) => api.post(named(path), ...rest),
    put: (path, ...rest) => api.put(named(path), ...rest),
    financeBook: entityId,
  }
  return client
}

/**
 * The business a write to this path is made for, the default one included, or null when there is none to
 * name. A retry is bound to it, so it stays with its books whichever business is the default by then.
 */
export const financeBookOf = (api: ApiClient, path: string): string | null =>
  bookPath.test(path) ? (api as FinanceBookClient).financeBook ?? null : null

/** For a file the browser fetches directly instead of through the API client. */
export function useFinanceBookPath(): (path: string) => string {
  const { entityId } = useFinanceBookScope()
  return useCallback((path: string) => financeBookPath(path, entityId), [entityId])
}
