import { isSharedDocumentLocation } from './shared-document-location'

type ErrorKind = 'javascript' | 'promise' | 'react' | 'query' | 'mutation' | 'navigation'
export type ErrorReporter = (error: unknown, kind: ErrorKind) => void

type PendingReport =
  | { type: 'error'; error: unknown; kind: ErrorKind }
  | { type: 'notFound' }

const MAX_BUFFERED_REPORTS = 20

let active = false
let loaded: typeof import('./error-reporting') | null = null
const pending: PendingReport[] = []

const enqueue = (entry: PendingReport): void => {
  if (!active || pending.length >= MAX_BUFFERED_REPORTS) return
  pending.push(entry)
}

export const reportError: ErrorReporter = (error, kind) => {
  if (loaded) {
    loaded.reportError(error, kind)
    return
  }
  enqueue({ type: 'error', error, kind })
}

export const reportPageNotFound = (): void => {
  if (loaded) {
    loaded.reportPageNotFound()
    return
  }
  enqueue({ type: 'notFound' })
}

/**
 * Load the SDK separately from the entry and capture startup errors until its
 * own global handlers are installed.
 */
export const installErrorReporting = (dsn: string | undefined): ErrorReporter => {
  // The recipient's URL is itself the credential. Keep it out of diagnostics.
  if (!dsn || !import.meta.env.PROD || isSharedDocumentLocation(window.location.pathname)) return () => undefined
  active = true
  const captureError = (event: ErrorEvent) => reportError(event.error ?? event.message, 'javascript')
  const captureRejection = (event: PromiseRejectionEvent) => reportError(event.reason, 'promise')
  window.addEventListener('error', captureError)
  window.addEventListener('unhandledrejection', captureRejection)
  void import('./error-reporting').then((module) => {
    module.installErrorReporting(dsn)
    loaded = module
    for (const entry of pending.splice(0)) {
      if (entry.type === 'error') module.reportError(entry.error, entry.kind)
      else module.reportPageNotFound()
    }
  }).catch(() => {
    active = false
    pending.length = 0
  }).finally(() => {
    window.removeEventListener('error', captureError)
    window.removeEventListener('unhandledrejection', captureRejection)
  })
  return reportError
}
