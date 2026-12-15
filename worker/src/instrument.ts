import { isExpectedNoiseError, safeStatusCode } from '@nessie/error-reporting'
import {
  getGlobalNodeReporter,
  initNodeErrorReporting,
  installProcessFatalHandlers,
  resolveNodeSentryDsn,
} from '@nessie/error-reporting/node'

const startup = { mode: 'embedded' as 'standalone' | 'embedded' }

export const configureWorkerReporting = (mode: typeof startup.mode): void => {
  startup.mode = mode
  if (mode === 'embedded') return
  initNodeErrorReporting({
    dsn: resolveNodeSentryDsn(process.env, 'NESSIE_WORKER_SENTRY_DSN', 'NESSIE_SERVER_SENTRY_DSN'),
    release: process.env['SENTRY_RELEASE'] || process.env['NESSIE_SOURCE_REVISION'],
    component: 'worker',
    surface: 'worker',
    mode: 'standalone',
  })
  installProcessFatalHandlers({ component: 'worker', surface: 'worker' })
}

export const captureWorkerFault = (error: unknown, phase: string, faultCode: string): boolean =>
  getGlobalNodeReporter().child({
    component: 'worker',
    surface: 'worker',
    mode: startup.mode,
  }).captureFault(error, { component: 'worker', phase, faultCode })

/** Inspect only structured status and known cancellation markers from remote errors. */
export const remoteFaultStatus = (error: unknown): number | undefined => {
  let current = error
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    try {
      const { cause, code, status, statusCode } = current as Record<string, unknown>
      const valid = safeStatusCode(statusCode) ?? safeStatusCode(status) ?? safeStatusCode(code)
      if (valid !== undefined) return valid
      current = cause
    } catch {
      return undefined
    }
  }
  return undefined
}

export const captureWorkerRemoteFault = (error: unknown, phase: string, faultCode: string): boolean => {
  const statusCode = remoteFaultStatus(error)
  if (isExpectedNoiseError(error, { statusCode })) return false
  let current = error
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    const { name, cause, code } = current as Error & { code?: string }
    if (
      name === 'McpAuthError' ||
      (name === 'ConnectedMailError' && code === 'NEEDS_REAUTHORIZATION') ||
      name === 'GmailReauthorizationRequiredError' ||
      (name === 'GmailDraftError' && (code === 'NEEDS_REAUTHORIZATION' || code === 'GOOGLE_NOT_CONNECTED'))
    ) return false
    current = cause
  }
  // Provider error codes and stacks can contain data from connector configuration or responses.
  return captureWorkerFault(new Error(faultCode), phase, faultCode)
}
