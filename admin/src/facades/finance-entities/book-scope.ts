import { createContext, useCallback, useContext } from 'react'
import type { ApiClient } from '@nessie/client-core'

/**
 * Which business the cash book, bank, supplier, receipt and ledger pages read and write.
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

const bookPath = /^\/api\/v1\/finance\/(?:cash|general-ledger|bank-connections|expense-review)(?=[/?]|$)/

/** Names the business on a request for its books. Every other address is returned as it is. */
export const financeBookPath = (path: string, entityId: string | null): string =>
  entityId !== null && bookPath.test(path) ? withFinanceEntityParam(path, entityId, true) : path

type FinanceBookClient = ApiClient & { readonly financeBook?: string }

/**
 * The API client the Finance pages use, naming the selected business on every request for its books.
 * `isDefault` keeps the retry slots of the default business the same as before a second one existed.
 */
export function financeBookClient(api: ApiClient, entityId: string | null, isDefault: boolean): ApiClient {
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
    ...(!isDefault && { financeBook: entityId }),
  }
  return client
}

/** The business a write to this path belongs to, or null for the default one. */
export const financeBookOf = (api: ApiClient, path: string): string | null =>
  bookPath.test(path) ? (api as FinanceBookClient).financeBook ?? null : null

/** For a file the browser fetches directly instead of through the API client. */
export function useFinanceBookPath(): (path: string) => string {
  const { entityId } = useFinanceBookScope()
  return useCallback((path: string) => financeBookPath(path, entityId), [entityId])
}
