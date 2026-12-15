import * as Sentry from '@sentry/node'
import {
  FaultRateLimiter,
  NOOP_FAULT_REPORTER,
  extractSafeFramesFromError,
  isExpectedNoiseError,
  isValidSentryDsn,
  safeEnvironment,
  safeErrorCode,
  safeErrorName,
  safeEventId,
  safeRelease,
  safeRouteTemplate,
  safeStatusCode,
  safeToken,
  sanitizeStackFrames,
  type FaultLevel,
  type FaultReporter,
  type FaultSurface,
  type SafeFaultContext,
} from './core.js'

const NODE_EVENT_MARKER = 'nessie-node-fault'

export type NodeErrorReportingOptions = {
  dsn: string | undefined
  component: string
  surface: FaultSurface
  release?: string
  environment?: string
  mode?: string
  maxEventsPerMinute?: number
  fingerprintTtlMs?: number
  /** Test-only hook to observe rebuilt events without network transport. */
  onEvent?: (event: Sentry.ErrorEvent) => void
}

export type NodeErrorReporter = FaultReporter & {
  readonly enabled: boolean
  readonly component: string
  readonly surface: FaultSurface
  child(overrides: Partial<Pick<SafeFaultContext, 'component' | 'surface' | 'mode'>>): FaultReporter
}

const VALID_LEVELS: ReadonlySet<FaultLevel> = new Set(['fatal', 'error', 'warning'])

const sanitizeTags = (tags: Record<string, unknown> | undefined): Record<string, string> => {
  if (!tags) return {}
  const allow = [
    'component',
    'surface',
    'phase',
    'fault_code',
    'error_code',
    'route_template',
    'status_code',
    'mode',
    'provider',
    'run_kind',
    'retry_bucket',
    'os',
    'distribution',
  ]
  const out: Record<string, string> = {}
  for (const key of allow) {
    const val = tags[key]
    if (typeof val !== 'string' || val.length === 0) continue
    if (key === 'route_template') {
      const route = safeRouteTemplate(val)
      if (route) out[key] = route
    } else {
      const tok = safeToken(val, '')
      if (tok) out[key] = tok
    }
  }
  return out
}

export const buildSafeNodeEvent = (
  error: unknown,
  ctx: SafeFaultContext,
  defaults: {
    component: string
    surface: FaultSurface
    release?: string
    environment?: string
    mode?: string
    suppressedBeforeThis?: number
  },
): Sentry.ErrorEvent => {
  const component = safeToken(ctx.component || defaults.component, 'unknown')
  const surface = safeToken(ctx.surface || defaults.surface, 'api')
  const phase = safeToken(ctx.phase, 'unknown')
  const faultCode = safeToken(ctx.faultCode, 'unexpected_error')
  const errorName = safeErrorName(error)
  const errorCode = safeErrorCode(error)
  const level: FaultLevel = ctx.level && VALID_LEVELS.has(ctx.level) ? ctx.level : 'error'
  const route = safeRouteTemplate(ctx.routeTemplate)
  const status = safeStatusCode(ctx.statusCode)
  const frames = extractSafeFramesFromError(error)
  const message = `Nessie ${component} ${phase} ${faultCode} (${errorName})`

  const tags: Record<string, string> = {
    component,
    surface,
    phase,
    fault_code: faultCode,
    ...(errorCode ? { error_code: errorCode } : {}),
    ...(route ? { route_template: route } : {}),
    ...(status !== undefined ? { status_code: String(status) } : {}),
    ...(ctx.mode || defaults.mode ? { mode: safeToken(ctx.mode ?? defaults.mode) } : {}),
    ...(ctx.provider ? { provider: safeToken(ctx.provider) } : {}),
    ...(ctx.runKind ? { run_kind: safeToken(ctx.runKind) } : {}),
    ...(ctx.retryBucket ? { retry_bucket: safeToken(ctx.retryBucket) } : {}),
    ...(ctx.os ? { os: safeToken(ctx.os) } : {}),
    ...(ctx.distribution ? { distribution: safeToken(ctx.distribution) } : {}),
  }

  const fingerprint = ctx.fingerprint && ctx.fingerprint.length > 0
    ? [NODE_EVENT_MARKER, ...ctx.fingerprint.slice(0, 6).map((p) => safeToken(p))]
    : [NODE_EVENT_MARKER, component, phase, faultCode, errorName, errorCode ?? 'none']

  const event: Sentry.ErrorEvent = {
    type: undefined,
    level,
    message,
    release: safeRelease(defaults.release),
    environment: safeEnvironment(defaults.environment),
    fingerprint,
    tags,
    exception: {
      values: [{
        type: errorName,
        value: message,
        ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
      }],
    },
    ...(defaults.suppressedBeforeThis && defaults.suppressedBeforeThis > 0
      ? { extra: { suppressed_count: defaults.suppressedBeforeThis } }
      : {}),
  }
  return event
}

