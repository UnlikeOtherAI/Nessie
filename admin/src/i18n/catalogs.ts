import type { Language } from './languages'
import { isLanguage } from './languages'
import type { LocaleNamespaces } from './namespaces'
import { loadNodeLocaleCatalog, resolveLocaleCatalogUrl } from './locale-catalog-loader'

export type LocaleCatalog = LocaleNamespaces

export type CatalogResponse = Pick<Response, 'ok' | 'status' | 'json'>

export type CatalogLoaderOptions = {
  resolveUrl?: (language: Language) => string | null
  fetchImpl?: (input: string) => Promise<CatalogResponse>
  readNodeCatalog?: ((language: Language) => Promise<unknown>) | null
  targetWindow?: EventTarget | null
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isLocaleCatalog = (value: unknown): value is LocaleCatalog =>
  isPlainObject(value)
  && Object.keys(value).length > 0
  && Object.values(value).every(isPlainObject)

const dispatchPreloadError = (target: EventTarget | null | undefined, error: Error): void => {
  if (!target || typeof target.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return
  const event = Object.assign(
    new CustomEvent('vite:preloadError', { cancelable: true, detail: error }),
    { payload: error },
  )
  target.dispatchEvent(event)
}

const defaultWindow = (): EventTarget | null =>
  typeof window !== 'undefined' ? window : null

/**
 * Loads one language's merged namespace JSON catalog on demand.
 * In browser/Vite builds it fetches the static fingerprinted JSON asset once per
 * language; under Node `tsx` tests without Vite it reads the JSON files from disk.
 */
export const createCatalogLoader = ({
  resolveUrl = resolveLocaleCatalogUrl,
  fetchImpl = (input) => fetch(input),
  readNodeCatalog = loadNodeLocaleCatalog,
  targetWindow,
}: CatalogLoaderOptions = {}): ((language: Language) => Promise<LocaleCatalog>) => {
  const inFlight = new Map<Language, Promise<LocaleCatalog>>()

  return (language: Language): Promise<LocaleCatalog> => {
    if (!isLanguage(language)) {
      return Promise.reject(new Error(`Unsupported language ${String(language)}`))
    }
    const existing = inFlight.get(language)
    if (existing) return existing

    const request = (async (): Promise<LocaleCatalog> => {
      const url = resolveUrl(language)
      if (!url) {
        if (readNodeCatalog) {
          const catalog = await readNodeCatalog(language)
          if (!isLocaleCatalog(catalog)) {
            throw new Error(`Invalid locale catalog payload for ${language}`)
          }
          return catalog
        }
        const missingUrlError = new Error(`Unable to preload locale catalog ${language}: missing catalog URL`)
        dispatchPreloadError(targetWindow === undefined ? defaultWindow() : targetWindow, missingUrlError)
        throw missingUrlError
      }

      try {
        const response = await fetchImpl(url)
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        const parsed: unknown = await response.json()
        if (!isLocaleCatalog(parsed)) {
          throw new Error('Invalid locale catalog shape')
        }
        return parsed
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        const preloadError = new Error(`Unable to preload locale catalog ${language}: ${detail}`, { cause: error })
        dispatchPreloadError(targetWindow === undefined ? defaultWindow() : targetWindow, preloadError)
        throw preloadError
      }
    })().catch((error: unknown) => {
      if (inFlight.get(language) === request) inFlight.delete(language)
      throw error
    })

    inFlight.set(language, request)
    return request
  }
}

export const loadCatalog = createCatalogLoader()
