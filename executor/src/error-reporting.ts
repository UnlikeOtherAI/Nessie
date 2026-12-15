import { isValidSentryDsn } from '@nessie/error-reporting'
import {
  captureNodeFault,
  flushNodeErrorReporting,
  initNodeErrorReporting,
  type NodeErrorReportingOptions,
} from '@nessie/error-reporting/node'

const FATAL_FLUSH_MS = 1_500

export class ExecutorUsageError extends Error {}

const expectedCodes = new Set([
  'ABORT_ERR', 'ERR_CANCELED', 'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT',
  'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ENOSPC', 'EDQUOT',
  'LOCAL_INFERENCE_API_TIMEOUT', 'LOCAL_INFERENCE_API_UNREACHABLE', 'LOCAL_ATTEMPT_FENCED', 'LOCAL_HOST_UNAVAILABLE',
  'EXECUTOR_API_TIMEOUT', 'EXECUTOR_API_CANCELLED', 'EXECUTOR_CONNECTION_FENCED', 'EXECUTOR_HEARTBEAT_STALE',
])

export const isExpectedExecutorFault = (error: unknown, level: 'error' | 'fatal' = 'error'): boolean => {
  const visited = new Set<unknown>()
  try {
    while (typeof error === 'object' && error !== null && !visited.has(error) && visited.size < 8) {
      visited.add(error)
      const { cause, code, name } = error as { cause?: unknown; code?: unknown; name?: unknown }
      if (error instanceof ExecutorUsageError || name === 'AbortError' || name === 'TimeoutError'
        || (typeof code === 'string' && expectedCodes.has(code) && (level !== 'fatal' || code !== 'EPIPE'))) return true
      error = cause
    }
    return false
  } catch {
    // A rejected value may be a proxy or have throwing getters.
    return false
  }
}

let reportingEnabled = false

export const initializeExecutorErrorReporting = (
  env: NodeJS.ProcessEnv = process.env,
  onEvent?: NodeErrorReportingOptions['onEvent'],
): boolean => {
  const dsn = env.NESSIE_EXECUTOR_SENTRY_DSN?.trim()
  reportingEnabled = false
  if (!isValidSentryDsn(dsn)) return false
  const url = new URL(dsn)
  if (url.password || url.search || url.hash || !/\/\d+$/.test(url.pathname)) return false
  reportingEnabled = initNodeErrorReporting({
    component: 'executor',
    surface: 'executor',
    dsn,
    ...(onEvent ? { onEvent } : {}),
    // Prevent the shared reporter from falling back to arbitrary process environment values.
    environment: 'production',
    release: 'nessie-executor',
  }).enabled
  return reportingEnabled
}

// Only code-owned classifications cross this boundary. Error messages, names, codes,
// stacks (including relative paths), causes and attached objects stay on the machine.
export const reportExecutorFault = (
  phase: string,
  faultCode: string,
  error?: unknown,
  level: 'error' | 'fatal' = 'error',
): boolean => {
  try {
    if (!reportingEnabled || isExpectedExecutorFault(error, level)) return false
    return captureNodeFault(undefined, { component: 'executor', phase, faultCode, level })
  } catch {
    return false
  }
}

const fatalOwner = Symbol.for('nessie.executor.fatalOwner')
const processState = process as unknown as Record<symbol, boolean | undefined>
let exiting = false

export const exitExecutorAfterFault = (phase: string, error: unknown): void => {
  if (exiting) return
  exiting = true
  process.exitCode = 1
  if (!reportExecutorFault(phase, phase, error, 'fatal')) {
    process.exit(1)
  }
  const watchdog = setTimeout(() => process.exit(1), FATAL_FLUSH_MS)
  void flushNodeErrorReporting(FATAL_FLUSH_MS).finally(() => {
    clearTimeout(watchdog)
    process.exit(1)
  })
}

export const installExecutorFatalHandlers = (): void => {
  if (processState[fatalOwner]) return
  processState[fatalOwner] = true
  process.on('uncaughtException', (error) => exitExecutorAfterFault('uncaught_exception', error))
  process.on('unhandledRejection', (error) => exitExecutorAfterFault('unhandled_rejection', error))
}

export const executorFaultHandler = (phase: string, faultCode: string) => (error: unknown): void => {
  reportExecutorFault(phase, faultCode, error)
}