/**
 * Final transport-boundary allowlist: strips raw messages, requests, headers,
 * bodies, user/org identifiers, breadcrumbs, contexts, attachments and local paths.
 */
export const redactNodeEvent = (
  event: Sentry.ErrorEvent,
  hint?: Sentry.EventHint,
): Sentry.ErrorEvent | null => {
  if (hint && 'attachments' in hint) {
    delete hint.attachments
  }
  const fp = event.fingerprint
  const isTagged = Array.isArray(fp) && fp[0] === NODE_EVENT_MARKER
  if (!isTagged) return null
  const tags = sanitizeTags(event.tags)
  const rawEx = event.exception?.values?.[0]
  const errorName = safeErrorName({ name: rawEx?.type })
  const frames = sanitizeStackFrames(rawEx?.stacktrace?.frames)

  const component = tags['component'] ?? 'node'
  const phase = tags['phase'] ?? 'uncaught'
  const faultCode = tags['fault_code'] ?? 'unexpected_error'
  const level: FaultLevel = event.level && VALID_LEVELS.has(event.level as FaultLevel)
    ? (event.level as FaultLevel)
    : 'error'
  const message = `Nessie ${component} ${phase} ${faultCode} (${errorName})`

  const safeFingerprint = fp.length >= 2
    ? [NODE_EVENT_MARKER, ...fp.slice(1, 7).map((p) => safeToken(p))]
    : [NODE_EVENT_MARKER, component, phase, faultCode, errorName]

  const suppressed = typeof event.extra?.['suppressed_count'] === 'number'
    && Number.isInteger(event.extra['suppressed_count'])
    && event.extra['suppressed_count'] > 0
    ? { suppressed_count: event.extra['suppressed_count'] }
    : undefined

  return {
    type: undefined,
    event_id: safeEventId(event.event_id),
    timestamp: event.timestamp,
    level,
    message,
    release: safeRelease(event.release),
    environment: safeEnvironment(event.environment),
    fingerprint: safeFingerprint,
    tags: {
      ...tags,
      component,
      phase,
      fault_code: faultCode,
    },
    exception: {
      values: [{
        type: errorName,
        value: message,
        ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
      }],
    },
    ...(suppressed ? { extra: suppressed } : {}),
  }
}

type GlobalNodeState = {
  initialized: boolean
  reporter: NodeErrorReporter
  fatalInstalled: boolean
}

const GLOBAL_KEY = Symbol.for('nessie.errorReporting.nodeState')

const getState = (): GlobalNodeState => {
  const host = globalThis as Record<symbol, GlobalNodeState | undefined>
  if (!host[GLOBAL_KEY]) {
    host[GLOBAL_KEY] = {
      initialized: false,
      reporter: {
        ...NOOP_FAULT_REPORTER,
        enabled: false,
        component: 'uninitialized',
        surface: 'api',
        child: () => NOOP_FAULT_REPORTER,
      },
      fatalInstalled: false,
    }
  }
  return host[GLOBAL_KEY]
}

export const resolveNodeSentryDsn = (
  env: Readonly<Record<string, string | undefined>>,
  ...specificKeys: string[]
): string | undefined => {
  for (const key of [...specificKeys, 'NESSIE_SENTRY_DSN', 'SENTRY_DSN']) {
    const candidate = env[key]
    if (isValidSentryDsn(candidate)) return candidate.trim()
  }
  return undefined
}

