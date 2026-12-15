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
const SAFE_PRISMA_CODE_RE = /^P\d{4}$/
const SAFE_NODE_POSIX_CODE_RE = /^(?:ERR_[A-Z0-9_]{2,36}|E[A-Z0-9_]{2,24}|FST_[A-Z0-9_]{2,36})$/
const SAFE_RELEASE_RE = /^[A-Za-z0-9_.@+-]{1,100}$/
const SAFE_ENV_RE = /^[a-z0-9_-]{1,32}$/
const SAFE_EVENT_ID_RE = /^[0-9a-f]{32}$/i
const SAFE_DSN_KEY_RE = /^[0-9a-f]{16,64}$/i
const SAFE_DSN_PROJECT_RE = /^\/(?:[A-Za-z0-9_-]+\/)*\d+$/
const SAFE_NODE_BUILTIN_RE = /^node:[a-z][a-z0-9_/-]{1,48}$/

const APP_SEGMENT_RE = new RegExp(
  '(?:^|[\\\\/])((?:(?:api|worker|gateway|cli|executor|admin|web|mobile|desktop)'
  + '|packages[\\\\/][A-Za-z0-9_-]+)'
  + '[\\\\/](?:src|dist|test|public|modules)[\\\\/][A-Za-z0-9_./\\\\-]+\\.(?:[cm]?[jt]sx?))$',
)

