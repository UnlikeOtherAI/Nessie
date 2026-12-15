import type { ErrorEvent } from '@sentry/react-native'
import {
  FaultRateLimiter,
  isExpectedNoiseError,
  isValidSentryDsn,
  safeCoordinate,
  safeErrorCode,
  safeErrorName,
  safeStatusCode,
} from '@nessie/error-reporting'

const faults = {
  js_unhandled: ['shell', 'runtime'],
  render_crash: ['shell', 'render'],
  bridge_malformed: ['bridge', 'decode'],
  bridge_handler_failed: ['bridge', 'dispatch'],
  webview_renderer_crash: ['webview', 'renderer'],
  webview_renderer_exhausted: ['webview', 'renderer'],
  webview_boot_exhausted: ['webview', 'boot'],
  webview_http_failed: ['webview', 'load'],
  auth_session_failed: ['sso', 'session'],
  auth_queue_evicted: ['sso', 'queue'],
  auth_callback_failed: ['sso', 'callback'],
  auth_ack_failed: ['sso', 'ack'],
  push_channel_failed: ['push', 'channel'],
  push_category_failed: ['push', 'category'],
  push_permission_failed: ['push', 'permission'],
  push_token_failed: ['push', 'token'],
  push_initial_read_failed: ['push', 'read'],
  push_clear_failed: ['push', 'clear'],
  push_navigation_failed: ['push', 'navigation'],
  voice_connection_failed: ['voice', 'connection'],
  voice_audio_failed: ['voice', 'audio'],
  voice_controller_failed: ['voice', 'controller'],
} as const

type FaultCode = keyof typeof faults
type MobileBuild = {
  platform: 'ios' | 'android' | 'web' | 'unknown'
  release: string
  environment: 'development' | 'production'
  build: string
}

const expectedCodes = new Set([
  'ENETDOWN', 'ENETUNREACH', 'ENOTCONN', 'ERR_NETWORK', 'ERR_INTERNET_DISCONNECTED',
  'ERR_PERMISSION_DENIED', 'ERR_NOT_AUTHORIZED', 'ERR_CANCELED', 'ERR_CANCELLED',
  'ERR_WEB_BROWSER_REDIRECT', 'ERR_BIOMETRIC_CANCELLED',
])

export const isExpectedMobileFault = (error: unknown, status?: number): boolean => {
  if ((status !== undefined && status >= 400 && status < 500)
    || isExpectedNoiseError(error, { statusCode: status })) return true
  if (expectedCodes.has(safeErrorCode(error) ?? '')) return true
  try {
    const details = error as (Error & { status?: unknown; statusCode?: unknown }) | undefined
    const responseStatus = safeStatusCode(details?.statusCode ?? details?.status)
    if (responseStatus && responseStatus >= 400 && responseStatus < 500) return true
    const message = typeof error === 'string' ? error : details?.message
    if (typeof message !== 'string') return false
    return /^(?:Network request failed|Failed to fetch)$/i.test(message)
      || /^The Internet connection appears to be offline\.?$/i.test(message)
      || /^(?:the )?user (?:cancelled|canceled|dismissed)\b/i.test(message)
      || /^(?:permission denied|microphone access was denied)\b/i.test(message)
  } catch {
    return false
  }
}

export const mobileSentryDsn = (value: string | undefined): string | undefined => {
  if (!isValidSentryDsn(value)) return undefined
  const url = new URL(value.trim())
  if (url.password || url.search || url.hash || !/^[a-z0-9]+$/i.test(url.username)
    || !/\/[1-9][0-9]*$/.test(url.pathname)) return undefined
  return url.toString()
}

const bundleNames = new Set(['index.android.bundle', 'main.jsbundle'])
const debugIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export const mobileDistPattern = /^\d{1,12}(?:\.\d{1,12}){0,2}$/

