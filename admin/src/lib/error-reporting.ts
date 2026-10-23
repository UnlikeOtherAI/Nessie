import * as Sentry from '@sentry/browser'

type ErrorKind = 'javascript' | 'promise' | 'react'

type SafeError = {
  kind: ErrorKind
  name: string
  asset?: string
  line?: number
  column?: number
}

const ERROR_NAMES = new Set([
  'Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError',
  'URIError', 'EvalError', 'AggregateError', 'DOMException',
])
const ERROR_KINDS = new Set<ErrorKind>(['javascript', 'promise', 'react'])
const ASSET_PATH = /^\/admin-assets\/[A-Za-z0-9_.-]+\.js$/
const MAX_REPORTS_PER_PAGE = 10

const safeName = (error: unknown): string => {
  try {
    const name = error && typeof error === 'object' && 'name' in error
      ? error.name : undefined
    return typeof name === 'string' && ERROR_NAMES.has(name) ? name : 'Error'
  } catch {
    return 'Error'
  }
}

const safeCoordinate = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 10_000_000
    ? value : undefined

/** Only a same-origin build asset can leave the page; routes and query strings cannot. */
export const safeAsset = (filename: unknown, origin: string): string | undefined => {
  if (typeof filename !== 'string' || !filename.startsWith('https://')) return undefined
  try {
    const url = new URL(filename)
    return url.origin === origin && ASSET_PATH.test(url.pathname) ? url.pathname : undefined
  } catch {
    return undefined
  }
}

export const safeBrowserError = (
  kind: ErrorKind,
  error: unknown,
  origin: string,
  filename?: unknown,
  line?: unknown,
  column?: unknown,
): SafeError => {
  const asset = safeAsset(filename, origin)
  return {
    kind,
    name: safeName(error),
    asset,
    line: asset ? safeCoordinate(line) : undefined,
    column: asset ? safeCoordinate(column) : undefined,
  }
}

/** Construct a fresh event so the thrown message, stack, URL and page state never enter Sentry. */
export const safeSentryEvent = (error: SafeError): Sentry.Event => {
  const message = `Nessie ${error.kind} ${error.name}`
  const frame = error.asset ? {
    filename: error.asset,
    lineno: error.line,
    colno: error.column,
  } : undefined
  return {
    level: 'error',
    message,
    fingerprint: [
      'nessie-browser-error', error.kind, error.name, error.asset ?? 'unknown',
      String(error.line ?? 0), String(error.column ?? 0),
    ],
    exception: {
      values: [{
        type: error.name,
        value: message,
        ...(frame ? { stacktrace: { frames: [frame] } } : {}),
      }],
    },
  }
}

/** A final allowlist at the transport boundary also protects against future SDK calls. */
export const redactSentryEvent = (event: Sentry.ErrorEvent): Sentry.ErrorEvent | null => {
  const [marker, kind, name, asset] = event.fingerprint ?? []
  if (marker !== 'nessie-browser-error' || typeof kind !== 'string'
    || !ERROR_KINDS.has(kind as ErrorKind) || typeof name !== 'string'
    || !ERROR_NAMES.has(name) || typeof asset !== 'string'
    || (asset !== 'unknown' && !ASSET_PATH.test(asset))) return null
  const frame = event.exception?.values?.[0]?.stacktrace?.frames?.[0]
  const safe = {
    kind: kind as ErrorKind,
    name,
    asset: asset === 'unknown' ? undefined : asset,
    line: safeCoordinate(frame?.lineno),
    column: safeCoordinate(frame?.colno),
  }
  return {
    ...safeSentryEvent(safe),
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
  }
}

export type ErrorReporter = (error: unknown, kind: ErrorKind, filename?: unknown,
  line?: unknown, column?: unknown) => void

/** Shared hosted-page reporter: browser and every mobile/desktop WebView. */
export const installErrorReporting = (dsn: string | undefined): ErrorReporter => {
  if (!dsn || !import.meta.env.PROD) return () => undefined

  Sentry.init({
    dsn,
    defaultIntegrations: false,
    integrations: [],
    maxBreadcrumbs: 0,
    tracesSampleRate: 0,
    beforeSend: redactSentryEvent,
  })

  const seen = new Set<string>()
  const report: ErrorReporter = (error, kind, filename, line, column) => {
    if (seen.size >= MAX_REPORTS_PER_PAGE) return
    const safe = safeBrowserError(kind, error, window.location.origin, filename, line, column)
    const key = [safe.kind, safe.name, safe.asset, safe.line, safe.column].join(':')
    if (seen.has(key)) return
    seen.add(key)
    Sentry.captureEvent(safeSentryEvent(safe))
  }

  window.addEventListener('error', (event) => {
    report(event.error, 'javascript', event.filename, event.lineno, event.colno)
  })
  window.addEventListener('unhandledrejection', (event) => {
    report(event.reason, 'promise')
  })
  return report
}
