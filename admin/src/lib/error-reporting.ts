import * as Sentry from '@sentry/browser'
import { isSharedDocumentLocation } from './shared-document-location'

type ErrorKind = 'javascript' | 'promise' | 'react' | 'query' | 'mutation' | 'navigation'
export type ErrorReporter = (error: unknown, kind: ErrorKind) => void

const redactLinkText = (value: string) => value
  .replace(/(\/(?:shared|api\/shared-documents)\/)[^/?#\s"'<>\\]+/gi, '$1[redacted]')
  .replace(/(%2f(?:shared|api%2fshared-documents)%2f)(?:(?!%2f|%3f|%23)[^&\s"'<>\\])+/gi, '$1[redacted]')

const redactSharedLinks = <T,>(payload: T): T => {
  const seen = new WeakMap<object, unknown>()
  const scrub = (item: unknown): unknown => {
    if (typeof item === 'string') return redactLinkText(item)
    if (!item || typeof item !== 'object') return item
    if (seen.has(item)) return seen.get(item)
    if (item instanceof URL) return redactLinkText(item.href)
    if (Array.isArray(item)) {
      const result: unknown[] = []
      seen.set(item, result)
      for (const value of item) result.push(scrub(value))
      return result
    }
    if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return item
    const result: Record<string, unknown> = Object.create(null)
    seen.set(item, result)
    for (const [key, value] of Object.entries(item)) result[redactLinkText(key)] = scrub(value)
    return result
  }
  return scrub(payload) as T
}

/** The standard SDK owns stacks, breadcrumbs, deduplication and global handlers. */
export const browserErrorOptions = (dsn: string, release?: string): Sentry.BrowserOptions => ({
  dsn,
  release,
  beforeSend: redactSharedLinks,
  beforeBreadcrumb: redactSharedLinks,
  integrations: [
    Sentry.httpClientIntegration({ failedRequestStatusCodes: [[400, 599]] }),
    Sentry.captureConsoleIntegration({ levels: ['error', 'assert'] }),
  ],
})

export const reportError: ErrorReporter = (error, kind) => {
  Sentry.captureException(error, { tags: { 'error.kind': kind } })
}

export const reportPageNotFound = (): void => {
  Sentry.captureMessage('Page not found', {
    level: 'warning',
    tags: { 'http.status_code': 404 },
  })
}

/** One reporter for the hosted page in browsers and all native WebViews. */
export const installErrorReporting = (dsn: string | undefined): ErrorReporter => {
  // The recipient's URL is itself the credential. Keep it out of diagnostics.
  if (!dsn || !import.meta.env.PROD || isSharedDocumentLocation(window.location.pathname)) return () => undefined
  Sentry.init(browserErrorOptions(dsn, import.meta.env.VITE_SENTRY_RELEASE))
  return reportError
}
