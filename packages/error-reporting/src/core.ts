export type FaultLevel = 'fatal' | 'error' | 'warning'

export type FaultSurface =
  | 'api'
  | 'worker'
  | 'gateway'
  | 'cli'
  | 'executor'
  | 'web'
  | 'public-web'
  | 'desktop-tauri'
  | 'mobile-ios'
  | 'mobile-android'
  | 'chrome-extension'

export type SafeFaultContext = {
  component: string
  phase: string
  faultCode: string
  level?: FaultLevel
  surface?: FaultSurface
  routeTemplate?: string
  statusCode?: number
  os?: string
  mode?: string
  distribution?: string
  provider?: string
  runKind?: string
  retryBucket?: string
  fingerprint?: readonly string[]
}

export interface FaultReporter {
  captureFault(error: unknown, context: SafeFaultContext): boolean
  flush(timeoutMs?: number): Promise<boolean>
}

export const NOOP_FAULT_REPORTER: FaultReporter = {
  captureFault: () => false,
  flush: async () => true,
}

export const ALLOWED_ERROR_NAMES: ReadonlySet<string> = new Set([
  'Error',
  'TypeError',
  'ReferenceError',
  'SyntaxError',
  'RangeError',
  'URIError',
  'EvalError',
  'AggregateError',
  'DOMException',
  'AbortError',
  'TimeoutError',
  'PrismaClientKnownRequestError',
  'PrismaClientUnknownRequestError',
  'PrismaClientRustPanicError',
  'PrismaClientInitializationError',
  'PrismaClientValidationError',
  'FastifyError',
  'DatabaseError',
  'SystemError',
])