export const initNodeErrorReporting = (options: NodeErrorReportingOptions): NodeErrorReporter => {
  const state = getState()
  if (state.initialized) {
    return state.reporter
  }

  const release = safeRelease(options.release ?? process.env['SENTRY_RELEASE'])
  const environment = safeEnvironment(
    options.environment ?? process.env['SENTRY_ENVIRONMENT'] ?? process.env['NODE_ENV'],
  )

  if (!isValidSentryDsn(options.dsn) && !options.onEvent) {
    state.initialized = true
    return state.reporter
  }

  const limiter = new FaultRateLimiter({
    windowMs: 60_000,
    maxEventsPerWindow: options.maxEventsPerMinute ?? 30,
    fingerprintTtlMs: options.fingerprintTtlMs ?? 60_000,
  })

  const useSdk = isValidSentryDsn(options.dsn) && !options.onEvent
  if (useSdk) {
    Sentry.init({
      dsn: options.dsn,
      release,
      environment,
      spotlight: false,
      defaultIntegrations: false,
      integrations: [],
      maxBreadcrumbs: 0,
      tracesSampleRate: 0,
      beforeSend: (event, hint) => redactNodeEvent(event, hint),
    })
  }

  const captureWithDefaults = (
    error: unknown,
    ctx: SafeFaultContext,
    overrides?: Partial<Pick<SafeFaultContext, 'component' | 'surface' | 'mode'>>,
  ): boolean => {
    const merged: SafeFaultContext = {
      ...ctx,
      component: ctx.component || overrides?.component || options.component,
      surface: ctx.surface ?? overrides?.surface ?? options.surface,
      mode: ctx.mode ?? overrides?.mode ?? options.mode,
    }
    if (merged.level !== 'fatal' && isExpectedNoiseError(error, { statusCode: merged.statusCode })) {
      return false
    }
    const prelim = buildSafeNodeEvent(error, merged, {
      component: options.component,
      surface: options.surface,
      release,
      environment,
      mode: options.mode,
    })
    const key = (prelim.fingerprint ?? []).join('|')
    const decision = merged.level === 'fatal'
      ? { allowed: true, suppressedBeforeThis: 0 }
      : limiter.check(key)
    if (!decision.allowed) return false

    const event = decision.suppressedBeforeThis > 0
      ? buildSafeNodeEvent(error, merged, {
          component: options.component,
          surface: options.surface,
          release,
          environment,
          mode: options.mode,
          suppressedBeforeThis: decision.suppressedBeforeThis,
        })
      : prelim

    const redacted = redactNodeEvent(event)
    if (!redacted) return false

    if (options.onEvent) {
      options.onEvent(redacted)
      return true
    }
    Sentry.captureEvent(redacted)
    return true
  }

  const flush = async (timeoutMs = 2000): Promise<boolean> => {
    if (!useSdk) return true
    try {
      return await Sentry.flush(timeoutMs)
    } catch {
      return false
    }
  }

  const reporter: NodeErrorReporter = {
    enabled: true,
    component: options.component,
    surface: options.surface,
    captureFault: (error, ctx) => captureWithDefaults(error, ctx),
    flush,
    child: (overrides) => ({
      captureFault: (error, ctx) => captureWithDefaults(error, ctx, overrides),
      flush,
    }),
  }

  state.initialized = true
  state.reporter = reporter
  return reporter
}

export const getGlobalNodeReporter = (): NodeErrorReporter => getState().reporter

export const captureNodeFault = (error: unknown, ctx: SafeFaultContext): boolean =>
  getState().reporter.captureFault(error, ctx)

export const flushNodeErrorReporting = (timeoutMs = 2000): Promise<boolean> =>
  getState().reporter.flush(timeoutMs)

export type FatalHandlerOptions = {
  component: string
  surface: FaultSurface
  flushTimeoutMs?: number
  exit?: (code: number) => void
}

/**
 * Installs single-owner process fatal handlers (`uncaughtException` and
 * `unhandledRejection`). Captures the fault once, flushes within a bounded
 * window, and exits nonzero.
 */
export const installProcessFatalHandlers = (options: FatalHandlerOptions): void => {
  const state = getState()
  if (state.fatalInstalled) return
  state.fatalInstalled = true

  let exiting = false
  const handleFatal = (phase: 'uncaught_exception' | 'unhandled_rejection', error: unknown) => {
    if (exiting) return
    exiting = true
    process.exitCode = 1
    const exit = options.exit ?? ((code: number) => process.exit(code))
    const timeoutMs = options.flushTimeoutMs ?? 2000
    const errName = safeErrorName(error)
    const errCode = safeErrorCode(error)
    try {
      process.stderr.write(
        `[nessie:${safeToken(options.component)}] fatal ${phase} (${errName}`
        + `${errCode ? `:${errCode}` : ''})\n`,
      )
    } catch {
      // ignore stderr write failures during fatal exit
    }
    let exited = false
    const finish = () => {
      if (exited) return
      exited = true
      exit(1)
    }
    const watchdog = setTimeout(finish, timeoutMs + 250)
    watchdog.unref?.()
    try {
      state.reporter.captureFault(error, {
        component: options.component,
        surface: options.surface,
        phase,
        faultCode: phase,
        level: 'fatal',
      })
    } catch {
      // never let reporter failure block fatal exit
    }
    void state.reporter.flush(timeoutMs).catch(() => false).finally(() => {
      clearTimeout(watchdog)
      finish()
    })
  }

  process.on('uncaughtException', (err) => handleFatal('uncaught_exception', err))
  process.on('unhandledRejection', (reason) => handleFatal('unhandled_rejection', reason))
}

/** Test-only reset for isolated unit tests. */
export const resetNodeErrorReportingForTest = (): void => {
  const host = globalThis as Record<symbol, GlobalNodeState | undefined>
  delete host[GLOBAL_KEY]
}
