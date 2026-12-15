import * as Sentry from '@sentry/browser'
import {
  ALLOWED_ERROR_NAMES,
  isExpectedNoiseError,
  isValidSentryDsn,
  safeCoordinate,
  safeEnvironment,
  safeErrorName,
  safeEventId,
  safeRelease,
  safeRouteTemplate,
  safeStatusCode,
  safeToken,
  type FaultLevel,
  type FaultSurface,
} from './core.js'

export type BrowserErrorKind =
  | 'javascript'
  | 'promise'
  | 'react'
  | 'react-caught'
  | 'react-recoverable'
  | 'router'
  | 'chunk-load'
  | 'worker'
  | 'service-worker'
  | 'stream'
  | 'bridge'
  | 'voice'
  | 'webgl'
  | 'auth'

const BROWSER_ERROR_KINDS: ReadonlySet<BrowserErrorKind> = new Set([
  'javascript',
  'promise',
  'react',
  'react-caught',
  'react-recoverable',
  'router',
  'chunk-load',
  'worker',
  'service-worker',
  'stream',
  'bridge',
  'voice',
  'webgl',
  'auth',
])

const BROWSER_EVENT_MARKER = 'nessie-browser-error'

const SAFE_ASSET_PATHS = [
  /^\/assets\/[A-Za-z0-9_.-]+\.(?:js|mjs)$/,
  /^\/sw\.js$/,
  /^\/voice-capture-worklet\.js$/,
  /^\/boot-theme\.js$/,
]

const ALLOWED_EMBEDDED_ORIGINS: ReadonlySet<string> = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
])

const BOT_UA_RE = new RegExp(
  'bot|crawler|spider|slurp|bingpreview|headlesschrome|lighthouse|pingdom|uptimerobot'
  + '|facebookexternalhit|googleother|applebot|bytespider|petalbot|semrushbot|ahrefsbot',
  'i',
)

export type SafeBrowserError = {
  kind: BrowserErrorKind
  name: string
  faultCode?: string
  errorCode?: string
  asset?: string
  line?: number
  column?: number
  surface?: FaultSurface
  routeTemplate?: string
  statusCode?: number
  os?: string
  distribution?: string
  release?: string
  environment?: string
  level?: FaultLevel
}

export const isSafeBrowserAssetPath = (pathname: string): boolean =>
  SAFE_ASSET_PATHS.some((re) => re.test(pathname))

/**
 * Only a same-origin build asset (or Tauri embedded asset) can leave the page;
 * routes, query strings, external scripts and extensions cannot.
 */
export const safeBrowserAsset = (filename: unknown, origin: string): string | undefined => {
  if (typeof filename !== 'string') return undefined
  if (!filename.startsWith('https://') && !filename.startsWith('tauri://')
    && !filename.startsWith('http://tauri.localhost')) {
    return undefined
  }
  try {
    const url = new URL(filename)
    const isTauriLocal = url.protocol === 'tauri:' && url.host === 'localhost'
    const originMatches = url.origin === origin
      || ALLOWED_EMBEDDED_ORIGINS.has(url.origin)
      || isTauriLocal
    return originMatches && isSafeBrowserAssetPath(url.pathname) ? url.pathname : undefined
  } catch {
    return undefined
  }
}

export const safeBrowserError = (
  kind: BrowserErrorKind,
  error: unknown,
  origin: string,
  meta?: {
    filename?: unknown
    line?: unknown
    column?: unknown
    faultCode?: string
    surface?: FaultSurface
    routeTemplate?: string
    statusCode?: number
    os?: string
    distribution?: string
    release?: string
    environment?: string
    level?: FaultLevel
  },
): SafeBrowserError => {
  const asset = safeBrowserAsset(meta?.filename, origin)
  return {
    kind,
    name: safeErrorName(error),
    faultCode: meta?.faultCode ? safeToken(meta.faultCode, '') || undefined : undefined,
    asset,
    line: asset ? safeCoordinate(meta?.line) : undefined,
    column: asset ? safeCoordinate(meta?.column) : undefined,
    surface: meta?.surface,
    routeTemplate: safeRouteTemplate(meta?.routeTemplate),
    statusCode: safeStatusCode(meta?.statusCode),
    os: meta?.os ? safeToken(meta.os, '') || undefined : undefined,
    distribution: meta?.distribution ? safeToken(meta.distribution, '') || undefined : undefined,
    release: safeRelease(meta?.release),
    environment: safeEnvironment(meta?.environment),
    level: meta?.level,
  }
}