const EXTENSION_FRAME_RE = /(?:^|@|\()(?:chrome-extension|moz-extension|safari-extension|safari-web-extension):\/\//i

const EXPECTED_HTTP_CLIENT_STATUSES: ReadonlySet<number> = new Set([
  400, 401, 402, 403, 404, 405, 406, 408, 409, 410, 411, 412, 413, 415, 416, 422, 429,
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
    if (parsed.password) return false
    if (!SAFE_DSN_KEY_RE.test(parsed.username)) return false
    if (!parsed.hostname) return false
    return SAFE_DSN_PROJECT_RE.test(parsed.pathname)
  } catch {
    return false
  }
}

export const safeEventId = (value: unknown): string | undefined =>
  typeof value === 'string' && SAFE_EVENT_ID_RE.test(value) ? value.toLowerCase() : undefined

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

/**
 * Only allow enumerated machine-code prefixes (Prisma Pxxxx, Node ERR_*, POSIX E*,
 * Fastify FST_*) so opaque customer/token identifiers never pass through.
 */
export const safeErrorCode = (error: unknown): string | undefined => {
  try {
    if (!error || typeof error !== 'object') return undefined
    const raw = 'code' in error ? error.code : undefined
    if (typeof raw !== 'string') return undefined
    const trimmed = raw.trim()
    if (SAFE_PRISMA_CODE_RE.test(trimmed) || SAFE_NODE_POSIX_CODE_RE.test(trimmed)) {
      return trimmed
    }
    return undefined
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
  const withoutQuery = raw.split('?')[0]?.split('#')[0]?.trim() ?? ''
  if (EXTENSION_FRAME_RE.test(withoutQuery)) return '<extension>'
  if (SAFE_NODE_BUILTIN_RE.test(withoutQuery)) return withoutQuery

  const normalized = withoutQuery
    .replace(/^file:\/\/\/([A-Za-z]:)/i, '$1')
    .replace(/^file:\/\//i, '')
    .replaceAll('\\', '/')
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
    const fn = inApp && typeof frame.function === 'string' && SAFE_FN_RE.test(frame.function)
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

const V8_FRAME_WITH_FN_RE = /^\s*at\s+(?:async\s+)?([A-Za-z0-9_.$<>[\] ]+?)\s+\((.+):(\d+):(\d+)\)$/
const V8_FRAME_BARE_RE = /^\s*at\s+(?:async\s+)?(.+):(\d+):(\d+)$/

const stripMessageHeader = (stack: string, error: unknown): string[] => {
  const lines = stack.split('\n')
  let skipLines = 1
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    const msgNewlines = error.message.split('\n').length - 1
    if (msgNewlines > 0) skipLines += msgNewlines
  }
  return lines.slice(skipLines)
}

export const extractSafeFramesFromError = (error: unknown, maxFrames = 16): SafeStackFrame[] => {
  try {
    if (!error || typeof error !== 'object' || !('stack' in error)) return []
    const stack = error.stack
    if (typeof stack !== 'string') return []
    const parsed: SafeStackFrame[] = []
    for (const rawLine of stripMessageHeader(stack, error)) {
      const line = rawLine.trim()
      if (!line.startsWith('at ')) continue
      const withFn = V8_FRAME_WITH_FN_RE.exec(line)
      const bare = withFn ? null : V8_FRAME_BARE_RE.exec(line)
      const rawFn = withFn?.[1]
      const rawFile = withFn?.[2] ?? bare?.[1]
      const rawLineNo = withFn?.[3] ?? bare?.[2]
      const rawColNo = withFn?.[4] ?? bare?.[3]
      if (!rawFile || !rawLineNo || !rawColNo) continue

      const filename = sanitizeFramePath(rawFile)
      const lineno = safeCoordinate(Number(rawLineNo))
      const colno = safeCoordinate(Number(rawColNo))
      const inApp = !filename.startsWith('<') && !filename.startsWith('node:')
        && !filename.startsWith('node_modules/')
      const fn = inApp && rawFn && SAFE_FN_RE.test(rawFn) ? rawFn : undefined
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
      const lines = stripMessageHeader(error.stack, error).slice(0, 5).filter((l) => l.trim().length > 0)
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
    if (msg === 'Script error.' && !options?.filename) return true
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

const monotonicNow = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()

/**
 * Bounded per-fingerprint deduplication + per-window event budget.
 * Uses monotonic time, refreshes LRU order on send, and tracks suppression counts
 * even for globally rejected keys.
 */
export class FaultRateLimiter {
  private readonly windowMs: number
  private readonly maxEventsPerWindow: number
  private readonly fingerprintTtlMs: number
  private readonly maxTrackedFingerprints: number
  private readonly now: () => number
  private windowStart: number
  private windowCount = 0
  private readonly lastSeen = new Map<string, { at: number; suppressed: number; sent: boolean }>()

  constructor(options: RateLimiterOptions) {
    this.windowMs = Math.max(1, options.windowMs)
    this.maxEventsPerWindow = Math.max(1, options.maxEventsPerWindow)
    this.fingerprintTtlMs = Math.max(0, options.fingerprintTtlMs)
    this.maxTrackedFingerprints = Math.max(1, options.maxTrackedFingerprints ?? 256)
    this.now = options.now ?? monotonicNow
    this.windowStart = this.now()
  }

  private evictIfFull(key: string): void {
    if (this.lastSeen.size >= this.maxTrackedFingerprints && !this.lastSeen.has(key)) {
      const oldestKey = this.lastSeen.keys().next().value
      if (oldestKey !== undefined) this.lastSeen.delete(oldestKey)
    }
  }

  check(key: string): RateLimitDecision {
    const ts = this.now()
    if (ts < this.windowStart || ts - this.windowStart >= this.windowMs) {
      this.windowStart = ts
      this.windowCount = 0
    }

    const existing = this.lastSeen.get(key)
    if (existing && existing.sent && ts >= existing.at && ts - existing.at < this.fingerprintTtlMs) {
      existing.suppressed += 1
      return { allowed: false, suppressedBeforeThis: existing.suppressed }
    }

    if (this.windowCount >= this.maxEventsPerWindow) {
      if (existing) {
        existing.suppressed += 1
        return { allowed: false, suppressedBeforeThis: existing.suppressed }
      }
      this.evictIfFull(key)
      this.lastSeen.set(key, { at: ts, suppressed: 1, sent: false })
      return { allowed: false, suppressedBeforeThis: 1 }
    }

    const suppressedBeforeThis = existing?.suppressed ?? 0
    if (existing) this.lastSeen.delete(key)
    this.evictIfFull(key)
    this.lastSeen.set(key, { at: ts, suppressed: 0, sent: true })
    this.windowCount += 1
    return { allowed: true, suppressedBeforeThis }
  }

  reset(): void {
    this.windowStart = this.now()
    this.windowCount = 0
    this.lastSeen.clear()
  }
}
