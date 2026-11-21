import * as Sentry from '@sentry/browser'
import { isSharedDocumentLocation } from './shared-document-location'

type ErrorKind = 'javascript' | 'promise' | 'react' | 'query' | 'mutation' | 'navigation'
export type ErrorReporter = (error: unknown, kind: ErrorKind) => void

/** The standard SDK owns stacks, breadcrumbs, deduplication and global handlers. */
export const browserErrorOptions = (dsn: string, release?: string): Sentry.BrowserOptions => ({
  dsn,
  release,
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