const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:/-]{1,80}$/
const SAFE_ROUTE_RE = /^\/[A-Za-z0-9_.:/*-]{0,120}$/
const SAFE_CODE_RE = /^(?:P\d{4}|ERR_[A-Z0-9_]{1,40}|E[A-Z0-9_]{2,32}|[A-Z][A-Z0-9_]{1,40})$/
const SAFE_RELEASE_RE = /^[A-Za-z0-9_.@+-]{1,100}$/
const SAFE_ENV_RE = /^[a-z0-9_-]{1,32}$/

const APP_SEGMENT_RE = new RegExp(
  '(?:^|[\\\\/])((?:api|worker|gateway|cli|executor|admin|web|mobile|desktop|packages)'
  + '[\\\\/][A-Za-z0-9_./\\\\-]+\\.(?:[cm]?[jt]sx?))$',
)

const EXTENSION_FRAME_RE = /^(?:chrome-extension|moz-extension|safari-extension|safari-web-extension):\/\//i

const EXPECTED_HTTP_CLIENT_STATUSES: ReadonlySet<number> = new Set([
  400, 401, 403, 404, 405, 406, 408, 409, 410, 412, 413, 415, 422, 429,
])

const NOISE_ERROR_CODES: ReadonlySet<string> = new Set([
  'ABORT_ERR',
  'ERR_CANCELED',
  'ECONNABORTED',
  'EPIPE',
])

export const isValidSentryDsn = (dsn: string | undefined): dsn is string => {
  if (!dsn) return false
  const trimmed = dsn.trim()
  if (!trimmed.startsWith('https://')) return false
  try {
    const parsed = new URL(trimmed)
    return Boolean(parsed.username && parsed.hostname && parsed.pathname.length > 1)
  } catch {
    return false
  }
}

export const safeToken = (value: unknown, fallback = 'unknown'): string => {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return SAFE_TOKEN_RE.test(trimmed) ? trimmed : fallback
}

export const safeRouteTemplate = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return SAFE_ROUTE_RE.test(trimmed) ? trimmed : undefined
}

export const safeRelease = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return SAFE_RELEASE_RE.test(trimmed) ? trimmed : undefined
}

export const safeEnvironment = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().toLowerCase()
  return SAFE_ENV_RE.test(trimmed) ? trimmed : undefined
}

export const safeCoordinate = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 10_000_000
    ? value
    : undefined

export const safeStatusCode = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined

export const safeErrorName = (error: unknown): string => {
  try {
    const name = error && typeof error === 'object' && 'name' in error ? error.name : undefined
    return typeof name === 'string' && ALLOWED_ERROR_NAMES.has(name) ? name : 'Error'
  } catch {
    return 'Error'
  }
}

export const safeErrorCode = (error: unknown): string | undefined => {
  try {
    if (!error || typeof error !== 'object') return undefined
    const raw = 'code' in error ? error.code : undefined
    if (typeof raw !== 'string') return undefined
    const trimmed = raw.trim()
    return SAFE_CODE_RE.test(trimmed) ? trimmed : undefined
  } catch {
    return undefined
  }
}

/**
 * Normalize a stack frame filename so local user paths, home directories, UNC paths,
 * query strings and arbitrary hostnames never leave the process.
 */
export const sanitizeFramePath = (raw: unknown): string => {
  if (typeof raw !== 'string' || raw.length === 0) return '<unknown>'
  const withoutQuery = raw.split('?')[0]?.split('#')[0] ?? ''
  if (EXTENSION_FRAME_RE.test(withoutQuery)) return '<extension>'
  if (withoutQuery.startsWith('node:')) return withoutQuery.slice(0, 64)

  const normalized = withoutQuery.replace(/^file:\/\//i, '').replaceAll('\\', '/')
  const appMatch = APP_SEGMENT_RE.exec(normalized)
  if (appMatch?.[1]) {
    return appMatch[1].replaceAll('\\', '/')
  }
  if (normalized.includes('/node_modules/')) {
    const idx = normalized.lastIndexOf('/node_modules/')
    const tail = normalized.slice(idx + 1)
    if (/^node_modules\/[A-Za-z0-9_@./-]{1,120}$/.test(tail)) return tail
  }
  return '<external>'
}

export type SafeStackFrame = {
  filename: string
  function?: string
  lineno?: number
  colno?: number
  in_app: boolean
}

const SAFE_FN_RE = /^[A-Za-z0-9_.$<> -]{1,80}$/

export const sanitizeStackFrames = (
  frames: readonly {
    filename?: unknown
    abs_path?: unknown
    function?: unknown
    lineno?: unknown
    colno?: unknown
  }[] | undefined,
  maxFrames = 24,
): SafeStackFrame[] => {
  if (!frames || frames.length === 0) return []
  const result: SafeStackFrame[] = []
  for (const frame of frames.slice(-maxFrames)) {
    const filename = sanitizeFramePath(frame.abs_path ?? frame.filename)
    const inApp = !filename.startsWith('<') && !filename.startsWith('node:')
      && !filename.startsWith('node_modules/')
    const fn = typeof frame.function === 'string' && SAFE_FN_RE.test(frame.function)
      ? frame.function
      : undefined
    result.push({
      filename,
      ...(fn ? { function: fn } : {}),
      ...(safeCoordinate(frame.lineno) ? { lineno: safeCoordinate(frame.lineno) } : {}),
      ...(safeCoordinate(frame.colno) ? { colno: safeCoordinate(frame.colno) } : {}),
      in_app: inApp,
    })
  }
  return result
}

const STACK_LINE_RE = /^\s*at\s+(?:([A-Za-z0-9_.$<>]+)\s+\()?([^():\n]+):(\d+):(\d+)\)?$/

export const extractSafeFramesFromError = (error: unknown, maxFrames = 16): SafeStackFrame[] => {
  try {
    if (!error || typeof error !== 'object' || !('stack' in error)) return []
    const stack = error.stack
    if (typeof stack !== 'string') return []
    const parsed: SafeStackFrame[] = []
    for (const line of stack.split('\n').slice(1)) {
      const m = STACK_LINE_RE.exec(line.trim())
      if (!m) continue
      const fn = m[1] && SAFE_FN_RE.test(m[1]) ? m[1] : undefined
      const filename = sanitizeFramePath(m[2])
      const lineno = safeCoordinate(Number(m[3]))
      const colno = safeCoordinate(Number(m[4]))
      const inApp = !filename.startsWith('<') && !filename.startsWith('node:')
        && !filename.startsWith('node_modules/')
      parsed.push({
        filename,
        ...(fn ? { function: fn } : {}),
        ...(lineno ? { lineno } : {}),
        ...(colno ? { colno } : {}),
        in_app: inApp,
      })
      if (parsed.length >= maxFrames) break
    }
    return parsed.reverse()
  } catch {
    return []
  }
}

export const isBrowserExtensionNoise = (filename: unknown, error: unknown): boolean => {
  if (typeof filename === 'string' && EXTENSION_FRAME_RE.test(filename)) return true
  try {
    if (error && typeof error === 'object' && 'stack' in error && typeof error.stack === 'string') {
      const lines = error.stack.split('\n').slice(1, 5)
      if (lines.length > 0 && lines.every((l) => EXTENSION_FRAME_RE.test(l) || l.includes('extension://'))) {
        return true
      }
    }
  } catch {
    // ignore
  }
  return false
}

export const isExpectedNoiseError = (
  error: unknown,
  options?: { statusCode?: number; filename?: unknown; ignoreAbort?: boolean },
): boolean => {
  if (options?.statusCode !== undefined && EXPECTED_HTTP_CLIENT_STATUSES.has(options.statusCode)) {
    return true
  }
  if (isBrowserExtensionNoise(options?.filename, error)) return true

  const name = safeErrorName(error)
  if ((options?.ignoreAbort ?? true) && name === 'AbortError') return true

  const code = safeErrorCode(error)
  if (code && NOISE_ERROR_CODES.has(code)) return true

  try {
    const msg = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
      ? error.message
      : typeof error === 'string'
        ? error
        : ''
    if (msg.startsWith('ResizeObserver loop')) return true
  } catch {
    // ignore
  }
  return false
}

export type RateLimiterOptions = {
  windowMs: number
  maxEventsPerWindow: number
  fingerprintTtlMs: number
  maxTrackedFingerprints?: number
  now?: () => number
}

export type RateLimitDecision = {
  allowed: boolean
  suppressedBeforeThis: number
}

/**
 * Bounded per-fingerprint deduplication + per-window event budget.
 * Protects Sentry quota during sustained outages without dropping distinct regressions.
 */
export class FaultRateLimiter {
  private readonly windowMs: number
  private readonly maxEventsPerWindow: number
  private readonly fingerprintTtlMs: number
  private readonly maxTrackedFingerprints: number
  private readonly now: () => number
  private windowStart: number
  private windowCount = 0
  private readonly lastSeen = new Map<string, { at: number; suppressed: number }>()

  constructor(options: RateLimiterOptions) {
    this.windowMs = options.windowMs
    this.maxEventsPerWindow = options.maxEventsPerWindow
    this.fingerprintTtlMs = options.fingerprintTtlMs
    this.maxTrackedFingerprints = options.maxTrackedFingerprints ?? 256
    this.now = options.now ?? (() => Date.now())
    this.windowStart = this.now()
  }

  check(key: string): RateLimitDecision {
    const ts = this.now()
    if (ts - this.windowStart >= this.windowMs) {
      this.windowStart = ts
      this.windowCount = 0
    }

    const existing = this.lastSeen.get(key)
    if (existing && ts - existing.at < this.fingerprintTtlMs) {
      existing.suppressed += 1
      return { allowed: false, suppressedBeforeThis: existing.suppressed }
    }

    if (this.windowCount >= this.maxEventsPerWindow) {
      if (existing) existing.suppressed += 1
      return { allowed: false, suppressedBeforeThis: existing?.suppressed ?? 1 }
    }

    const suppressedBeforeThis = existing?.suppressed ?? 0
    if (this.lastSeen.size >= this.maxTrackedFingerprints && !this.lastSeen.has(key)) {
      const oldestKey = this.lastSeen.keys().next().value
      if (oldestKey !== undefined) this.lastSeen.delete(oldestKey)
    }
    this.lastSeen.set(key, { at: ts, suppressed: 0 })
    this.windowCount += 1
    return { allowed: true, suppressedBeforeThis }
  }

  reset(): void {
    this.windowStart = this.now()
    this.windowCount = 0
    this.lastSeen.clear()
  }
}
