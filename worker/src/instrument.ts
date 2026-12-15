import { pathToFileURL } from 'node:url'
import { isExpectedNoiseError, safeStatusCode } from '@nessie/error-reporting'
import {
  getGlobalNodeReporter,
  initNodeErrorReporting,
  installProcessFatalHandlers,
  resolveNodeSentryDsn,
} from '@nessie/error-reporting/node'

const entry = process.argv[1]
const indexUrl = new URL(import.meta.url.endsWith('.ts') ? './index.ts' : './index.js', import.meta.url)
export const isStandaloneWorker = Boolean(entry && pathToFileURL(entry).href === indexUrl.href)

export const initializeStandaloneWorkerReporting = (): void => {
  initNodeErrorReporting({
    dsn: resolveNodeSentryDsn(process.env, 'NESSIE_WORKER_SENTRY_DSN'),
    component: 'worker',
    surface: 'worker',
    mode: 'standalone',
  })
  installProcessFatalHandlers({ component: 'worker', surface: 'worker' })
}

if (isStandaloneWorker) initializeStandaloneWorkerReporting()

export const captureWorkerFault = (error: unknown, phase: string, faultCode: string): boolean =>
  getGlobalNodeReporter().child({
    component: 'worker',
    surface: 'worker',
    mode: isStandaloneWorker ? 'standalone' : 'embedded',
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
  // Provider error codes and stacks can contain data from connector configuration or responses.
  return captureWorkerFault(new Error(faultCode), phase, faultCode)
}