export const safeBrowserSentryEvent = (error: SafeBrowserError): Sentry.ErrorEvent => {
  const faultPart = error.faultCode ? ` ${error.faultCode}` : ''
  const message = `Nessie ${error.kind}${faultPart} ${error.name}`
  const frame = error.asset
    ? {
        filename: error.asset,
        lineno: error.line,
        colno: error.column,
      }
    : undefined

  const tags: Record<string, string> = {
    kind: error.kind,
    ...(error.faultCode ? { fault_code: error.faultCode } : {}),
    ...(error.errorCode ? { error_code: error.errorCode } : {}),
    ...(error.surface ? { surface: safeToken(error.surface) } : {}),
    ...(error.routeTemplate ? { route_template: error.routeTemplate } : {}),
    ...(error.statusCode !== undefined ? { status_code: String(error.statusCode) } : {}),
    ...(error.os ? { os: error.os } : {}),
    ...(error.distribution ? { distribution: error.distribution } : {}),
  }

  return {
    type: undefined,
    level: error.level ?? 'error',
    message,
    release: safeRelease(error.release),
    environment: safeEnvironment(error.environment),
    tags,
    fingerprint: [
      BROWSER_EVENT_MARKER,
      error.kind,
      error.name,
      error.asset ?? 'unknown',
      String(error.line ?? 0),
      String(error.column ?? 0),
      ...(error.faultCode ? [error.faultCode] : []),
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const sanitizeDebugMeta = (
  debugMeta: Sentry.ErrorEvent['debug_meta'],
): Sentry.ErrorEvent['debug_meta'] | undefined => {
  const images = debugMeta?.images
  if (!Array.isArray(images) || images.length === 0) return undefined
  const safeImages = images
    .filter((img): img is { type: 'sourcemap'; code_file: string; debug_id: string } => {
      if (!img || img.type !== 'sourcemap') return false
      if (typeof img.debug_id !== 'string' || !UUID_RE.test(img.debug_id)) return false
      if (typeof img.code_file !== 'string') return false
      return isSafeBrowserAssetPath(img.code_file)
    })
    .slice(0, 16)
    .map((img) => ({
      type: 'sourcemap' as const,
      code_file: img.code_file,
      debug_id: img.debug_id,
    }))
  return safeImages.length > 0 ? { images: safeImages } : undefined
}

/** Final transport-boundary allowlist protecting against future SDK calls or context leaks. */
export const redactBrowserSentryEvent = (
  event: Sentry.ErrorEvent,
  hint?: Sentry.EventHint,
): Sentry.ErrorEvent | null => {
  if (hint && 'attachments' in hint) {
    delete hint.attachments
  }
  const [marker, kind, name, asset, , , faultCode] = event.fingerprint ?? []
  if (
    marker !== BROWSER_EVENT_MARKER
    || typeof kind !== 'string'
    || !BROWSER_ERROR_KINDS.has(kind as BrowserErrorKind)
    || typeof name !== 'string'
    || !ALLOWED_ERROR_NAMES.has(name)
    || typeof asset !== 'string'
    || (asset !== 'unknown' && !isSafeBrowserAssetPath(asset))
  ) {
    return null
  }
  const frame = event.exception?.values?.[0]?.stacktrace?.frames?.[0]
  const rawTags = event.tags ?? {}
  const safe: SafeBrowserError = {
    kind: kind as BrowserErrorKind,
    name,
    faultCode: typeof faultCode === 'string' ? safeToken(faultCode, '') || undefined : undefined,
    asset: asset === 'unknown' ? undefined : asset,
    line: safeCoordinate(frame?.lineno),
    column: safeCoordinate(frame?.colno),
    surface: typeof rawTags['surface'] === 'string'
      ? (safeToken(rawTags['surface'], '') as FaultSurface || undefined)
      : undefined,
    routeTemplate: safeRouteTemplate(rawTags['route_template']),
    statusCode: typeof rawTags['status_code'] === 'string'
      ? safeStatusCode(Number(rawTags['status_code']))
      : undefined,
    os: typeof rawTags['os'] === 'string' ? safeToken(rawTags['os'], '') || undefined : undefined,
    distribution: typeof rawTags['distribution'] === 'string'
      ? safeToken(rawTags['distribution'], '') || undefined
      : undefined,
    release: safeRelease(event.release),
    environment: safeEnvironment(event.environment),
    level: event.level === 'warning' || event.level === 'fatal' ? event.level : 'error',
  }
  const debugMeta = sanitizeDebugMeta(event.debug_meta)
  return {
    ...safeBrowserSentryEvent(safe),
    event_id: safeEventId(event.event_id),
    timestamp: event.timestamp,
    ...(debugMeta ? { debug_meta: debugMeta } : {}),
  }
}

export type BrowserReportMeta = {
  filename?: unknown
  line?: unknown
  column?: unknown
  faultCode?: string
  routeTemplate?: string
  statusCode?: number
  level?: FaultLevel
}

export type BrowserErrorReporter = (
  error: unknown,
  kind: BrowserErrorKind,
  meta?: BrowserReportMeta,
) => boolean

export type BrowserErrorReportingOptions = {
  dsn: string | undefined
  enabled?: boolean
  release?: string
  environment?: string
  surface?: FaultSurface
  os?: string
  distribution?: string
  getRouteTemplate?: () => string | undefined
  maxReportsPerPage?: number
  ignoreBots?: boolean
  /** Test-only hook to observe rebuilt events without network transport. */
  onEvent?: (event: Sentry.ErrorEvent) => void
}

export const isLikelyBotUserAgent = (ua: string | undefined): boolean =>
  typeof ua === 'string' && BOT_UA_RE.test(ua)

export const installBrowserErrorReporting = (
  options: BrowserErrorReportingOptions,
): BrowserErrorReporter => {
  const enabled = options.enabled ?? true
  if (!enabled || (!isValidSentryDsn(options.dsn) && !options.onEvent)) {
    return () => false
  }
  if (
    options.ignoreBots
    && typeof navigator !== 'undefined'
    && isLikelyBotUserAgent(navigator.userAgent)
  ) {
    return () => false
  }

  const release = safeRelease(options.release)
  const environment = safeEnvironment(options.environment)
  const maxReports = options.maxReportsPerPage ?? 10
  const useSdk = isValidSentryDsn(options.dsn) && !options.onEvent

  if (useSdk) {
    Sentry.init({
      dsn: options.dsn,
      release,
      environment,
      defaultIntegrations: false,
      integrations: [],
      maxBreadcrumbs: 0,
      tracesSampleRate: 0,
      transportOptions: {
        fetchOptions: {
          referrerPolicy: 'no-referrer',
        },
      },
      beforeSend: (event, hint) => redactBrowserSentryEvent(event, hint),
    })
  }

  const seen = new Set<string>()
  const fatalReserve = 2
  const report: BrowserErrorReporter = (error, kind, meta) => {
    const isFatal = meta?.level === 'fatal' || kind === 'react'
    const budget = isFatal ? maxReports + fatalReserve : maxReports
    if (seen.size >= budget) return false
    if (isExpectedNoiseError(error, { filename: meta?.filename, statusCode: meta?.statusCode })) {
      return false
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const safe = safeBrowserError(kind, error, origin, {
      ...meta,
      surface: options.surface,
      os: options.os,
      distribution: options.distribution,
      release,
      environment,
      routeTemplate: meta?.routeTemplate ?? options.getRouteTemplate?.(),
    })
    const key = [
      safe.kind,
      safe.name,
      safe.faultCode ?? '',
      safe.asset ?? '',
      safe.line ?? '',
      safe.column ?? '',
      safe.routeTemplate ?? '',
    ].join(':')
    if (seen.has(key)) return false
    seen.add(key)

    const redacted = redactBrowserSentryEvent(safeBrowserSentryEvent(safe))
    if (!redacted) return false
    if (options.onEvent) {
      options.onEvent(redacted)
      return true
    }
    Sentry.captureEvent(redacted)
    return true
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('error', (event) => {
      report(event.error ?? event.message, 'javascript', {
        filename: event.filename,
        line: event.lineno,
        column: event.colno,
      })
    })
    window.addEventListener('unhandledrejection', (event) => {
      report(event.reason, 'promise')
    })
  }

  return report
}