const safeBundle = (path: string | undefined): string | undefined => {
  const basename = path?.split(/[?#]/, 1)[0]?.split(/[\\/]/).pop()
  return basename && bundleNames.has(basename) ? `app:///${basename}` : undefined
}

export const createMobileBeforeSend = (build: MobileBuild, now = Date.now) => {
  const limiter = new FaultRateLimiter({
    now,
    windowMs: 60_000,
    maxEventsPerWindow: 12,
    fingerprintTtlMs: 60_000,
  })

  return (event: ErrorEvent, hint?: { originalException?: unknown; attachments?: unknown }): ErrorEvent | null => {
    if (hint && 'attachments' in hint) delete hint.attachments
    const exception = event.exception?.values?.at(-1)
    if (isExpectedMobileFault(hint?.originalException ?? exception?.value)) return null
    const code = event.tags?.fault_code
    const faultCode = typeof code === 'string' && Object.hasOwn(faults, code)
      ? code as FaultCode
      : 'js_unhandled'
    if (!exception && faultCode === 'js_unhandled') return null
    const [component, phase] = faults[faultCode]
    const type = safeErrorName({ name: exception?.type })
    const frames = exception?.stacktrace?.frames?.slice(-20).map((frame) => ({
      filename: safeBundle(frame.filename) ?? safeBundle(frame.abs_path) ?? '<unknown>',
      lineno: safeCoordinate(frame.lineno),
      colno: safeCoordinate(frame.colno),
    })) ?? []
    const status = faultCode === 'webview_http_failed' && event.tags?.status_class === '5xx'
      ? '5xx'
      : undefined
    const fingerprint = [faultCode, type, ...frames.slice(-3).map(
      (frame) => [frame.filename, frame.lineno, frame.colno].join(':'),
    )]
    if (!limiter.check(fingerprint.join('|')).allowed) return null

    const codeFile = build.platform === 'ios' ? 'app:///main.jsbundle'
      : build.platform === 'android' ? 'app:///index.android.bundle' : undefined
    const bundleImage = event.debug_meta?.images?.find((image) =>
      image.type === 'sourcemap' && image.code_file === codeFile
      && typeof image.debug_id === 'string' && debugIdPattern.test(image.debug_id))

    // Rebuild from the allowlist. Do not forward contexts, breadcrumbs, spans,
    // native debug images, request data, or error text from the incoming event.
    return {
      type: undefined,
      event_id: /^[a-f0-9]{32}$/i.test(event.event_id ?? '') ? event.event_id : undefined,
      timestamp: Number.isFinite(event.timestamp) ? event.timestamp : undefined,
      platform: 'javascript',
      level: exception?.mechanism?.handled === false ? 'fatal' : 'error',
      release: build.release,
      dist: typeof event.dist === 'string' && mobileDistPattern.test(event.dist) ? event.dist : undefined,
      environment: build.environment,
      ...(codeFile && bundleImage?.type === 'sourcemap' ? {
        debug_meta: { images: [{ type: 'sourcemap', code_file: codeFile, debug_id: bundleImage.debug_id }] },
      } : {}),
      tags: {
        fault_code: faultCode,
        component,
        phase,
        platform: build.platform,
        build: build.build,
        ...(status ? { status_class: status } : {}),
      },
      fingerprint,
      exception: {
        values: [{
          type,
          value: faultCode,
          ...(frames.length ? { stacktrace: { frames } } : {}),
          mechanism: { type: 'generic', handled: exception?.mechanism?.handled !== false },
        }],
      },
    }
  }
}

type FaultSink = (code: FaultCode, error: unknown, status?: number) => void
let sink: FaultSink | undefined

export const setMobileFaultSink = (capture: FaultSink): void => { sink = capture }

export const reportMobileFault = (code: FaultCode, error?: unknown, status?: number): void => {
  try {
    if (sink && !isExpectedMobileFault(error, status)) sink(code, error, status)
  } catch {
    // Reporting must never interrupt recovery or replace the original fault.
  }
}
